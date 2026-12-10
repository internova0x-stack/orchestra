import { loadSampleData } from "./sampleData.ts";
import { createHash, randomBytes } from "node:crypto";
import type { Sql } from "./db.ts";
import { hashPassword, passwordProblem } from "./auth.ts";
import { consoleUrl, notifyReady } from "./caseEmails.ts";
import { resend } from "./email/provider.ts";
import { MARKETS } from "./rules.ts";
import { seedClientRules } from "./seed.ts";
import { acrossClients } from "./tenant.ts";
import { applyListedPlan, useCurrencyUnits } from "./pricing.ts";
import { idFrom } from "./backoffice/clients.ts";
import { logAccess, type OpsUser } from "./backoffice/auth.ts";

// Self-serve sign-up (Dec 4, docs/EXPANSION.md Part B step 1; Tomi: onboarding is self-serve, and "Clients should select
// their market when signing up"). On the Get started page a company gives its name, market (its markets and home country),
// use case, and its first admin's name, work email and password. Nothing is created until the email is confirmed with a
// one-use link (24 hours); then the company becomes a client in onboarding, with the standard rule set, and the person its
// first operations admin. A signed-up company's checks are pending (`tenants.checks`): its team can sign in and set up
// rules, team and channels, but its Alexis answers no real customer (its website chat, support email and API keys don't
// work) and it can't go live until the Orkestra team approves it in the back office. Limits against abuse: sign-ups per
// address and per hour, and free email domains refused for the work email; both are platform settings in the back office
// (app_meta 'signup_settings'). Without Resend (ORCHESTRA_NOTIFY_FROM + RESEND_API_KEY) the email isn't sent
// (practice mode); the Orkestra team sees waiting sign-ups in the back office and can create the account for them.

export const CONFIRM_HOURS = 24;
/** How long a waiting sign-up stays in the back office's list. */
const KEEP_DAYS = 7;

import { USE_CASES, checksNeeded } from "./companyDocuments.ts";
import { cleanLines } from "./packs/index.ts";
export { USE_CASES };
export const useCaseName = (id: string | null | undefined) => USE_CASES.find((u) => u.id === id)?.name ?? null;

export interface SignupSettings { blockedDomains: string[]; perAddressPerHour: number; perHour: number }

/** The first values; kept in the database once changed in the back office. */
export const SIGNUP_DEFAULTS: SignupSettings = {
  blockedDomains: ["gmail.com", "googlemail.com", "yahoo.com", "ymail.com", "outlook.com", "hotmail.com", "live.com", "msn.com",
    "icloud.com", "me.com", "aol.com", "proton.me", "protonmail.com", "gmx.com", "mail.com", "yandex.com"],
  perAddressPerHour: 3,
  perHour: 30,
};

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const cleanEmail = (e: unknown) => (typeof e === "string" ? e.trim().toLowerCase().slice(0, 200) : "");
/** A company's website as the address of its home page ("acme.example" → "https://acme.example"); null if it isn't one. */
export function cleanWebsite(v: unknown): string | null {
  const raw = typeof v === "string" ? v.trim() : "";
  if (!raw || raw.length > 200) return null;
  try {
    const u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(u.hostname) || u.username || u.password) return null;
    return `https://${u.hostname.toLowerCase()}${u.pathname === "/" ? "" : u.pathname.replace(/\/$/, "")}`;
  } catch {
    return null;
  }
}
const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().replace(/\s+/g, " ").slice(0, max) : "");
type Fetch = typeof fetch;

/** The sign-up settings (the defaults until changed). */
export async function signupSettings(sql: Sql): Promise<SignupSettings> {
  const [r] = await acrossClients(async () => sql<{ value: string }[]>`select value from app_meta where key = 'signup_settings'`);
  if (!r) return SIGNUP_DEFAULTS;
  try { return { ...SIGNUP_DEFAULTS, ...(JSON.parse(r.value) as Partial<SignupSettings>) }; } catch { return SIGNUP_DEFAULTS; }
}

