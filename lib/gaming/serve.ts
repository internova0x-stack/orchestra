import type { GamActionRequest, GamingConnector } from "./contract.ts";

// The Gaming Connector API served over HTTP paths, backed by any GamingConnector: how an operator's own server answers each
// call in public/openapi/gaming-connector-v1.yaml. Used by the tests to check the HTTP client against it.
//   POST /identity/verify                       GET  /players/{id}
//   GET  /players/{id}/transactions             POST /players/{id}/withdrawals/{tid}/retry
//   GET  /players/{id}/bets                     GET  /players/{id}/bonuses
//   POST /players/{id}/deposit-limit            POST /players/{id}/breaks
// Every POST but the identity check needs an Idempotency-Key header.

type Reply = { status: number; body: unknown };
const notFound: Reply = { status: 404, body: { error: "not_found" } };
const bad: Reply = { status: 400, body: { error: "bad_request" } };
const str = (v: string | null) => (v == null || v === "" ? undefined : v.slice(0, 200));
const PERIODS = ["daily", "weekly", "monthly"] as const;
const KINDS = ["cooling_off", "self_exclusion"] as const;

function actionBody(body: unknown): GamActionRequest | null {
  const r = body as { reference?: unknown; requested_by?: unknown; reason?: unknown } | null;
  if (!r || typeof r.reference !== "string" || typeof r.requested_by !== "string") return null;
  return { reference: r.reference.slice(0, 80), requested_by: r.requested_by.slice(0, 80), reason: typeof r.reason === "string" ? r.reason.slice(0, 200) : null };
}

export async function serveOperator(c: GamingConnector, method: string, path: string[], query: URLSearchParams, body: unknown, idempotencyKey: string | null): Promise<Reply> {
  const [a, id, sub, tid, act] = path;
  if (method === "POST" && a === "identity" && id === "verify" && path.length === 2) {
    const b = body as { full_name?: unknown; date_of_birth?: unknown; account_number?: unknown } | null;
    if (!b || typeof b.full_name !== "string" || typeof b.date_of_birth !== "string" || typeof b.account_number !== "string") return bad;
    return { status: 200, body: await c.verifyIdentity({ full_name: b.full_name, date_of_birth: b.date_of_birth, account_number: b.account_number }) };
  }
  if (a !== "players" || !id) return notFound;
  if (method === "GET") {
    if (path.length === 2) { const r = await c.getPlayer(id); return r ? { status: 200, body: r } : notFound; }
    if (path.length !== 3) return notFound;
    if (sub === "transactions") return { status: 200, body: { data: await c.listTransactions(id, { id: str(query.get("id")) }) } };
    if (sub === "bets") return { status: 200, body: { data: await c.listBets(id, { id: str(query.get("id")) }) } };
    if (sub === "bonuses") return { status: 200, body: { data: await c.listBonuses(id) } };
    return notFound;
  }
  if (method !== "POST") return notFound;
  if (!idempotencyKey) return { status: 400, body: { error: "idempotency_key_required" } };
  const req = actionBody(body);
  if (!req) return bad;
  const b = body as Record<string, unknown>;
  if (sub === "withdrawals" && tid && act === "retry" && path.length === 5) return { status: 200, body: await c.retryWithdrawal(id, tid, req, idempotencyKey) };
  if (sub === "deposit-limit" && path.length === 3) {
    if (!PERIODS.includes(b.period as never) || typeof b.amount !== "string") return bad;
    return { status: 200, body: await c.setDepositLimit(id, { period: b.period as (typeof PERIODS)[number], amount: b.amount.slice(0, 20) }, req, idempotencyKey) };
  }
  if (sub === "breaks" && path.length === 3) {
    if (!KINDS.includes(b.kind as never) || typeof b.days !== "number" || !Number.isInteger(b.days) || b.days < 1 || b.days > 3650) return bad;
    return { status: 200, body: await c.startBreak(id, { kind: b.kind as (typeof KINDS)[number], days: b.days }, req, idempotencyKey) };
  }
  return notFound;
}
