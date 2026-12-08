import { createHash, randomBytes } from "node:crypto";
import type { Sql } from "../db.ts";
import { checkPassword, currentStaff, hashPassword, passwordProblem } from "../auth.ts";
import { DEMO_TENANT, acrossClients, tenantId } from "../tenant.ts";
import { isCopy, notInCopy } from "../copy.ts";
import { answerOpsChallenge, clearOpsTwoFactor, startOpsChallenge } from "./twoFactor.ts";

// The back office's sign-in (docs/BACK-OFFICE.md, step 1): the Orkestra team's own accounts, separate from the banks'
// support console. An Orkestra team account is not an account at any bank, and a bank's account can't open the back
// office. Everything here sees every client, so it all runs across clients (lib/tenant.ts acrossClients) and the role the
// banks' requests run as can't read these tables at all (lib/schema.ts). Passwords use the console's rules and scrypt;
// sessions are a random token in an httpOnly cookie, stored only as a hash, ending after 4 hours idle or 24 hours.
// Every sign-in, failed sign-in, sign-out and team change is written to the access log.

export const OPS_ROLES = ["owner", "admin", "support", "finance"] as const;
export type OpsRole = (typeof OPS_ROLES)[number];
export const OPS_ROLE_NAME: Record<OpsRole, string> = { owner: "Owner", admin: "Admin", support: "Support", finance: "Finance" };
export const OPS_ROLE_ABOUT: Record<OpsRole, string> = {
  owner: "Everything, and the only role that can make someone an Owner or change an Owner's account.",
  admin: "Everything an Owner does (clients, onboarding, usage and billing, the Orkestra team, the access log), except making someone an Owner or changing an Owner's account.",
  support: "Reads figures and issues for every client; changes nothing.",
  finance: "Reads usage and billing for every client.",
};

/** What each back-office role may do. Checked on the server on every back-office request. */
export const OPS_PERMISSIONS = {
  overview: ["owner", "admin", "support", "finance"],
  clients_view: ["owner", "admin", "support"],
  clients_manage: ["owner", "admin"],
  billing_view: ["owner", "admin", "finance"],
  team_manage: ["owner", "admin"],
  access_log_view: ["owner", "admin"],
  /** Making someone an Owner, or changing, switching off or resetting an Owner's account (Tomi, Dec 1). */
  owners_manage: ["owner"],
  /** Reading a client's customer conversation, with a written reason the client's admins see (Tomi, Dec 1: Owners, then
   * "admins should be able to read conversations"). */
  conversations_open: ["owner", "admin"],
  /** Opening a client's company details and documents (Dec 4, lib/companyChecks.ts); each document opened is logged. */
  company_checks_view: ["owner", "admin"],
  /** Deciding a company's checks (approve, ask for more, reject), filling them in on its behalf and marking a document as
   * seen elsewhere (Dec 4, lib/backoffice/companyReview.ts). */
  company_checks_decide: ["owner", "admin"],
  /** Insights across every client (Dec 8, docs/INSIGHTS.md): figures only, never a conversation; each view logged. */
  insights_view: ["owner", "admin", "support"],
  /** Evals (Dec 8, docs/EVALS.md): the results of playing the test cases against Alexis on the Demo bank's sample data. */
  evals_view: ["owner", "admin", "support"],
  /** Starting and stopping a run: it resets the Demo bank's sample data before every play and costs model usage. */
  evals_run: ["owner", "admin"],
} satisfies Record<string, OpsRole[]>;
export type OpsPermission = keyof typeof OPS_PERMISSIONS;
export const opsCan = (role: OpsRole, p: OpsPermission) => (OPS_PERMISSIONS[p] as readonly OpsRole[]).includes(role);

/** `needs_two_factor`: signed in with the password but two-factor isn't set up yet (Dec 5): only the set-up screen works. */
export interface OpsUser { id: string; name: string; email: string; role: OpsRole; must_change: boolean; needs_two_factor?: boolean }

export const OPS_COOKIE = "orc_ops_session";
const IDLE_MS = 4 * 3_600_000;
const MAX_MS = 24 * 3_600_000;
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const cleanEmail = (e: unknown) => (typeof e === "string" ? e.trim().toLowerCase().slice(0, 200) : "");
const emailOk = (e: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);

