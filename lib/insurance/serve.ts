import type { InsActionRequest, InsuranceConnector } from "./contract.ts";

// The Insurance Connector API served over HTTP paths, backed by any InsuranceConnector: how an insurer's own server
// answers each call in public/openapi/insurance-connector-v1.yaml. Used by the tests to check the HTTP client against it.
//   POST /identity/verify                                GET  /customers/{id}
//   GET  /policyholders/{id}/policies                    GET  /policyholders/{id}/policies/{pid}/wording
//   GET  /policyholders/{id}/policies/{pid}/documents    POST /policyholders/{id}/policies/{pid}/documents/{did}/send
//   GET  /policyholders/{id}/premiums                    POST /policyholders/{id}/premiums/{rid}/retry
//   POST /policyholders/{id}/policies/{pid}/auto-renew   POST /policyholders/{id}/policies/{pid}/claims
//   GET  /policyholders/{id}/claims
// Every POST but the identity check needs an Idempotency-Key header.

type Reply = { status: number; body: unknown };
const notFound: Reply = { status: 404, body: { error: "not_found" } };
const bad: Reply = { status: 400, body: { error: "bad_request" } };
const str = (v: string | null) => (v == null || v === "" ? undefined : v.slice(0, 200));

function actionBody(body: unknown): InsActionRequest | null {
  const r = body as { reference?: unknown; requested_by?: unknown; reason?: unknown } | null;
  if (!r || typeof r.reference !== "string" || typeof r.requested_by !== "string") return null;
  return { reference: r.reference.slice(0, 80), requested_by: r.requested_by.slice(0, 80), reason: typeof r.reason === "string" ? r.reason.slice(0, 200) : null };
}

export async function serveInsurer(c: InsuranceConnector, method: string, path: string[], query: URLSearchParams, body: unknown, idempotencyKey: string | null): Promise<Reply> {
  const [a, id, sub, sid, part, did, act] = path;
  if (method === "POST" && a === "identity" && id === "verify" && path.length === 2) {
    const b = body as { full_name?: unknown; date_of_birth?: unknown; policy_number?: unknown } | null;
    if (!b || typeof b.full_name !== "string" || typeof b.date_of_birth !== "string" || typeof b.policy_number !== "string") return bad;
    return { status: 200, body: await c.verifyIdentity({ full_name: b.full_name, date_of_birth: b.date_of_birth, policy_number: b.policy_number }) };
  }
  if (method === "GET" && a === "customers" && id && path.length === 2) {
    const r = await c.getCustomer(id);
    return r ? { status: 200, body: r } : notFound;
  }
  if (a !== "policyholders" || !id) return notFound;
  if (method === "GET") {
    if (sub === "policies" && path.length === 3) return { status: 200, body: { data: await c.listPolicies(id) } };
    if (sub === "premiums" && path.length === 3) return { status: 200, body: { data: await c.listPremiums(id, { policy_id: str(query.get("policy_id")) }) } };
    if (sub === "claims" && path.length === 3) return { status: 200, body: { data: await c.listClaims(id, { id: str(query.get("id")) }) } };
    if (sub === "policies" && sid && part === "wording" && path.length === 5) {
      const w = await c.getWording(id, sid);
      return w ? { status: 200, body: { data: w } } : notFound;
    }
    if (sub === "policies" && sid && part === "documents" && path.length === 5) return { status: 200, body: { data: await c.listDocuments(id, sid) } };
    return notFound;
  }
  if (method !== "POST" || !sid) return notFound;
  if (!idempotencyKey) return { status: 400, body: { error: "idempotency_key_required" } };
  const req = actionBody(body);
  if (!req) return bad;
  const b = body as Record<string, unknown>;
  if (sub === "premiums" && part === "retry" && path.length === 5) return { status: 200, body: await c.retryPremium(id, sid, req, idempotencyKey) };
  if (sub === "policies" && part === "auto-renew" && path.length === 5) {
    if (typeof b.on !== "boolean") return bad;
    return { status: 200, body: await c.setAutoRenew(id, sid, b.on, req, idempotencyKey) };
  }
  if (sub === "policies" && part === "claims" && path.length === 5) {
    if (typeof b.incident_date !== "string" || typeof b.what_happened !== "string") return bad;
    return { status: 200, body: await c.startClaim(id, sid, { incident_date: b.incident_date.slice(0, 10), what_happened: b.what_happened.slice(0, 2000), where: typeof b.where === "string" ? b.where.slice(0, 200) : null }, req, idempotencyKey) };
  }
  if (sub === "policies" && part === "documents" && did && act === "send" && path.length === 7) return { status: 200, body: await c.sendDocument(id, sid, did, req, idempotencyKey) };
  return notFound;
}
