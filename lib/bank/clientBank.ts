import type { Sql } from "../db.ts";
import type { BankConnector } from "./contract.ts";
import { BankApiError, httpBank } from "./http.ts";
import { openCreds, sealCreds } from "../crm/credentials.ts";
import { webhookUrlProblem } from "../api/webhooks.ts";
import { DEMO_TENANT, tenantId } from "../tenant.ts";
import { httpTelco } from "../telco/http.ts";
import { httpInsurer } from "../insurance/http.ts";
import { httpShop } from "../commerce/http.ts";
import { httpOperator } from "../gaming/http.ts";
import { clientPack } from "../packs/index.ts";
import { simulatedRecords } from "../sample.ts";

// Each client's own Bank Connector (docs/MULTI-TENANCY.md, step 4). A client's operations or IT admin connects the
// bank's implementation of the Bank Connector API on the API page: its base address and an API key, checked with one
// harmless read, then kept in `bank_connectors` with the key sealed (AES-256-GCM, lib/crm/credentials.ts); only its
// last 4 ever go back to the browser.
//
// Which bank a request talks to: the client's own connector when it has one; for the demo client only, otherwise
// BANK_API_URL + BANK_API_KEY from Vercel's settings, otherwise the simulated bank. Any other client without a
// connector is refused ("not connected"): the simulated bank's invented records are never shown to a real client.

type Fetch = typeof fetch;
export type BankSource = "client" | "env" | "simulated" | "none";

interface Row { base_url: string; key_sealed: string; key_last4: string; connected_by: string; connected_at: Date; last_ok_at: Date | null; last_error: string | null; last_error_at: Date | null }

// A short in-process cache so each bank call doesn't re-read the row; a change made here clears it at once.
const CACHE_MS = 30_000;
const g = globalThis as unknown as { __orchestraBankRows?: Map<string, { at: number; row: Row | null }> };
const cache = (g.__orchestraBankRows ??= new Map());
export function forgetBankCache() { cache.clear(); }

async function rowFor(sql: Sql, tenant: string): Promise<Row | null> {
  const hit = cache.get(tenant);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.row;
  const [row] = await sql<Row[]>`select base_url, key_sealed, key_last4, connected_by, connected_at, last_ok_at, last_error, last_error_at
    from bank_connectors where tenant_id = ${tenant}`;
  cache.set(tenant, { at: Date.now(), row: row ?? null });
  return row ?? null;
}

/** The current client's own connector address and key (whichever pack's connector it is), or null. */
export async function clientConnector(sql: Sql): Promise<{ url: string; key: string } | null> {
  const row = await rowFor(sql, tenantId());
  const key = row ? openCreds(row.key_sealed)?.key : null;
  return row && key ? { url: row.base_url, key } : null;
}

/** A connector that refuses every call: a client that hasn't connected its bank yet. */
function notConnected(): BankConnector {
  return new Proxy({} as BankConnector, {
    get(_t, prop) {
      if (prop === "kind") return "http";
      if (prop === "then") return undefined;
      return async () => { throw new BankApiError(503, "No Bank Connector is set up for this institution yet (Developers → Connectors → Bank Connector)."); };
    },
  });
}

/** The connector for the current client, and where it comes from. */
export async function resolveBank(sql: Sql, simulated: () => BankConnector, fetcher: Fetch = fetch): Promise<{ connector: BankConnector; source: BankSource }> {
  const tenant = tenantId();
  const row = await rowFor(sql, tenant);
  if (row) {
    const creds = openCreds(row.key_sealed);
    if (creds?.key) return { connector: httpBank(row.base_url, creds.key, fetcher), source: "client" };
    return { connector: notConnected(), source: "none" };
  }
  // A signed-up bank exploring with sample data (lib/sampleData.ts) uses the simulated bank too: the one shared with the Demo bank.
  if (tenant !== DEMO_TENANT) return (await simulatedRecords(sql, tenant)) ? { connector: simulated(), source: "simulated" } : { connector: notConnected(), source: "none" };
  const url = process.env.BANK_API_URL?.trim();
  const key = process.env.BANK_API_KEY?.trim();
  if (url && key) return { connector: httpBank(url, key, fetcher), source: "env" };
  return { connector: simulated(), source: "simulated" };
}

