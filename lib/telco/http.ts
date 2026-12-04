import { BankApiError } from "../bank/http.ts";
import type { Bill, Line, LineCheck, Outage, Plan, Purchase, Subscriber, SubscriberCheck, TelcoActionRequest, TelcoActionResult, TelcoConnector } from "./contract.ts";

// The Telco Connector API over HTTPS (public/openapi/telco-connector-v1.yaml): Orkestra calls any telco or ISP that
// implements the contract, with the address and key its admin connected on the API page. The key goes in the Authorization
// header and never reaches the browser. Errors are BankApiError (the connector error every pack shares).

export function httpTelco(baseUrl: string, apiKey: string, fetcher: typeof fetch = fetch): TelcoConnector {
  const base = baseUrl.replace(/\/+$/, "");

  async function call<T>(method: "GET" | "POST", path: string, opts: { query?: Record<string, string | number | undefined>; body?: unknown; idempotencyKey?: string } = {}): Promise<T> {
    const url = new URL(base + path);
    for (const [k, v] of Object.entries(opts.query ?? {})) if (v !== undefined && v !== "") url.searchParams.set(k, String(v));
    // A read is retried once on a network error or a 5xx; an action never is (its idempotency key makes a later retry safe).
    for (let attempt = 0; ; attempt++) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 10_000);
      try {
        const res = await fetcher(url, {
          method,
          headers: {
            Authorization: `Bearer ${apiKey}`,
            Accept: "application/json",
            ...(opts.body !== undefined ? { "Content-Type": "application/json" } : {}),
            ...(opts.idempotencyKey ? { "Idempotency-Key": opts.idempotencyKey } : {}),
          },
          body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
          signal: ctrl.signal,
        });
        if (res.status === 404) return null as T;
        if (!res.ok) {
          if (method === "GET" && res.status >= 500 && attempt === 0) continue;
          const text = await res.text().catch(() => "");
          throw new BankApiError(res.status, `Telco API ${method} ${path}: ${res.status} ${text.slice(0, 200)}`);
        }
        return (await res.json()) as T;
      } catch (err) {
        if (err instanceof BankApiError) throw err;
        if (method === "GET" && attempt === 0) continue;
        throw new BankApiError(0, `Telco API ${method} ${path}: ${(err as Error).message}`);
      } finally {
        clearTimeout(timer);
      }
    }
  }

  const seg = encodeURIComponent;
  const acct = (id: string) => `/accounts/${seg(id)}`;
  const list = async <T>(p: Promise<{ data: T[] } | null>) => (await p)?.data ?? [];
  const act = <T extends TelcoActionResult>(path: string, body: TelcoActionRequest & { plan_id?: string }, key: string) =>
    call<T>("POST", path, { body, idempotencyKey: key }).then((r) => r ?? ({ accepted: false, telco_reference: null, status: "not_found" } as T));

  return {
    verifyIdentity: (check: SubscriberCheck) => call<{ subscriber_id: string | null }>("POST", "/identity/verify", { body: check }).then((r) => r ?? { subscriber_id: null }),
    getSubscriber: (id) => call<Subscriber | null>("GET", `/subscribers/${seg(id)}`),
    listLines: (a) => list(call<{ data: Line[] }>("GET", `${acct(a)}/lines`)),
    searchPurchases: (a, q) => list(call<{ data: Purchase[] }>("GET", `${acct(a)}/purchases`, { query: q })),
    resendPurchase: (a, id, req, key) => act(`${acct(a)}/purchases/${seg(id)}/resend`, req, key),
    refundPurchase: (a, id, req, key) => act(`${acct(a)}/purchases/${seg(id)}/refund`, req, key),
    listBills: (a, q) => list(call<{ data: Bill[] }>("GET", `${acct(a)}/bills`, { query: q })),
    listPlans: (q) => list(call<{ data: Plan[] }>("GET", "/plans", { query: q })),
    changePlan: (a, lineId, planId, req, key) => act(`${acct(a)}/lines/${seg(lineId)}/plan`, { ...req, plan_id: planId }, key),
    getNetworkStatus: (q) => list(call<{ data: Outage[] }>("GET", "/network-status", { query: q })),
    checkLine: (a, lineId) => call<LineCheck | null>("GET", `${acct(a)}/lines/${seg(lineId)}/check`),
    restartRouter: (a, lineId, req, key) => act(`${acct(a)}/lines/${seg(lineId)}/restart-router`, req, key),
  };
}
