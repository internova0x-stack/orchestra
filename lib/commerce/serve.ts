import type { ComActionRequest, CommerceConnector } from "./contract.ts";

// The Commerce Connector API served over HTTP paths, backed by any CommerceConnector: how a shop's own server answers each
// call in public/openapi/commerce-connector-v1.yaml. Used by the tests to check the HTTP client against it.
//   POST /identity/verify                       GET  /customers/{id}
//   GET  /customers/{id}/orders                 POST /customers/{id}/orders/{oid}/cancel
//   POST /customers/{id}/orders/{oid}/returns   POST /customers/{id}/orders/{oid}/refund
//   GET  /customers/{id}/returns                GET  /customers/{id}/vouchers
//   GET  /customers/{id}/payouts
// Every POST but the identity check needs an Idempotency-Key header.

type Reply = { status: number; body: unknown };
const notFound: Reply = { status: 404, body: { error: "not_found" } };
const bad: Reply = { status: 400, body: { error: "bad_request" } };
const str = (v: string | null) => (v == null || v === "" ? undefined : v.slice(0, 200));

function actionBody(body: unknown): ComActionRequest | null {
  const r = body as { reference?: unknown; requested_by?: unknown; reason?: unknown } | null;
  if (!r || typeof r.reference !== "string" || typeof r.requested_by !== "string") return null;
  return { reference: r.reference.slice(0, 80), requested_by: r.requested_by.slice(0, 80), reason: typeof r.reason === "string" ? r.reason.slice(0, 200) : null };
}

export async function serveShop(c: CommerceConnector, method: string, path: string[], query: URLSearchParams, body: unknown, idempotencyKey: string | null): Promise<Reply> {
  const [a, id, sub, oid, act] = path;
  if (method === "POST" && a === "identity" && id === "verify" && path.length === 2) {
    const b = body as { full_name?: unknown; email?: unknown; order_number?: unknown } | null;
    if (!b || typeof b.full_name !== "string" || typeof b.email !== "string" || typeof b.order_number !== "string") return bad;
    return { status: 200, body: await c.verifyIdentity({ full_name: b.full_name, email: b.email, order_number: b.order_number }) };
  }
  if (a !== "customers" || !id) return notFound;
  if (method === "GET") {
    if (path.length === 2) { const r = await c.getCustomer(id); return r ? { status: 200, body: r } : notFound; }
    if (path.length !== 3) return notFound;
    if (sub === "orders") return { status: 200, body: { data: await c.listOrders(id, { id: str(query.get("id")) }) } };
    if (sub === "returns") return { status: 200, body: { data: await c.listReturns(id) } };
    if (sub === "vouchers") return { status: 200, body: await c.listVouchers(id) };
    if (sub === "payouts") return { status: 200, body: { data: await c.listPayouts(id) } };
    return notFound;
  }
  if (method !== "POST" || sub !== "orders" || !oid || path.length !== 5) return notFound;
  if (!idempotencyKey) return { status: 400, body: { error: "idempotency_key_required" } };
  const req = actionBody(body);
  if (!req) return bad;
  const b = body as Record<string, unknown>;
  if (act === "cancel") return { status: 200, body: await c.cancelOrder(id, oid, req, idempotencyKey) };
  if (act === "refund") return { status: 200, body: await c.refundPayment(id, oid, req, idempotencyKey) };
  if (act === "returns") {
    if (!Array.isArray(b.items) || !b.items.every((x) => typeof x === "string") || typeof b.reason !== "string") return bad;
    return { status: 200, body: await c.startReturn(id, oid, { items: (b.items as string[]).slice(0, 20).map((x) => x.slice(0, 200)), reason: b.reason.slice(0, 500) }, req, idempotencyKey) };
  }
  return notFound;
}