/** Change the sign-up settings (back office, Owners and Admins). */
export async function saveSignupSettings(sql: Sql, by: OpsUser, input: { blockedDomains?: unknown; perAddressPerHour?: unknown; perHour?: unknown }) {
  const cur = await signupSettings(sql);
  const domains = input.blockedDomains === undefined ? cur.blockedDomains
    : [...new Set(String(input.blockedDomains).toLowerCase().split(/[\s,]+/).map((d) => d.replace(/^@/, "").trim()).filter(Boolean))];
  if (domains.some((d) => !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(d))) return { ok: false as const, error: "List email domains only, like gmail.com, one per line." };
  const n = (v: unknown, was: number) => (v === undefined || v === "" ? was : Number(v));
  const perAddressPerHour = n(input.perAddressPerHour, cur.perAddressPerHour), perHour = n(input.perHour, cur.perHour);
  if (![perAddressPerHour, perHour].every((x) => Number.isInteger(x) && x >= 1 && x <= 1000)) return { ok: false as const, error: "The limits are whole numbers from 1 to 1000." };
  const next: SignupSettings = { blockedDomains: domains, perAddressPerHour, perHour };
  await acrossClients(async () => { await sql`insert into app_meta (key, value) values ('signup_settings', ${JSON.stringify(next)}) on conflict (key) do update set value = excluded.value`; });
  await logAccess(sql, by, "changed the sign-up settings", { detail: `${domains.length} blocked email domains · ${perAddressPerHour} an hour from one address · ${perHour} an hour in all` });
  return { ok: true as const, settings: next };
}

/** A visitor, as a one-way hash of their address: enough to limit sign-ups, never stored in the clear. */
export function signupVisitor(req: Request): string {
  const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || req.headers.get("x-real-ip") || "unknown";
  return createHash("sha256").update(`orkestra-signup:${ip}`).digest("hex").slice(0, 32);
}

export type SignupResult = { ok: true; practice: boolean } | { ok: false; error: string; field?: string };

/** The Get started form. On success, the confirmation link is emailed; the answer is the same whether or not the email
 * already has an account (that person is emailed a reminder to sign in instead). */
export async function requestSignup(sql: Sql, input: Record<string, unknown>, visitor: string, fetcher: Fetch = fetch): Promise<SignupResult> {
  const company = text(input.company, 80);
  if (company.length < 2) return { ok: false, error: "Give your company's name.", field: "company" };
  const address = text(input.address, 200);
  if (address.length < 5) return { ok: false, error: "Give your company's address.", field: "address" };
  const market = MARKETS.find((m) => m.id === input.market);
  if (!market) return { ok: false, error: "Choose your country.", field: "market" };
  const website = cleanWebsite(input.website);
  if (!website) return { ok: false, error: "Give your company's website, for example yourcompany.com.", field: "website" };
  const useCase = USE_CASES.find((u) => u.id === input.useCase);
  if (!useCase) return { ok: false, error: "Choose what your company does.", field: "useCase" };
  // An online commerce company says which of its lines it runs (shop, ride-hailing, food delivery): its tools, rules and sample records.
  const lines = cleanLines(useCase.id, Array.isArray(input.lines) ? input.lines : useCase.id === "commerce" ? [] : undefined);
  if (!lines.ok) return { ok: false, error: lines.error, field: "lines" };
  const name = text(input.name, 80);
  if (name.length < 2) return { ok: false, error: "Give your name.", field: "name" };
  const email = cleanEmail(input.email);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { ok: false, error: "Give a valid work email.", field: "email" };
  const settings = await signupSettings(sql);
  const domain = email.split("@")[1];
  if (settings.blockedDomains.includes(domain)) return { ok: false, error: "Use your work email (at your company's own domain), not a free email address.", field: "email" };
  const bad = passwordProblem(input.password);
  if (bad) return { ok: false, error: bad, field: "password" };
  const hash = await hashPassword(input.password as string);
  const token = randomBytes(32).toString("base64url");
  const practice = !notifyReady();
  const made = await acrossClients(() => sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(4241)`;
    const [{ mine, all }] = await tx<{ mine: number; all: number }[]>`select
      count(*) filter (where visitor = ${visitor})::int as mine, count(*)::int as all
      from signups where created_at > now() - interval '1 hour'`;
    if (mine >= settings.perAddressPerHour) return { error: "Too many sign-ups from here. Try again in an hour." };
    if (all >= settings.perHour) return { error: "Sign-ups are busy right now. Try again in an hour." };
    // An email is one console account on the whole platform: someone who has one is reminded to sign in instead.
    const [taken] = await tx`select 1 from staff_users where email = ${email}`;
    await tx`update signups set cancelled_at = now() where email = ${email} and confirmed_at is null and cancelled_at is null`;
    await tx`insert into signups (token_hash, company, address, website, market, use_case, lines, name, email, password_hash, visitor, practice, existing, expires_at)
      values (${sha(token)}, ${company}, ${address}, ${website}, ${market.id}, ${useCase.id}, ${lines.lines}, ${name}, ${email}, ${taken ? null : hash}, ${visitor}, ${practice}, ${Boolean(taken)},
        ${new Date(Date.now() + CONFIRM_HOURS * 3_600_000)})`;
    return { existing: Boolean(taken) };
  }));
  if ("error" in made) return { ok: false, error: made.error! };
  if (!practice) {
    const body = made.existing ? [
      `Hello ${name},`, "",
      "Someone asked to set up an Orkestra account with this email, but you already have one. Sign in here:", "",
      `${consoleUrl()}/signin`, "",
      "If you forgot your password, choose \"Forgot your password?\" on that page. If you didn't ask for this, ignore this email.",
    ] : [
      `Hello ${name},`, "",
      `Thanks for signing ${company} up to Orkestra. To confirm your email and create your account, open this link:`, "",
      `${consoleUrl()}/get-started/confirm/${token}`, "",
      `It works once, for ${CONFIRM_HOURS} hours. If you didn't ask for this, ignore this email: nothing has been set up.`,
    ];
    await resend(fetcher).send({ from: process.env.ORCHESTRA_NOTIFY_FROM!.trim(), to: email, subject: made.existing ? "You already have an Orkestra account" : "Confirm your email for Orkestra", text: body.join("\n"), headers: {} })
      .catch(() => null);
  }
  return { ok: true, practice };
}