/** The cookie: httpOnly, Secure on https, sent only to this site. */
export function opsCookie(token: string, req: Request, maxAgeSeconds = MAX_MS / 1000) {
  const secure = new URL(req.url).protocol === "https:" ? "; Secure" : "";
  return `${OPS_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAgeSeconds}${secure}`;
}
const tokenFrom = (req: Request) => {
  const m = (req.headers.get("cookie") ?? "").split(/;\s*/).find((c) => c.startsWith(`${OPS_COOKIE}=`));
  return m ? decodeURIComponent(m.slice(OPS_COOKIE.length + 1)) : null;
};

/** One line in the access log. */
export async function logAccess(sql: Sql, who: { id: string | null; name: string }, action: string, opts: { tenant?: string | null; detail?: string | null } = {}) {
  await acrossClients(async () => {
    await sql`insert into ops_access_log (ops_user_id, who, action, tenant_id, detail)
      values (${who.id}, ${who.name.slice(0, 120)}, ${action.slice(0, 120)}, ${opts.tenant ?? null}, ${opts.detail?.slice(0, 500) ?? null})`;
  });
}

/** True until the back office has an Owner with a password. */
export async function opsNeedsSetup(sql: Sql): Promise<boolean> {
  return acrossClients(async () => {
    const [r] = await sql<{ n: number }[]>`select count(*)::int as n from ops_users where role = 'owner' and active and password_hash is not null`;
    return r.n === 0;
  });
}

/**
 * The first Owner. Only while there is none, and only for someone signed in to the console as an operations admin of
 * the Demo bank (the Orkestra team's own): a first visitor to /back-office can't claim it.
 */
