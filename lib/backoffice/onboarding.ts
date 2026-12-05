import { createHash, randomBytes } from "node:crypto";
import type { Sql } from "../db.ts";
import { clientPack } from "../packs/index.ts";
import { hashPassword, passwordProblem, signIn } from "../auth.ts";
import { DEMO_TENANT, acrossClients, useTenant } from "../tenant.ts";
import { logAccess, type OpsUser } from "./auth.ts";
import { latestReport } from "./copies.ts";
import { isCopy } from "../copy.ts";

// Onboarding a client (docs/BACK-OFFICE.md, step 3): a checklist worked out from what the institution has done, and the
// first-admin invite. The invite is a one-use link, valid for 72 hours, that the Orkestra team copies and sends (Tomi,
// Dec 1); whoever opens it chooses a password and becomes the institution's first operations admin, signed in to its
// console. Only the link's hash is stored; a new invite cancels the earlier unused one. "Rules reviewed" is the one item
// the Orkestra team ticks by hand (or the institution changed a rule itself). Go live needs every item done.

const INVITE_HOURS = 72;
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const cleanEmail = (e: unknown) => (typeof e === "string" ? e.trim().toLowerCase().slice(0, 200) : "");
const emailOk = (e: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);

export const ITEMS = [
  { id: "first_admin", name: "First admin signed in", how: "Send the first-admin invite below; done once they have chosen a password and signed in." },
  { id: "bank", name: "Bank Connector connected and working", how: "Their admin connects it in Developers → Connectors (Bank Connector); done once its last check worked." },
  { id: "rules_reviewed", name: "Rules reviewed with them", how: "Go through the Rules screen with their team, then tick this (or done when they change a rule themselves)." },
  { id: "team", name: "Team invited", how: "Their admin adds the rest of the team on the Team page; done with at least two active accounts." },
  { id: "channel", name: "A channel set up", how: "Website chat or support email live, or an API key for the Channel API (Developers → API)." },
  { id: "test_conversation", name: "A test conversation", how: "Someone has had a conversation with their Alexis." },
] as const;
export type ItemId = (typeof ITEMS)[number]["id"];

export interface Checklist {
  items: { id: ItemId; name: string; how: string; done: boolean; detail: string | null }[];
  ready: boolean;
  invite: { name: string; email: string; created_by: string; created_at: Date; expires_at: Date; used_at: Date | null } | null;
}

