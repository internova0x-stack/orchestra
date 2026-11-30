import type { Sql } from "../db.ts";
import { MARKETS } from "../rules.ts";
import { seedClientRules } from "../seed.ts";
import { DEMO_TENANT, acrossClients } from "../tenant.ts";
import { logAccess, type OpsUser } from "./auth.ts";

// The back office's clients (docs/BACK-OFFICE.md, step 2): the institutions on the platform. The list and each client's
// page show who they are and plain facts about their setup (team accounts, Bank Connector, last activity), never their
// customers' conversations. Adding a client gives it the standard rule set; pausing one stops its Alexis (every message
// waits for its own team, lib/agent.ts operations) until it is resumed. Opening a client's page and every change are in
// the access log.

export const KINDS = ["bank", "fintech", "payment_company"] as const;
export const KIND_NAME: Record<(typeof KINDS)[number], string> = { bank: "Bank", fintech: "Fintech", payment_company: "Payment company" };
export const STATUSES = ["onboarding", "listening", "live", "paused"] as const;
export const STATUS_NAME: Record<(typeof STATUSES)[number], string> = { onboarding: "Onboarding", listening: "Listening", live: "Live", paused: "Paused" };
const MARKET_IDS = MARKETS.map((m) => m.id as string);

export interface ClientRow {
  id: string; name: string; kind: string; hosting: string; status: string; plan: string | null; markets: string[];
  created_at: Date; created_by: string | null; paused_at: Date | null; paused_by: string | null; pause_reason: string | null;
  team: number; bank: "own" | "demo" | "none"; last_activity: Date | null;
}

async function rows(sql: Sql, id?: string): Promise<ClientRow[]> {
  return acrossClients(async () => sql<ClientRow[]>`
    select t.id, t.name, t.kind, t.hosting, t.status, t.plan, t.markets, t.created_at, t.created_by, t.paused_at, t.paused_by, t.pause_reason,
      (select count(*)::int from staff_users u where u.tenant_id = t.id and u.active) as team,
      case when exists (select 1 from bank_connectors b where b.tenant_id = t.id) then 'own' when t.id = ${DEMO_TENANT} then 'demo' else 'none' end as bank,
      (select max(c.last_activity) from conversations c where c.tenant_id = t.id and c.mode = 'customer') as last_activity
    from tenants t ${id ? sql`where t.id = ${id}` : sql``}
    order by (t.id = ${DEMO_TENANT}), t.name`);
}

export async function listClients(sql: Sql) {
  return rows(sql);
}

/** One client's page. Opening it is written to the access log. */
export async function clientPage(sql: Sql, by: OpsUser, id: string) {
  const [c] = await rows(sql, id);
  if (!c) return null;
  await logAccess(sql, by, "opened a client page", { tenant: c.id });
  return c;
}

/** A short id from the name: lower case letters, numbers and dashes ("North Bank plc" → "north-bank-plc"). */
export function idFrom(name: string): string {
  return name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/, "");
}

function cleanMarkets(v: unknown): { ok: true; markets: string[] } | { ok: false; error: string } {
  const list = Array.isArray(v) ? v.map(String) : [];
  const bad = list.filter((m) => !MARKET_IDS.includes(m));
  if (bad.length) return { ok: false, error: `Unknown market: ${bad.join(", ")}.` };
  if (!list.length) return { ok: false, error: "Choose at least one market." };
  return { ok: true, markets: [...new Set(list)] };
}

