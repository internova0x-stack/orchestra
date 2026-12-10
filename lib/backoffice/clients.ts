import type { Sql } from "../db.ts";
import { MARKETS } from "../rules.ts";
import { addMissingRules, seedClientRules } from "../seed.ts";
import { cleanLines } from "../packs/index.ts";
import { loadSampleData } from "../sampleData.ts";
import { DEMO_TENANT, acrossClients } from "../tenant.ts";
import { isCopy } from "../copy.ts";
import { logAccess, type OpsUser } from "./auth.ts";
import { cleanRegion } from "../dataRegion.ts";
import { USE_CASES } from "../companyDocuments.ts";

const useCaseName = (id: string | null | undefined) => USE_CASES.find((u) => u.id === id)?.name ?? id ?? "";
import { applyListedPlan, billingCurrencyOf, listedPlan, useCurrencyUnits } from "../pricing.ts";

// The back office's clients (docs/BACK-OFFICE.md, step 2): the institutions on the platform. The list and each client's
// page show who they are and plain facts about their setup (team accounts, Bank Connector, last activity), never their
// customers' conversations. Adding a client gives it the standard rule set; pausing one stops its Alexis (every message
// waits for its own team, lib/agent.ts operations) until it is resumed. Opening a client's page and every change are in
// the access log.

export const KINDS = ["bank", "fintech", "payment_company", "other"] as const;
export const KIND_NAME: Record<(typeof KINDS)[number], string> = { bank: "Bank", fintech: "Fintech", payment_company: "Payment company", other: "Other (see its use case)" };
export const STATUSES = ["onboarding", "listening", "live", "paused"] as const;
export const STATUS_NAME: Record<(typeof STATUSES)[number], string> = { onboarding: "Onboarding", listening: "Listening", live: "Live", paused: "Paused" };
const MARKET_IDS = MARKETS.map((m) => m.id as string);

export interface ClientRow {
  id: string; name: string; address?: string | null; website?: string | null; kind: string; hosting: string; status: string; plan: string | null; markets: string[];
  /** Its home country (a market id, Dec 4): sets the bill's currency (lib/pricing.ts). */
  country: string | null; currency: string;
  /** Where its data is stored (Dec 4, lib/dataRegion.ts): a dedicated client's own region (null for shared clients, who use
   * the platform's), and the region its copy last reported. */
  data_region: string | null; reported_region: string | null;
  /** What it does (sign-up, Dec 4: lib/signup.ts USE_CASES) and its company checks (null: not needed; pending until approved). */
  use_case: string | null; lines: string[] | null; checks: string | null; checks_by: string | null; checks_at: Date | null;
  created_at: Date; created_by: string | null; paused_at: Date | null; paused_by: string | null; pause_reason: string | null;
  team: number; bank: "own" | "demo" | "none"; last_activity: Date | null;
  /** Dedicated clients (Phase 3): the monthly hosting charge, and when their copy last reported (its figures come from there). */
  hosting_fee: number | null; report_at: Date | null;
}