/** The client's checklist, from its own records. */
export async function checklist(sql: Sql, tenant: string): Promise<Checklist> {
  // A dedicated client's checklist is worked out in its copy and arrives with its reports.
  if (!isCopy()) {
    const [t] = await acrossClients(async () => sql<{ hosting: string }[]>`select hosting from tenants where id = ${tenant}`);
    if (t?.hosting === "dedicated") {
      const r = (await latestReport(sql, tenant)).report?.checklist as Checklist | undefined;
      if (r?.items) return r;
      return { items: ITEMS.map((i) => ({ ...i, done: false, detail: "Waiting for its copy's first report" })), ready: false, invite: null };
    }
  }
  return acrossClients(async () => {
    const [f] = await sql<{
      admin_in: boolean; admin_named: string | null; bank_ok: boolean; bank_err: string | null; bank_set: boolean; ticked_by: string | null;
      rule_changed: boolean; team: number; widget: boolean; email: boolean; keys: number; convs: number;
    }[]>`select
      exists (select 1 from staff_users where tenant_id = ${tenant} and role = 'operations_admin' and active and last_login_at is not null) as admin_in,
      (select name from staff_users where tenant_id = ${tenant} and role = 'operations_admin' and active order by last_login_at desc nulls last limit 1) as admin_named,
      exists (select 1 from bank_connectors where tenant_id = ${tenant} and last_ok_at is not null and last_error is null) as bank_ok,
      (select last_error from bank_connectors where tenant_id = ${tenant}) as bank_err,
      exists (select 1 from bank_connectors where tenant_id = ${tenant}) as bank_set,
      (select done_by from client_onboarding where tenant_id = ${tenant} and item = 'rules_reviewed') as ticked_by,
      exists (select 1 from rule_changes where tenant_id = ${tenant}) as rule_changed,
      (select count(*)::int from staff_users where tenant_id = ${tenant} and active) as team,
      exists (select 1 from chat_widget where tenant_id = ${tenant} and live) as widget,
      exists (select 1 from email_channel where tenant_id = ${tenant} and live) as email,
      (select count(*)::int from api_keys where tenant_id = ${tenant} and revoked_at is null) as keys,
      (select count(*)::int from conversations where tenant_id = ${tenant} and mode = 'customer' and jsonb_array_length(messages) > 0) as convs`;
    const [inv] = await sql<NonNullable<Checklist["invite"]>[]>`select name, email, created_by, created_at, expires_at, used_at from client_invites
      where tenant_id = ${tenant} and cancelled_at is null order by id desc limit 1`;
    const demo = tenant === DEMO_TENANT;
    const channels = [f.widget && "website chat", f.email && "support email", f.keys > 0 && `${f.keys} API key${f.keys === 1 ? "" : "s"}`].filter(Boolean) as string[];
    const done: Record<ItemId, [boolean, string | null]> = {
      first_admin: [f.admin_in, f.admin_in ? f.admin_named : inv && !inv.used_at ? (new Date(inv.expires_at) < new Date() ? "The invite has expired: send a new one." : `Invite sent to ${inv.email}, not used yet.`) : null],
      bank: [demo || f.bank_ok, demo ? "The simulated bank (demo)" : f.bank_ok ? null : f.bank_set ? `Set up, but its last check failed${f.bank_err ? `: ${f.bank_err}` : ""}.` : null],
      rules_reviewed: [Boolean(f.ticked_by) || f.rule_changed, f.ticked_by ? `Ticked by ${f.ticked_by}` : f.rule_changed ? "They have changed a rule" : null],
      team: [f.team >= 2, `${f.team} active account${f.team === 1 ? "" : "s"}`],
      channel: [channels.length > 0, channels.length ? channels.join(", ") : null],
      test_conversation: [f.convs > 0, f.convs ? `${f.convs} conversation${f.convs === 1 ? "" : "s"}` : null],
    };
    const items = ITEMS.map((i) => ({ ...i, done: done[i.id][0], detail: done[i.id][1] }));
    return { items, ready: items.every((i) => i.done), invite: inv ?? null };
  });
}

/** Tick (or untick) "Rules reviewed with them". */
export async function markRulesReviewed(sql: Sql, by: OpsUser, tenant: string, done: boolean) {
  await acrossClients(async () => {
    if (done) await sql`insert into client_onboarding (tenant_id, item, done_by) values (${tenant}, 'rules_reviewed', ${by.name}) on conflict (tenant_id, item) do nothing`;
    else await sql`delete from client_onboarding where tenant_id = ${tenant} and item = 'rules_reviewed'`;
  });
  await logAccess(sql, by, done ? "ticked rules reviewed" : "unticked rules reviewed", { tenant });
  return { ok: true as const };
}

/**
 * The first-admin invite: a one-use link for a named person, valid for 72 hours. The link is returned once (to copy);
 * only its hash is kept. A new invite cancels the earlier unused one.
 */
export async function createInvite(sql: Sql, by: OpsUser, tenant: string, input: { name?: unknown; email?: unknown }) {
  const name = typeof input.name === "string" ? input.name.trim().slice(0, 80) : "";
  const email = cleanEmail(input.email);
  if (!name || !emailOk(email)) return { ok: false as const, error: "Give their name and work email." };
  const token = randomBytes(24).toString("base64url");
  const out = await acrossClients(async () => {
    const [t] = await sql<{ hosting: string }[]>`select hosting from tenants where id = ${tenant}`;
    if (!t) return "no_client" as const;
    if (t.hosting === "dedicated") return "dedicated" as const;
    // An email is one console account on the whole platform.
    const [taken] = await sql`select 1 from staff_users where email = ${email}`;
    if (taken) return "taken" as const;
    await sql`update client_invites set cancelled_at = now() where tenant_id = ${tenant} and used_at is null and cancelled_at is null`;
    await sql`insert into client_invites (tenant_id, token_hash, name, email, created_by, expires_at)
      values (${tenant}, ${sha(token)}, ${name}, ${email}, ${by.name}, ${new Date(Date.now() + INVITE_HOURS * 3_600_000)})`;
    return "ok" as const;
  });
  if (out === "no_client") return { ok: false as const, error: "No such client." };
  if (out === "dedicated") return { ok: false as const, error: "A dedicated copy's first admin is invited through its own settings (its setup guide), not from here." };
  if (out === "taken") return { ok: false as const, error: "That email already has a console account. Use another, or ask them to sign in." };
  await logAccess(sql, by, "sent the first-admin invite", { tenant, detail: `${name} · ${email} · valid ${INVITE_HOURS} hours` });
  return { ok: true as const, path: `/invite/${token}`, hours: INVITE_HOURS };
}

