import { AsyncLocalStorage } from "node:async_hooks";
import { db, type Sql } from "../db.ts";
import { tenantId, tenantSource, withTenant } from "../tenant.ts";

// Every call to the Orkestra API (Tomi, Dec 5: "How would I know if a potential user runs into a problem with endpoints";
// "build all three"): one `api_requests` row per call made with an API key, worked or refused, for the client the key
// belongs to. Never the request's or the answer's contents and never the key: when, which address, the answer's status,
// the error code and message the caller was given, which key (its id and name), and how long it took. A refused key
// whose id is known (ak_<id>_…) is recorded against that key's client with the real reason, which only that client's own
// team sees; the caller is told only that the key didn't work. Kept 30 days.

export const KEEP_DAYS = 30;

interface Call { key: { id: string; name: string } | null; refused: { tenant: string; id: string; name: string; reason: string } | null }
const call = new AsyncLocalStorage<Call>();

/** requireKey found a working key. */
export function noteKey(key: { id: string; name: string }): void {
  const c = call.getStore();
  if (c) c.key = key;
}

/** A key with a known id was refused: recorded against its client, with why. */
export function noteRefusedKey(tenant: string, id: string, name: string, reason: string): void {
  const c = call.getStore();
  if (c) c.refused = { tenant, id, name, reason };
}

/** The address with ids taken out, so calls to the same endpoint group together: /api/v1/conversations/{id}/messages. */
export function endpointOf(url: string): string {
  return new URL(url, "http://x").pathname
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, "{id}")
    .slice(0, 200);
}

const pruned = new Map<string, number>();

export interface RequestRow { tenant: string; method: string; endpoint: string; status: number; error: string | null; message: string | null; keyId: string | null; keyName: string | null; ms: number }

/** Writes one row; never throws. Old rows of the client are dropped at most once an hour per server. */
export async function recordRequest(sql: Sql, r: RequestRow): Promise<void> {
  try {
    await withTenant(r.tenant, async () => {
      await sql`insert into api_requests (tenant_id, method, endpoint, status, error, message, key_id, key_name, ms)
        values (${tenantId()}, ${r.method}, ${r.endpoint}, ${r.status}, ${r.error?.slice(0, 80) ?? null}, ${r.message?.slice(0, 300) ?? null},
          ${r.keyId}, ${r.keyName}, ${Math.max(0, Math.round(r.ms))})`;
      const last = pruned.get(r.tenant) ?? 0;
      if (Date.now() - last > 3_600_000) {
        pruned.set(r.tenant, Date.now());
        await sql`delete from api_requests where tenant_id = ${tenantId()} and at < now() - make_interval(days => ${KEEP_DAYS})`;
      }
    });
  } catch { /* the record is a convenience: a failed write never changes the answer */ }
}

/** What an error answer said: its `error` code and `message`, when it is JSON. */
async function errorOf(res: Response): Promise<{ error: string | null; message: string | null }> {
  if (res.status < 400 || !(res.headers.get("content-type") ?? "").includes("json")) return { error: null, message: null };
  try {
    const j = (await res.clone().json()) as { error?: unknown; message?: unknown; reason?: unknown };
    const s = (v: unknown) => (typeof v === "string" ? v : null);
    return { error: s(j.error), message: s(j.message) ?? s(j.reason) };
  } catch { return { error: null, message: null }; }
}

/**
 * Wraps an API route handler (inside tenantRequest) so each call is recorded for the client its key names. A call whose
 * key isn't recognised at all names no client and isn't recorded.
 */
export function logged<A extends [Request, ...unknown[]]>(handler: (...args: A) => Promise<Response>): (...args: A) => Promise<Response> {
  return (...args: A) => {
    const c: Call = { key: null, refused: null };
    return call.run(c, async () => {
      const req = args[0];
      const started = performance.now();
      let res: Response;
      try {
        res = await handler(...args);
      } catch (e) {
        await save(c, req, 500, { error: "server_error", message: "Orkestra couldn't finish the request." }, started);
        throw e;
      }
      await save(c, req, res.status, await errorOf(res), started);
      return res;
    });
  };
}

async function save(c: Call, req: Request, status: number, err: { error: string | null; message: string | null }, started: number) {
  const ms = performance.now() - started;
  const base = { method: req.method, endpoint: endpointOf(req.url), status, ms };
  if (!process.env.DATABASE_URL) return;
  const sql = db();
  if (c.key && tenantSource() === "API key") {
    await recordRequest(sql, { ...base, tenant: tenantId(), error: err.error, message: err.message, keyId: c.key.id, keyName: c.key.name });
  } else if (c.refused) {
    await recordRequest(sql, { ...base, tenant: c.refused.tenant, error: err.error ?? "unauthorized", message: c.refused.reason, keyId: c.refused.id, keyName: c.refused.name });
  }
}

export interface ApiActivity {
  last24: { calls: number; refused: number };
  rows: { at: string; method: string; endpoint: string; status: number; error: string | null; message: string | null; key_name: string | null; ms: number }[];
}

/** The signed-in client's own recent calls, newest first (all of them, or only those refused). */
export async function apiActivity(sql: Sql, onlyErrors: boolean): Promise<ApiActivity> {
  const [[n], rows] = await Promise.all([
    sql<{ calls: number; refused: number }[]>`select count(*)::int as calls, count(*) filter (where status >= 400)::int as refused
      from api_requests where tenant_id = ${tenantId()} and at > now() - interval '24 hours'`,
    sql<ApiActivity["rows"]>`select at, method, endpoint, status, error, message, key_name, ms from api_requests
      where tenant_id = ${tenantId()} and (${!onlyErrors} or status >= 400) order by at desc, id desc limit 50`,
  ]);
  return { last24: n, rows };
}