/** Add a client: it starts in onboarding, on the shared platform unless dedicated, with the standard rule set. */
export async function addClient(sql: Sql, by: OpsUser, input: { name?: unknown; id?: unknown; kind?: unknown; markets?: unknown; plan?: unknown; hosting?: unknown }) {
  const name = typeof input.name === "string" ? input.name.trim().slice(0, 80) : "";
  if (name.length < 2) return { ok: false as const, error: "Give the institution's name." };
  const id = typeof input.id === "string" && input.id.trim() ? input.id.trim().toLowerCase() : idFrom(name);
  if (!/^[a-z0-9][a-z0-9-]{1,39}$/.test(id)) return { ok: false as const, error: "The short name uses letters, numbers and dashes (2 to 40)." };
  if (!KINDS.includes(input.kind as never)) return { ok: false as const, error: "Choose the kind of institution." };
  const m = cleanMarkets(input.markets);
  if (!m.ok) return m;
  const hosting = input.hosting === "dedicated" ? "dedicated" : "shared";
  const plan = typeof input.plan === "string" ? input.plan.trim().slice(0, 40) || null : null;
  const made = await acrossClients(async () => {
    const [taken] = await sql`select 1 from tenants where id = ${id}`;
    if (taken) return false;
    await sql`insert into tenants (id, name, kind, hosting, status, plan, markets, created_by)
      values (${id}, ${name}, ${input.kind as string}, ${hosting}, 'onboarding', ${plan}, ${m.markets}, ${by.name})`;
    return true;
  });
  if (!made) return { ok: false as const, error: `A client with the short name "${id}" already exists. Choose another.` };
  await seedClientRules(sql, id);
  await logAccess(sql, by, "added a client", { tenant: id, detail: `${name} · ${KIND_NAME[input.kind as (typeof KINDS)[number]]} · ${m.markets.join(", ")}${hosting === "dedicated" ? " · dedicated" : ""}` });
  return { ok: true as const, id };
}

/** Change a client's name, kind, markets or plan. */
export async function editClient(sql: Sql, by: OpsUser, id: string, input: { name?: unknown; kind?: unknown; markets?: unknown; plan?: unknown }) {
  const [c] = await rows(sql, id);
  if (!c) return { ok: false as const, error: "No such client." };
  const name = input.name === undefined ? c.name : typeof input.name === "string" ? input.name.trim().slice(0, 80) : "";
  if (name.length < 2) return { ok: false as const, error: "Give the institution's name." };
  const kind = input.kind === undefined ? c.kind : String(input.kind);
  if (!KINDS.includes(kind as never)) return { ok: false as const, error: "Choose the kind of institution." };
  let markets = c.markets;
  if (input.markets !== undefined) {
    const m = cleanMarkets(input.markets);
    if (!m.ok) return m;
    markets = m.markets;
  }
  const plan = input.plan === undefined ? c.plan : typeof input.plan === "string" ? input.plan.trim().slice(0, 40) || null : null;
  await acrossClients(async () => { await sql`update tenants set name = ${name}, kind = ${kind}, markets = ${markets}, plan = ${plan} where id = ${id}`; });
  const changed = [name !== c.name && `name → ${name}`, kind !== c.kind && `kind → ${kind}`, markets.join() !== c.markets.join() && `markets → ${markets.join(", ")}`, plan !== c.plan && `plan → ${plan ?? "none"}`].filter(Boolean);
  if (changed.length) await logAccess(sql, by, "changed a client", { tenant: id, detail: changed.join(" · ") });
  return { ok: true as const };
}

/** Pause a client: its Alexis stops answering and every message waits for its own team. A reason is required. */
export async function pauseClient(sql: Sql, by: OpsUser, id: string, reason: unknown) {
  const why = typeof reason === "string" ? reason.trim().slice(0, 300) : "";
  if (why.length < 3) return { ok: false as const, error: "Say why it's being paused (the client's team will see the pause)." };
  const r = await acrossClients(async () => sql`update tenants set paused_from = status, status = 'paused', paused_at = now(), paused_by = ${by.name}, pause_reason = ${why}
    where id = ${id} and status <> 'paused' returning id`);
  if (!r.length) return { ok: false as const, error: "That client isn't there, or is already paused." };
  await logAccess(sql, by, "paused a client", { tenant: id, detail: why });
  return { ok: true as const };
}

/** Resume a paused client: back to the status it had. */
export async function resumeClient(sql: Sql, by: OpsUser, id: string) {
  const r = await acrossClients(async () => sql<{ status: string }[]>`update tenants set status = coalesce(paused_from, 'onboarding'), paused_from = null, paused_at = null, paused_by = null, pause_reason = null
    where id = ${id} and status = 'paused' returning status`);
  if (!r.length) return { ok: false as const, error: "That client isn't paused." };
  await logAccess(sql, by, "resumed a client", { tenant: id, detail: `back to ${r[0].status}` });
  return { ok: true as const, status: r[0].status };
}