interface SignupRow { id: number; company: string; address: string | null; website: string | null; market: string; use_case: string; lines: string[] | null; name: string; email: string; password_hash: string | null; existing: boolean }

/** A unique short name for the new client ("Savanna Pay Ltd" → "savanna-pay-ltd", then "-2", "-3"…). */
async function freeId(tx: Sql, company: string): Promise<string> {
  const base = (idFrom(company) || "client").slice(0, 34).replace(/-+$/, "");
  const id = base.length >= 2 ? base : `${base}-co`;
  for (let i = 1; i < 100; i++) {
    const candidate = i === 1 ? id : `${id}-${i}`;
    const [taken] = await tx`select 1 from tenants where id = ${candidate}`;
    if (!taken && candidate !== "demo") return candidate;
  }
  return `${id}-${randomBytes(3).toString("hex")}`;
}

/** Turn a confirmed sign-up into a client in onboarding, with its first operations admin; checks pending only where its use case needs them (none for now). */
async function createFrom(sql: Sql, s: SignupRow, how: string): Promise<{ ok: true; client: string; email: string; checks: boolean } | { ok: false; error: string }> {
  if (s.existing || !s.password_hash) return { ok: false, error: "This email already has an account. Sign in instead." };
  const out = await acrossClients(() => sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(4241)`;
    const used = await tx`update signups set confirmed_at = now() where id = ${s.id} and confirmed_at is null and cancelled_at is null returning id`;
    if (!used.length) return null;
    const [taken] = await tx`select 1 from staff_users where email = ${s.email}`;
    if (taken) return "taken" as const;
    const id = await freeId(tx as unknown as Sql, s.company);
    await tx`insert into tenants (id, name, address, website, kind, hosting, status, markets, country, use_case, lines, checks, created_by)
      values (${id}, ${s.company}, ${s.address}, ${s.website}, ${s.use_case === "payments_banking" ? "fintech" : "other"}, 'shared', 'onboarding', ${[s.market]}, ${s.market}, ${s.use_case}, ${s.lines ?? null}, ${checksNeeded(s.use_case) ? "pending" : "not_needed"}, ${`${s.name} (sign-up)`})`;
    await tx`insert into staff_users (tenant_id, id, name, email, role, password_hash, must_change)
      values (${id}, ${`u-${randomBytes(4).toString("hex")}`}, ${s.name}, ${s.email}, 'operations_admin', ${s.password_hash}, false)`;
    await tx`insert into audit_log (tenant_id, kind, tool, summary, staff) values (${id}, 'rule_edit', 'console_account',
      ${`console set up · first operations admin ${s.name} (signed up; ${how})`}, ${s.name})`;
    await tx`update signups set client_id = ${id}, password_hash = null where id = ${s.id}`;
    return id;
  }));
  if (out === null) return { ok: false, error: "This link has been used, has expired or was replaced. Sign up again, or sign in if your account is ready." };
  if (out === "taken") return { ok: false, error: "This email already has an account. Sign in instead." };
  await seedClientRules(sql, out);
  // Starter for its country (Dec 10, Tomi): its Billing rules from the price list in its own currency, not the general sample.
  await applyListedPlan(sql, out, "Starter", s.market, "Sign-up");
  await acrossClients(async () => sql`update tenants set plan = 'Starter' where id = ${out} and plan is null`);
  await useCurrencyUnits(sql, out, s.market);
  // Sample records for its use case, to explore with until it connects its own system (lib/sampleData.ts).
  await loadSampleData(sql, out, s.use_case);
  await logAccess(sql, { id: null, name: s.name }, "a company signed up", { tenant: out, detail: `${s.company} · ${s.market} · ${useCaseName(s.use_case)} · ${how}` });
  return { ok: true, client: out, email: s.email, checks: checksNeeded(s.use_case) };
}

/** Whether a waiting sign-up's company will be asked for its company checks (the confirm page's steps). */
export async function signupNeedsChecks(sql: Sql, token: string): Promise<boolean | null> {
  if (!token || token.length < 20 || token.length > 100) return null;
  const [s] = await acrossClients(async () => sql<{ use_case: string }[]>`select use_case from signups
    where token_hash = ${sha(token)} and confirmed_at is null and cancelled_at is null and expires_at > now()`);
  return s ? checksNeeded(s.use_case) : null;
}

/** The confirmation link from the email. */
export async function confirmSignup(sql: Sql, token: string) {
  if (!token || token.length < 20 || token.length > 100) return { ok: false as const, error: "This link isn't complete. Open it from the email again." };
  const [s] = await acrossClients(async () => sql<SignupRow[]>`select id, company, address, website, market, use_case, lines, name, email, password_hash, existing from signups
    where token_hash = ${sha(token)} and confirmed_at is null and cancelled_at is null and expires_at > now()`);
  if (!s) return { ok: false as const, error: "This link has been used, has expired or was replaced. Sign up again, or sign in if your account is ready." };
  return createFrom(sql, s, "email confirmed");
}

/** Sign-ups waiting for their email to be confirmed (back office). */
export async function waitingSignups(sql: Sql) {
  return acrossClients(async () => sql<{ id: number; company: string; market: string; use_case: string; name: string; email: string; practice: boolean; existing: boolean; created_at: Date; expires_at: Date }[]>`
    select id, company, market, use_case, name, email, practice, existing, created_at, expires_at from signups
    where confirmed_at is null and cancelled_at is null and created_at > now() - make_interval(days => ${KEEP_DAYS}) order by created_at desc`);
}

/** The Orkestra team creates a waiting sign-up's account (for example when the email couldn't be sent), after checking it. */
export async function createSignupAccount(sql: Sql, by: OpsUser, id: unknown) {
  const [s] = await acrossClients(async () => sql<SignupRow[]>`select id, company, address, website, market, use_case, lines, name, email, password_hash, existing from signups
    where id = ${Number(id) || 0} and confirmed_at is null and cancelled_at is null and created_at > now() - make_interval(days => ${KEEP_DAYS})`);
  if (!s) return { ok: false as const, error: "That sign-up isn't waiting any more." };
  const out = await createFrom(sql, s, `account created by ${by.name} (Orkestra)`);
  if (out.ok) await logAccess(sql, by, "created a signed-up company's account", { tenant: out.client, detail: s.email });
  return out;
}

/** Remove a waiting sign-up (back office). */
export async function dropSignup(sql: Sql, by: OpsUser, id: unknown) {
  const r = await acrossClients(async () => sql<{ email: string }[]>`update signups set cancelled_at = now() where id = ${Number(id) || 0} and confirmed_at is null and cancelled_at is null returning email`);
  if (!r.length) return { ok: false as const, error: "That sign-up isn't waiting any more." };
  await logAccess(sql, by, "removed a waiting sign-up", { detail: r[0].email });
  return { ok: true as const };
}