export async function setupFirstOwner(sql: Sql, req: Request, input: { name?: unknown; email?: unknown; password?: unknown }) {
  const staff = await consoleRecoverer(sql, req);
  if (!staff) {
    return { ok: false as const, error: "Sign in to the console as an operations admin of the Demo bank first, then come back here." };
  }
  const name = typeof input.name === "string" ? input.name.trim().slice(0, 80) : "";
  const email = cleanEmail(input.email);
  if (!name || !emailOk(email)) return { ok: false as const, error: "Give your name and a valid email." };
  const bad = passwordProblem(input.password);
  if (bad) return { ok: false as const, error: bad };
  const hash = await hashPassword(input.password as string);
  const out = await acrossClients(() => sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(4231)`;
    const [r] = await tx<{ n: number }[]>`select count(*)::int as n from ops_users where role = 'owner' and active and password_hash is not null`;
    if (r.n > 0) return { ok: false as const, error: "The back office is already set up. Sign in instead." };
    const id = `o-${randomBytes(4).toString("hex")}`;
    await tx`insert into ops_users (id, name, email, role, password_hash, created_by) values (${id}, ${name}, ${email}, 'owner', ${hash}, ${`${staff.name} (console)`})
      on conflict (email) do update set name = excluded.name, role = 'owner', password_hash = excluded.password_hash, active = true, must_change = false`;
    return { ok: true as const };
  }));
  if (out.ok) await logAccess(sql, { id: null, name }, "back office set up: first Owner", { detail: `created while signed in to the console as ${staff.name}` });
  return out;
}

/**
 * A Demo bank operations admin signed in to the console in this browser (the Orkestra team's own), or null. Never one
 * of the sample team (`staff_users.demo`, invented people whose one shared password may be given out in demos; Dec 4).
 */
export async function consoleRecoverer(sql: Sql, req: Request) {
  const staff = await currentStaff(sql, req);
  if (!staff || staff.role !== "operations_admin" || (staff.tenant ?? tenantId()) !== DEMO_TENANT) return null;
  const [row] = await acrossClients(async () => sql<{ demo: boolean }[]>`
    select demo from staff_users where tenant_id = ${DEMO_TENANT} and id = ${staff.id}`);
  return row && !row.demo ? staff : null;
}

/**
 * The Owner this console account may reset, for the reset form: only the Owner with the same email as the Demo bank
 * operations admin signed in to the console (Dec 4, Tomi: one can reset only one's own password, never someone else's).
 */
export async function ownersForRecovery(sql: Sql, req: Request) {
  const staff = await consoleRecoverer(sql, req);
  const email = cleanEmail(staff?.email);
  if (!email) return [];
  return acrossClients(async () => sql<{ id: string; name: string; email: string }[]>`
    select id, name, email from ops_users where role = 'owner' and email = ${email}`);
}

/**
 * An Owner who forgot their password (Dec 3, Tomi: "Add a reset"): the same safeguard as creating the first Owner. Only
 * someone signed in to the console as an operations admin of the Demo bank (not a sample account), with the same email
 * as the Owner, can set a new one; the Owner's other sessions
 * end, the 15-minute lock is lifted and the access log records who did it.
 */
export async function resetOwnerFromConsole(sql: Sql, req: Request, input: { owner?: unknown; password?: unknown }) {
  const staff = await consoleRecoverer(sql, req);
  if (!staff) return { ok: false as const, error: "Sign in to the console as an operations admin of the Demo bank first, then come back here." };
  const bad = passwordProblem(input.password);
  if (bad) return { ok: false as const, error: bad };
  const hash = await hashPassword(input.password as string);
  const id = typeof input.owner === "string" ? input.owner : "";
  const out = await acrossClients(async () => {
    const [u] = await sql<{ id: string; name: string; email: string }[]>`select id, name, email from ops_users where id = ${id} and role = 'owner'`;
    if (!u || u.email !== cleanEmail(staff.email)) return { ok: false as const, error: "You can only reset the Owner account with the same email as your console account." };
    await sql`update ops_users set password_hash = ${hash}, must_change = false, active = true where id = ${u.id}`;
    await sql`delete from ops_sessions where ops_user_id = ${u.id}`;
    // Lost phone and recovery codes too: the same safeguard resets two-factor, set up again at once (Dec 5).
    await sql`update ops_users set totp_sealed = null, totp_pending_sealed = null, totp_on_at = null, totp_last_step = null, recovery_hashes = '{}' where id = ${u.id}`;
    await sql`delete from ops_login_attempts where email = ${u.email} and not ok`;
    return { ok: true as const, user: u };
  });
  if (!out.ok) return out;
  await logAccess(sql, { id: out.user.id, name: out.user.name }, "Owner password and two-factor reset from the console", { detail: `by ${staff.name} (console)` });
  return { ok: true as const, email: out.user.email };
}

export async function opsSignIn(sql: Sql, emailRaw: unknown, password: unknown, ua: string | null) {
  const email = cleanEmail(emailRaw);
  const generic = { ok: false as const, error: "That email and password don't match an account." };
  if (!email || typeof password !== "string") return generic;
  return acrossClients(async () => {
    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from ops_login_attempts where email = ${email} and not ok and at > now() - interval '15 minutes'`;
    if (n >= 5) return { ok: false as const, error: "Too many attempts. Wait 15 minutes, or ask an Owner to reset your password." };
    const [u] = await sql<{ id: string; name: string; password_hash: string | null; active: boolean; totp_on_at: Date | null }[]>`select id, name, password_hash, active, totp_on_at from ops_users where email = ${email}`;
    const ok = Boolean(u?.active) && (await checkPassword(password, u?.password_hash ?? null));
    await sql`insert into ops_login_attempts (email, ok) values (${email}, ${ok})`;
    if (!ok) {
      await logAccess(sql, { id: null, name: email.replace(/^(.).*(@.*)$/, "$1•••$2") }, "sign-in failed");
      return generic;
    }
    // Two-factor on: the code comes next, and the session starts only after it (finishOpsSignIn).
    if (u.totp_on_at) return { ok: true as const, twoFactor: true as const, ticket: await startOpsChallenge(sql, u.id) };
    return { ok: true as const, token: await startOpsSession(sql, u, ua) };
  });
}

async function startOpsSession(sql: Sql, u: { id: string; name: string }, ua: string | null, detail: string | null = null): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  await acrossClients(async () => {
    await sql`insert into ops_sessions (token_hash, ops_user_id, user_agent, expires_at) values (${sha(token)}, ${u.id}, ${(ua ?? "").slice(0, 200)}, ${new Date(Date.now() + MAX_MS)})`;
    await sql`update ops_users set last_login_at = now() where id = ${u.id}`;
  });
  await logAccess(sql, u, "signed in", { detail });
  return token;
}

/** The second step of signing in: the ticket from opsSignIn and the code from the app (or a recovery code). */
export async function finishOpsSignIn(sql: Sql, ticket: unknown, code: unknown, ua: string | null) {
  const out = await answerOpsChallenge(sql, ticket, code);
  if (!out.ok) return out;
  const token = await startOpsSession(sql, out, ua, out.recoveryLeft === null ? "with two-factor" : "with a recovery code");
  return { ok: true as const, token, recoveryLeft: out.recoveryLeft };
}

