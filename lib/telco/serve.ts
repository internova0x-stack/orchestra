import type { TelcoActionRequest, TelcoConnector } from "./contract.ts";

// The Telco Connector API served over HTTP paths, backed by any TelcoConnector: how a telco's own server answers each call
// in public/openapi/telco-connector-v1.yaml. Used by the tests to check the HTTP client against the contract.
//   POST /identity/verify                        GET /subscribers/{id}
//   GET  /accounts/{id}/lines                    GET /accounts/{id}/purchases
//   POST /accounts/{id}/purchases/{pid}/resend   POST /accounts/{id}/purchases/{pid}/refund
//   GET  /accounts/{id}/bills                    GET /plans
//   POST /accounts/{id}/lines/{lid}/plan         GET /network-status
//   GET  /accounts/{id}/lines/{lid}/check        POST /accounts/{id}/lines/{lid}/restart-router
// Every POST but the identity check needs an Idempotency-Key header.

type Reply = { status: number; body: unknown };
const notFound: Reply = { status: 404, body: { error: "not_found" } };
const bad: Reply = { status: 400, body: { error: "bad_request" } };
const num = (v: string | null) => (v == null || v === "" || !Number.isFinite(Number(v)) ? undefined : Number(v));
const str = (v: string | null) => (v == null || v === "" ? undefined : v.slice(0, 200));

function actionBody(body: unknown): TelcoActionRequest | null {
  const r = body as { reference?: unknown; requested_by?: unknown; reason?: unknown } | null;
  if (!r || typeof r.reference !== "string" || typeof r.requested_by !== "string") return null;
  return { reference: r.reference.slice(0, 80), requested_by: r.requested_by.slice(0, 80), reason: typeof r.reason === "string" ? r.reason.slice(0, 200) : null };
}

export async function serveTelco(c: TelcoConnector, method: string, path: string[], query: URLSearchParams, body: unknown, idempotencyKey: string | null): Promise<Reply> {
  const [a, id, sub, sid, act] = path;
  if (method === "POST" && a === "identity" && id === "verify" && path.length === 2) {
    const b = body as { full_name?: unknown; date_of_birth?: unknown; number?: unknown } | null;
    if (!b || typeof b.full_name !== "string" || typeof b.date_of_birth !== "string" || typeof b.number !== "string") return bad;
    return { status: 200, body: await c.verifyIdentity({ full_name: b.full_name, date_of_birth: b.date_of_birth, number: b.number }) };
  }
  if (method === "GET" && a === "subscribers" && id && path.length === 2) {
    const s = await c.getSubscriber(id);
    return s ? { status: 200, body: s } : notFound;
  }
  if (method === "GET" && a === "plans" && path.length === 1) {
    const kind = str(query.get("kind")), payment = str(query.get("payment"));
    return { status: 200, body: { data: await c.listPlans({ kind: kind === "mobile" || kind === "broadband" ? kind : undefined, payment: payment === "prepaid" || payment === "postpaid" ? payment : undefined }) } };
  }
  if (method === "GET" && a === "network-status" && path.length === 1) return { status: 200, body: { data: await c.getNetworkStatus({ area: str(query.get("area")) }) } };
  if (a !== "accounts" || !id) return notFound;
  if (method === "GET" && sub === "lines" && path.length === 3) return { status: 200, body: { data: await c.listLines(id) } };
  if (method === "GET" && sub === "purchases" && path.length === 3) {
    const kind = str(query.get("kind"));
    return { status: 200, body: { data: await c.searchPurchases(id, { id: str(query.get("id")), kind: kind === "airtime" || kind === "data" ? kind : undefined, amount: num(query.get("amount")) }) } };
  }
  if (method === "GET" && sub === "bills" && path.length === 3) return { status: 200, body: { data: await c.listBills(id, { id: str(query.get("id")) }) } };
  if (method === "GET" && sub === "lines" && sid && act === "check" && path.length === 5) {
    const r = await c.checkLine(id, sid);
    return r ? { status: 200, body: r } : notFound;
  }
  if (method === "POST" && path.length === 5 && sid) {
    if (!idempotencyKey) return { status: 400, body: { error: "idempotency_key_required" } };
    const req = actionBody(body);
    if (!req) return bad;
    if (sub === "purchases" && act === "resend") return { status: 200, body: await c.resendPurchase(id, sid, req, idempotencyKey) };
    if (sub === "purchases" && act === "refund") return { status: 200, body: await c.refundPurchase(id, sid, req, idempotencyKey) };
    if (sub === "lines" && act === "restart-router") return { status: 200, body: await c.restartRouter(id, sid, req, idempotencyKey) };
    if (sub === "lines" && act === "plan") {
      const plan = (body as { plan_id?: unknown }).plan_id;
      if (typeof plan !== "string") return bad;
      return { status: 200, body: await c.changePlan(id, sid, plan, req, idempotencyKey) };
    }
  }
  return notFound;
}