/**
 * A BankConnector whose every call first works out the current client's bank, then passes the call on. Every method
 * of the contract returns a promise, so callers keep writing `bank(sql).getTransferStatus(…)`.
 */
export function lazyBank(sql: Sql, simulated: () => BankConnector): BankConnector {
  let resolved: Promise<BankConnector> | null = null;
  const get = () => (resolved ??= resolveBank(sql, simulated).then((r) => r.connector));
  return new Proxy({} as BankConnector, {
    get(_t, prop) {
      if (prop === "then") return undefined;
      if (prop === "kind") return "http";
      return async (...args: unknown[]) => {
        const c = await get();
        const fn = (c as unknown as Record<string | symbol, unknown>)[prop];
        if (typeof fn !== "function") throw new Error(`Bank Connector has no ${String(prop)}`);
        return (fn as (...a: unknown[]) => unknown).apply(c, args);
      };
    },
  });
}

/** Which connector a client connects: its use case's (the Bank Connector, or a telco's Telco Connector). */
async function connectorKind(sql: Sql) {
  const useCase = (await clientPack(sql))?.useCase;
  if (useCase === "gaming") return { name: "Gaming Connector", party: "operator", openapi: "/openapi/gaming-connector-v1.yaml", example: "https://operator.example/support-connector/v1",
    probe: (url: string, key: string, fetcher: Fetch) => httpOperator(url, key, fetcher).getPlayer("orchestra-connection-check") };
  if (useCase === "commerce") return { name: "Commerce Connector", party: "shop", openapi: "/openapi/commerce-connector-v1.yaml", example: "https://shop.example/support-connector/v1",
    probe: (url: string, key: string, fetcher: Fetch) => httpShop(url, key, fetcher).getCustomer("orchestra-connection-check") };
  if (useCase === "insurance") return { name: "Insurance Connector", party: "insurer", openapi: "/openapi/insurance-connector-v1.yaml", example: "https://insurer.example/support-connector/v1",
    probe: (url: string, key: string, fetcher: Fetch) => httpInsurer(url, key, fetcher).getCustomer("orchestra-connection-check") };
  return useCase === "telco"
    ? { name: "Telco Connector", party: "telco", openapi: "/openapi/telco-connector-v1.yaml", example: "https://telco.example/support-connector/v1",
        probe: (url: string, key: string, fetcher: Fetch) => httpTelco(url, key, fetcher).getSubscriber("orchestra-connection-check") }
    : { name: "Bank Connector", party: "bank", openapi: "/openapi/bank-connector-v1.yaml", example: "https://bank.example/support-connector/v1",
        probe: (url: string, key: string, fetcher: Fetch) => httpBank(url, key, fetcher).getUser("orchestra-connection-check") };
}

/** The client's connector as the API page shows it (never the key itself). */
export async function bankView(sql: Sql) {
  const tenant = tenantId();
  const row = await rowFor(sql, tenant);
  const kind = await connectorKind(sql);
  const telco = kind.party !== "bank"; // BANK_API_URL is the demo bank's own setting, never another pack's
  const envUrl = telco ? undefined : process.env.BANK_API_URL?.trim();
  const envKey = telco ? false : Boolean(process.env.BANK_API_KEY?.trim());
  let host: string | null = null;
  const sample = tenant === DEMO_TENANT || (await simulatedRecords(sql, tenant));
  const source: BankSource = row ? "client" : !sample ? "none" : envUrl && envKey ? "env" : "simulated";
  try { host = row ? new URL(row.base_url).host : source === "env" ? new URL(envUrl!).host : null; } catch { host = "an address that isn't valid"; }
  return {
    source, host, demo: tenant === DEMO_TENANT,
    connector: { name: kind.name, party: kind.party, openapi: kind.openapi, example: kind.example },
    own: row ? { url: row.base_url, keyLast4: row.key_last4, connectedBy: row.connected_by, connectedAt: row.connected_at, lastOkAt: row.last_ok_at, lastError: row.last_error, lastErrorAt: row.last_error_at } : null,
    urlSet: Boolean(envUrl), keySet: envKey,
  };
}