async function rows(sql: Sql, id?: string): Promise<ClientRow[]> {
  const list = await acrossClients(async () => sql<(ClientRow & { report_client: { team?: number; bank?: string; lastActivity?: string | null; dataRegion?: string | null } | null })[]>`
    select t.id, t.name, t.address, t.website, t.kind, t.hosting, t.status, t.plan, t.markets, t.country, t.data_region, t.use_case, t.lines, t.checks, t.checks_by, t.checks_at, t.created_at, t.created_by, t.paused_at, t.paused_by, t.pause_reason,
      t.hosting_fee::float8 as hosting_fee, o.last_report_at as report_at, o.report->'client' as report_client,
      (select count(*)::int from staff_users u where u.tenant_id = t.id and u.active) as team,
      case when exists (select 1 from bank_connectors b where b.tenant_id = t.id) then 'own' when t.id = ${DEMO_TENANT} then 'demo' else 'none' end as bank,
      (select max(c.last_activity) from conversations c where c.tenant_id = t.id and c.mode = 'customer') as last_activity
    from tenants t left join ops_copies o on o.client_id = t.id ${id ? sql`where t.id = ${id}` : sql``}
    order by (t.id = ${DEMO_TENANT}), t.name`);
  // A dedicated client's team, Bank Connector and last activity are in its copy: they come from its latest report.
  return list.map(({ report_client: rc, ...row }) => {
    const c = { ...row, currency: billingCurrencyOf(row.country), reported_region: rc?.dataRegion ?? null };
    return c.hosting === "dedicated" && !isCopy()
      ? { ...c, team: rc?.team ?? 0, bank: rc?.bank === "own" ? "own" as const : "none" as const, last_activity: rc?.lastActivity ? new Date(rc.lastActivity) : null }
      : c;
  });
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

/** The use case and kind together (Part C step 1): bank, fintech and payment company are types within payments and
 * banking; any other use case has kind 'other'. A use case left out is payments and banking. */
function cleanUseCase(useCase: unknown, kind: unknown): { ok: true; useCase: string; kind: string } | { ok: false; error: string } {
  const u = useCase === undefined || useCase === null || useCase === "" ? "payments_banking" : String(useCase);
  if (!USE_CASES.some((x) => x.id === u)) return { ok: false, error: "Choose what the company does (its use case)." };
  if (u !== "payments_banking") return { ok: true, useCase: u, kind: "other" };
  if (!KINDS.includes(kind as never) || kind === "other") return { ok: false, error: "Choose the kind of institution (bank, fintech or payment company)." };
  return { ok: true, useCase: u, kind: String(kind) };
}

/** Add a client: it starts in onboarding, on the shared platform unless dedicated, with the standard rule set. */
/** A home country: one of the client's markets (the first one when none is given). */
function cleanCountry(v: unknown, markets: string[]): { ok: true; country: string } | { ok: false; error: string } {
  const c = typeof v === "string" && v.trim() ? v.trim().toUpperCase() : markets[0];
  if (!MARKET_IDS.includes(c)) return { ok: false, error: `Unknown home country: ${c}.` };
  if (!markets.includes(c)) return { ok: false, error: "The home country must be one of the client's markets." };
  return { ok: true, country: c };
}

export async function addClient(sql: Sql, by: OpsUser, input: { name?: unknown; id?: unknown; kind?: unknown; useCase?: unknown; lines?: unknown; markets?: unknown; country?: unknown; plan?: unknown; hosting?: unknown; dataRegion?: unknown }) {
  const name = typeof input.name === "string" ? input.name.trim().slice(0, 80) : "";
  if (name.length < 2) return { ok: false as const, error: "Give the institution's name." };
  const id = typeof input.id === "string" && input.id.trim() ? input.id.trim().toLowerCase() : idFrom(name);
  if (!/^[a-z0-9][a-z0-9-]{1,39}$/.test(id)) return { ok: false as const, error: "The short name uses letters, numbers and dashes (2 to 40)." };
  const uc = cleanUseCase(input.useCase, input.kind);
  if (!uc.ok) return uc;
  const ln = cleanLines(uc.useCase, input.lines);
  if (!ln.ok) return ln;
  const m = cleanMarkets(input.markets);
  if (!m.ok) return m;
  const home = cleanCountry(input.country, m.markets);
  if (!home.ok) return home;
  const hosting = input.hosting === "dedicated" ? "dedicated" : "shared";
  const region = regionInput(input.dataRegion, hosting);
  if (!region.ok) return region;
  const plan = cleanPlan(input.plan);
  const made = await acrossClients(async () => {
    const [taken] = await sql`select 1 from tenants where id = ${id}`;
    if (taken) return false;
    await sql`insert into tenants (id, name, kind, use_case, lines, hosting, status, plan, markets, country, data_region, created_by)
      values (${id}, ${name}, ${uc.kind}, ${uc.useCase}, ${ln.lines}, ${hosting}, 'onboarding', ${plan}, ${m.markets}, ${home.country}, ${region.region}, ${by.name})`;
    return true;
  });
  if (!made) return { ok: false as const, error: `A client with the short name "${id}" already exists. Choose another.` };
  await seedClientRules(sql, id);
  const priced = await pricePlan(sql, by, id, plan, home.country);
  await logAccess(sql, by, "added a client", { tenant: id, detail: `${name} · ${useCaseName(uc.useCase)}${uc.kind === "other" ? "" : ` (${KIND_NAME[uc.kind as (typeof KINDS)[number]]})`} · ${m.markets.join(", ")} · home ${home.country}, billed in ${billingCurrencyOf(home.country)}${hosting === "dedicated" ? ` · dedicated${region.region ? `, data in ${region.region}` : ""}` : ""}${priced}` });
  return { ok: true as const, id };
}

/** A dedicated client's data region (optional until its copy is set up); a shared client uses the platform's, so none. */
function regionInput(v: unknown, hosting: string): { ok: true; region: string | null } | { ok: false; error: string } {
  if (hosting !== "dedicated" || v === undefined || v === null || v === "") return { ok: true, region: null };
  const region = cleanRegion(v);
  return region ? { ok: true, region } : { ok: false, error: "Choose one of the listed data regions." };
}

const cleanPlan = (v: unknown) => {
  const p = typeof v === "string" ? v.trim().slice(0, 40) || null : null;
  return listedPlan(p) ?? p;
};

/** A listed plan's prices onto the client's Billing rules (lib/pricing.ts); the note for the access log. */
async function pricePlan(sql: Sql, by: OpsUser, id: string, plan: string | null, country: string | null): Promise<string> {
  const p = await applyListedPlan(sql, id, plan, country, `${by.name} (Orkestra)`);
  if (p) return ` · ${p.plan} prices in ${p.currency} from the price list`;
  await useCurrencyUnits(sql, id, country);
  return "";
}

/** Change a client's name, kind, markets, home country or plan. */
export async function editClient(sql: Sql, by: OpsUser, id: string, input: { name?: unknown; kind?: unknown; useCase?: unknown; lines?: unknown; markets?: unknown; country?: unknown; plan?: unknown; hostingFee?: unknown; dataRegion?: unknown }) {
  const [c] = await rows(sql, id);
  if (!c) return { ok: false as const, error: "No such client." };
  const name = input.name === undefined ? c.name : typeof input.name === "string" ? input.name.trim().slice(0, 80) : "";
  if (name.length < 2) return { ok: false as const, error: "Give the institution's name." };
  const uc = cleanUseCase(input.useCase === undefined ? c.use_case : input.useCase, input.kind === undefined ? c.kind : input.kind);
  if (!uc.ok) return uc;
  const { kind, useCase } = uc;
  // Its business lines (Dec 10): kept unless given; a use case without lines has none.
  const ln = cleanLines(useCase, input.lines !== undefined ? input.lines : useCase === c.use_case ? c.lines : null);
  if (!ln.ok) return ln;
  const lines = ln.lines;
  const linesChanged = (lines ?? []).join() !== (c.lines ?? []).join();
  let markets = c.markets;
  if (input.markets !== undefined) {
    const m = cleanMarkets(input.markets);
    if (!m.ok) return m;
    markets = m.markets;
  }
  const plan = input.plan === undefined ? c.plan : cleanPlan(input.plan);
  // The home country: kept when the markets still include it, else the first market (unless one is given).
  const home = cleanCountry(input.country !== undefined ? input.country : c.country && markets.includes(c.country) ? c.country : undefined, markets);
  if (!home.ok) return home;
  const country = home.country;
  // The monthly hosting charge, for a dedicated client only (Tomi, Dec 1: "plan plus a hosting charge").
  let fee = c.hosting_fee;
  if (input.hostingFee !== undefined && input.hostingFee !== "") {
    if (c.hosting !== "dedicated") return { ok: false as const, error: "Only a dedicated client has a hosting charge." };
    const n = Number(String(input.hostingFee).replace(/[,\s$£€₦]/g, ""));
    if (!Number.isFinite(n) || n < 0 || n > 1_000_000) return { ok: false as const, error: "Give the monthly hosting charge as a number, e.g. 500." };
    fee = Math.round(n * 100) / 100;
  }
  let dataRegion = c.data_region;
  if (input.dataRegion !== undefined) {
    if (c.hosting !== "dedicated") { if (input.dataRegion) return { ok: false as const, error: "A shared client's data is kept in the shared platform's region." }; }
    else {
      const r = regionInput(input.dataRegion, c.hosting);
      if (!r.ok) return r;
      dataRegion = r.region;
    }
  }
  await acrossClients(async () => { await sql`update tenants set name = ${name}, kind = ${kind}, use_case = ${useCase}, lines = ${lines}, markets = ${markets}, country = ${country}, plan = ${plan}, hosting_fee = ${fee}, data_region = ${dataRegion} where id = ${id}`; });
  const priced = plan !== c.plan || country !== c.country ? await pricePlan(sql, by, id, plan, country) : "";
  // New lines bring their rules; a company still exploring gets sample customers for the lines it now has.
  if (linesChanged && useCase === c.use_case) {
    await addMissingRules(sql, id);
    const [t] = await acrossClients(async () => sql<{ sample_data: boolean }[]>`select sample_data from tenants where id = ${id}`);
    if (t?.sample_data) await loadSampleData(sql, id, useCase);
  }
  const changed = [name !== c.name && `name → ${name}`, linesChanged && `business lines → ${lines ? lines.join(", ") : "all"}`, useCase !== c.use_case && `use case → ${useCaseName(useCase)}`, kind !== c.kind && `kind → ${kind}`, markets.join() !== c.markets.join() && `markets → ${markets.join(", ")}`, country !== c.country && `home country → ${country}, billed in ${billingCurrencyOf(country)}`, plan !== c.plan && `plan → ${plan ?? "none"}`, fee !== c.hosting_fee && `hosting charge → ${fee ?? "none"}`, dataRegion !== c.data_region && `data region → ${dataRegion ?? "not recorded"}`].filter(Boolean);
  if (changed.length) await logAccess(sql, by, "changed a client", { tenant: id, detail: changed.join(" · ") + priced });
  return { ok: true as const };
}

/**
 * Approve a signed-up company's checks (Owners and Admins): its website chat, support email and API keys start working,
 * and it can go live once its onboarding is done. The full review of its details and documents comes in Part B step 3.
 */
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