/** The invite behind a link, if it can still be used. Across clients: the link is how the request's client is found. */
export async function inviteFor(sql: Sql, token: string) {
  if (!token || token.length < 20 || token.length > 100) return null;
  return acrossClients(async () => {
    const [i] = await sql<{ id: number; tenant_id: string; client: string; name: string; email: string }[]>`
      select i.id, i.tenant_id, t.name as client, i.name, i.email from client_invites i join tenants t on t.id = i.tenant_id
      where i.token_hash = ${sha(token)} and i.used_at is null and i.cancelled_at is null and i.expires_at > now()`;
    if (!i) return null;
    useTenant(i.tenant_id, "first-admin invite");
    return i;
  });
}

/** Accept the invite: the institution's first operations admin chooses a password and is signed in to its console. */
export async function acceptInvite(sql: Sql, token: string, password: unknown, ua: string | null) {
  const i = await inviteFor(sql, token);
  if (!i) return { ok: false as const, error: "This invite link has been used, has expired or was replaced. Ask the Orkestra team for a new one." };
  const bad = passwordProblem(password);
  if (bad) return { ok: false as const, error: bad };
  const hash = await hashPassword(password as string);
  const made = await acrossClients(() => sql.begin(async (tx) => {
    const used = await tx`update client_invites set used_at = now() where tenant_id = ${i.tenant_id} and id = ${i.id} and used_at is null returning id`;
    if (!used.length) return false;
    const [taken] = await tx`select 1 from staff_users where email = ${i.email}`;
    if (taken) return false;
    await tx`insert into staff_users (tenant_id, id, name, email, role, password_hash, must_change)
      values (${i.tenant_id}, ${`u-${randomBytes(4).toString("hex")}`}, ${i.name}, ${i.email}, 'operations_admin', ${hash}, false)`;
    await tx`insert into audit_log (tenant_id, kind, tool, summary, staff) values (${i.tenant_id}, 'rule_edit', 'console_account',
      ${`console set up · first operations admin ${i.name} (invited by the Orkestra team)`}, ${i.name})`;
    return true;
  }));
  if (!made) return { ok: false as const, error: "This invite can't be used any more. Ask the Orkestra team for a new one." };
  await logAccess(sql, { id: null, name: i.name }, "first admin accepted the invite", { tenant: i.tenant_id, detail: i.email });
  const s = await signIn(sql, i.email, password, ua);
  return s.ok && s.token ? { ok: true as const, token: s.token } : { ok: true as const, token: null };
}

/** Go live: every checklist item done, then the client's status becomes live. */
export async function goLive(sql: Sql, by: OpsUser, tenant: string) {
  const [t] = await acrossClients(async () => sql<{ checks: string | null; sample_data: boolean }[]>`select checks, sample_data from tenants where id = ${tenant}`);
  if (t?.checks === "pending" || t?.checks === "rejected") return { ok: false as const, error: "Its company checks must be approved first (it signed up itself)." };
  if (t?.sample_data) return { ok: false as const, error: "It is still exploring with sample data: it goes when they connect their own system, or press Remove sample data on their Account page." };
  if (!(await clientPack(sql, tenant))) return { ok: false as const, error: "Alexis has no pack for its use case yet, so it can't go live until that pack is built." };
  const c = await checklist(sql, tenant);
  const missing = c.items.filter((i) => !i.done).map((i) => i.name);
  if (missing.length) return { ok: false as const, error: `Not ready yet: ${missing.join("; ")}.` };
  const r = await acrossClients(async () => sql`update tenants set status = 'live' where id = ${tenant} and status in ('onboarding','listening') returning id`);
  if (!r.length) return { ok: false as const, error: "Only a client in onboarding or listening can go live (resume a paused one first)." };
  await logAccess(sql, by, "made a client live", { tenant });
  return { ok: true as const };
}