/** A plain reason a bank's answer to the connection check is a problem. */
function checkProblem(err: unknown): string {
  const status = err instanceof BankApiError ? err.status : 0;
  if (status === 401 || status === 403) return "The bank refused the API key. Check it and try again.";
  if (status === 0) return "Couldn't reach that address. Check it, and that the bank's server accepts calls from Orkestra.";
  return `The bank answered with an error (${status}). Check the address points at its Bank Connector API.`;
}

/**
 * Connect the client's bank: the address must be public https; the key is checked with one harmless read (a user
 * that doesn't exist: "not found" is the right answer) before anything is stored.
 */
export async function connectBank(sql: Sql, by: string, input: { url?: unknown; key?: unknown }, fetcher: Fetch = fetch) {
  const url = typeof input.url === "string" ? input.url.trim().replace(/\/+$/, "") : "";
  const key = typeof input.key === "string" ? input.key.trim() : "";
  const bad = webhookUrlProblem(url);
  if (bad) return { ok: false as const, error: bad };
  if (key.length < 12 || key.length > 500 || /\s/.test(key)) return { ok: false as const, error: "Paste the API key the bank gave you (no spaces)." };
  const kind = await connectorKind(sql);
  try {
    await kind.probe(url, key, fetcher);
  } catch (err) {
    return { ok: false as const, error: checkProblem(err) };
  }
  const tenant = tenantId();
  await sql`insert into bank_connectors (tenant_id, base_url, key_sealed, key_last4, connected_by, connected_at, last_ok_at)
    values (${tenant}, ${url}, ${sealCreds({ key })}, ${key.slice(-4)}, ${by}, now(), now())
    on conflict (tenant_id) do update set base_url = excluded.base_url, key_sealed = excluded.key_sealed, key_last4 = excluded.key_last4,
      connected_by = excluded.connected_by, connected_at = excluded.connected_at, last_ok_at = excluded.last_ok_at, last_error = null, last_error_at = null`;
  forgetBankCache();
  // Its own system is connected: the sample data goes (lib/sampleData.ts).
  const { removeSampleData } = await import("../sampleData.ts");
  await removeSampleData(sql, by, "their own connector was connected");
  await log(sql, `${kind.name} · connected to ${new URL(url).host} · key checked and stored encrypted (ending ${key.slice(-4)})`, by);
  return { ok: true as const, host: new URL(url).host };
}

/** Check the stored connection again (Reconnect). */
export async function checkBank(sql: Sql, by: string, fetcher: Fetch = fetch) {
  const row = await rowFor(sql, tenantId());
  const key = row ? openCreds(row.key_sealed)?.key : null;
  if (!row || !key) return { ok: false as const, error: "No connector is set up yet." };
  const kind = await connectorKind(sql);
  try {
    await kind.probe(row.base_url, key, fetcher);
    await sql`update bank_connectors set last_ok_at = now(), last_error = null, last_error_at = null where tenant_id = ${tenantId()}`;
    forgetBankCache();
    await log(sql, `Bank Connector · connection checked · working`, by);
    return { ok: true as const };
  } catch (err) {
    const msg = checkProblem(err);
    await sql`update bank_connectors set last_error = ${msg}, last_error_at = now() where tenant_id = ${tenantId()}`;
    forgetBankCache();
    return { ok: false as const, error: msg };
  }
}

/** Forget the client's connector (and its key). The demo client goes back to Vercel's settings or the simulated bank. */
export async function disconnectBank(sql: Sql, by: string) {
  const r = await sql`delete from bank_connectors where tenant_id = ${tenantId()} returning base_url`;
  forgetBankCache();
  if (r.length) await log(sql, `Bank Connector · disconnected · the stored key was deleted`, by);
  return { ok: true as const };
}

async function log(sql: Sql, summary: string, staff: string) {
  await sql`insert into audit_log (tenant_id, tool_use_id, kind, tool, summary, staff)
    values (${tenantId()}, ${`bank-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`}, 'action', 'bank_connector', ${summary}, ${staff})`;
}