export async function opsSignOut(sql: Sql, req: Request) {
  const token = tokenFrom(req);
  if (!token) return;
  const me = await currentOps(sql, req);
  await acrossClients(async () => { await sql`delete from ops_sessions where token_hash = ${sha(token)}`; });
  if (me) await logAccess(sql, me, "signed out");
}

/** The signed-in member of the Orkestra team, or null. */
export async function currentOps(sql: Sql, req: Request): Promise<OpsUser | null> {
  const token = tokenFrom(req);
  if (!token) return null;
  return acrossClients(async () => {
    const [s] = await sql<(OpsUser & { active: boolean; last_seen: Date; expires_at: Date; totp_on_at: Date | null })[]>`
      select u.id, u.name, u.email, u.role, u.must_change, u.active, u.totp_on_at, s.last_seen, s.expires_at
      from ops_sessions s join ops_users u on u.id = s.ops_user_id where s.token_hash = ${sha(token)}`;
    if (!s || !s.active || new Date(s.expires_at) < new Date() || Date.now() - new Date(s.last_seen).getTime() > IDLE_MS) return null;
    if (Date.now() - new Date(s.last_seen).getTime() > 60_000) await sql`update ops_sessions set last_seen = now() where token_hash = ${sha(token)}`;
    return { id: s.id, name: s.name, email: s.email, role: s.role, must_change: s.must_change, needs_two_factor: !s.totp_on_at };
  });
}

/** The signed-in Orkestra team member if their role allows this, or the response to send. Changes must come from this site. */
export async function requireOps(sql: Sql, req: Request, p: OpsPermission): Promise<OpsUser | Response> {
  if (isCopy()) return notInCopy(); // the back office lives only on the shared platform
  if (req.method !== "GET" && req.method !== "HEAD") {
    const origin = req.headers.get("origin");
    if (origin && origin !== new URL(req.url).origin) return Response.json({ ok: false, error: "forbidden" }, { status: 403 });
  }
  const me = await currentOps(sql, req);
  if (!me) return Response.json({ ok: false, error: "sign_in", message: "Sign in to the back office first." }, { status: 401 });
  if (me.must_change) return Response.json({ ok: false, error: "change_password", message: "Choose a new password first." }, { status: 403 });
  if (me.needs_two_factor) return Response.json({ ok: false, error: "set_up_two_factor", message: "Set up two-factor sign-in first." }, { status: 403 });
  if (!opsCan(me.role, p)) return Response.json({ ok: false, error: "not_allowed", message: `Your role (${OPS_ROLE_NAME[me.role]}) doesn't include this.` }, { status: 403 });
  return me;
}

export async function changeOpsPassword(sql: Sql, me: OpsUser, current: unknown, next: unknown) {
  return acrossClients(async () => {
    const [u] = await sql<{ password_hash: string | null }[]>`select password_hash from ops_users where id = ${me.id}`;
    if (!u || typeof current !== "string" || !(await checkPassword(current, u.password_hash))) return { ok: false as const, error: "Your current password isn't right." };
    const bad = passwordProblem(next);
    if (bad) return { ok: false as const, error: bad };
    if (next === current) return { ok: false as const, error: "Choose a password different from the current one." };
    await sql`update ops_users set password_hash = ${await hashPassword(next as string)}, must_change = false where id = ${me.id}`;
    await logAccess(sql, me, "changed their password");
    return { ok: true as const };
  });
}

// ---------------------------------------------------------------- the Orkestra team (Owners and Admins; only Owners touch Owners)

const tempPassword = () => `${randomBytes(9).toString("base64url")}7`;

export async function listOps(sql: Sql) {
  return acrossClients(async () => sql<{ id: string; name: string; email: string; role: OpsRole; active: boolean; must_change: boolean; two_factor: boolean; last_login_at: Date | null }[]>`
    select id, name, email, role, active, must_change, totp_on_at is not null as two_factor, last_login_at from ops_users order by active desc, name`);
}

/** A new Orkestra team member with a temporary password, shown once; they choose their own at first sign-in. */
export async function addOps(sql: Sql, by: OpsUser, input: { name?: unknown; email?: unknown; role?: unknown }) {
  const name = typeof input.name === "string" ? input.name.trim().slice(0, 80) : "";
  const email = cleanEmail(input.email);
  if (!name || !emailOk(email)) return { ok: false as const, error: "Give a name and a valid email." };
  if (!OPS_ROLES.includes(input.role as OpsRole)) return { ok: false as const, error: "Choose a role." };
  if (input.role === "owner" && !opsCan(by.role, "owners_manage")) return { ok: false as const, error: "Only an Owner can make someone an Owner." };
  const temp = tempPassword();
  const id = `o-${randomBytes(4).toString("hex")}`;
  const done = await acrossClients(async () => {
    const [taken] = await sql`select 1 from ops_users where email = ${email}`;
    if (taken) return false;
    await sql`insert into ops_users (id, name, email, role, password_hash, must_change, created_by) values (${id}, ${name}, ${email}, ${input.role as OpsRole}, ${await hashPassword(temp)}, true, ${by.name})`;
    return true;
  });
  if (!done) return { ok: false as const, error: "Someone on the Orkestra team already has that email." };
  await logAccess(sql, by, "added a team member", { detail: `${name} · ${OPS_ROLE_NAME[input.role as OpsRole]}` });
  return { ok: true as const, id, tempPassword: temp };
}

/** Change a member's role, switch them off or on, or reset their password. An Owner always remains. */
export async function updateOps(sql: Sql, by: OpsUser, id: string, input: { role?: unknown; active?: unknown; reset?: unknown; resetTwoFactor?: unknown }) {
  return acrossClients(async () => {
    const [u] = await sql<{ id: string; name: string; role: OpsRole; active: boolean }[]>`select id, name, role, active from ops_users where id = ${id}`;
    if (!u) return { ok: false as const, error: "No such account." };
    if (u.id === by.id && input.resetTwoFactor === true) return { ok: false as const, error: "Ask another Owner or Admin to reset your own two-factor." };
    if (u.id === by.id && (input.role !== undefined || input.active === false)) return { ok: false as const, error: "You can't change your own role or switch yourself off." };
    if (!opsCan(by.role, "owners_manage") && (u.role === "owner" || input.role === "owner")) return { ok: false as const, error: "Only an Owner can make someone an Owner or change an Owner's account." };
    let temp: string | null = null;
    if (input.role !== undefined) {
      if (!OPS_ROLES.includes(input.role as OpsRole)) return { ok: false as const, error: "Choose a role." };
      await sql`update ops_users set role = ${input.role as OpsRole} where id = ${id}`;
    }
    if (typeof input.active === "boolean") {
      await sql`update ops_users set active = ${input.active} where id = ${id}`;
      if (!input.active) await sql`delete from ops_sessions where ops_user_id = ${id}`;
    }
    if (input.reset === true) {
      temp = tempPassword();
      await sql`update ops_users set password_hash = ${await hashPassword(temp)}, must_change = true where id = ${id}`;
      await sql`delete from ops_sessions where ops_user_id = ${id}`;
    }
    // Lost phone (Dec 5): their two-factor is cleared and they're signed out; they set it up again at their next sign-in.
    if (input.resetTwoFactor === true) await clearOpsTwoFactor(sql, id);
    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from ops_users where role = 'owner' and active and password_hash is not null`;
    if (n === 0) {
      await sql`update ops_users set role = ${u.role}, active = ${u.active} where id = ${id}`;
      return { ok: false as const, error: "Keep at least one active Owner." };
    }
    const what = [input.role !== undefined && `role → ${OPS_ROLE_NAME[input.role as OpsRole]}`, typeof input.active === "boolean" && (input.active ? "switched on" : "switched off"), temp && "password reset", input.resetTwoFactor === true && "two-factor reset"].filter(Boolean).join(", ");
    await logAccess(sql, by, "changed a team member", { detail: `${u.name} · ${what}` });
    return { ok: true as const, tempPassword: temp };
  });
}

/** The access log, newest first. */
export async function accessLog(sql: Sql, limit = 200) {
  return acrossClients(async () => sql<{ id: number; who: string; action: string; tenant_id: string | null; tenant: string | null; detail: string | null; at: Date }[]>`
    select l.id, l.who, l.action, l.tenant_id, t.name as tenant, l.detail, l.at from ops_access_log l left join tenants t on t.id = l.tenant_id
    order by l.id desc limit ${Math.min(Math.max(limit, 1), 500)}`);
}
