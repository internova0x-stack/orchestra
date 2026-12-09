import { BankApiError } from "../bank/http.ts";
import type { ComActionRequest, ComActionResult, ComCustomer, CommerceConnector, CustomerCheck, FoodOrder, Order, Payout, Return, Trip, Voucher } from "./contract.ts";

// The Commerce Connector API over HTTPS (public/openapi/commerce-connector-v1.yaml): Orkestra calls any shop that
// implements the contract, with the address and key its admin connected on the API page. The key goes in the Authorization
// header and never reaches the browser. Errors are BankApiError (the connector error every pack shares).

export function httpShop(baseUrl: string, apiKey: string, fetcher: typeof fetch = fetch): CommerceConnector {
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
          throw new BankApiError(res.status, `Commerce API ${method} ${path}: ${res.status} ${text.slice(0, 200)}`);
        }
        return (await res.json()) as T;
      } catch (err) {
        if (err instanceof BankApiError) throw err;
        if (method === "GET" && attempt === 0) continue;
        throw new BankApiError(0, `Commerce API ${method} ${path}: ${(err as Error).message}`);
      } finally {
        clearTimeout(timer);
      }
    }
  }

  const seg = encodeURIComponent;
  const cust = (id: string) => `/customers/${seg(id)}`;
  const list = async <T>(p: Promise<{ data: T[] } | null>) => (await p)?.data ?? [];
  const act = <T extends ComActionResult>(path: string, body: ComActionRequest | (ComActionRequest & { [k: string]: unknown }), key: string) =>
    call<T>("POST", path, { body, idempotencyKey: key }).then((r) => r ?? ({ accepted: false, shop_reference: null, status: "not_found" } as T));

  return {
    verifyIdentity: (check: CustomerCheck) => call<{ customer_id: string | null }>("POST", "/identity/verify", { body: check }).then((r) => r ?? { customer_id: null }),
    getCustomer: (id) => call<ComCustomer | null>("GET", cust(id)),
    listOrders: (c, q) => list(call<{ data: Order[] }>("GET", `${cust(c)}/orders`, { query: q })),
    cancelOrder: (c, o, req, key) => act(`${cust(c)}/orders/${seg(o)}/cancel`, req, key),
    startReturn: (c, o, ret, req, key) => act(`${cust(c)}/orders/${seg(o)}/returns`, { ...req, ...ret }, key),
    refundPayment: (c, o, req, key, line = "shop") => act(`${cust(c)}/${line === "rides" ? "trips" : line === "food" ? "food-orders" : "orders"}/${seg(o)}/refund`, req, key),
    listReturns: (c) => list(call<{ data: Return[] }>("GET", `${cust(c)}/returns`)),
    listVouchers: async (c) => (await call<{ store_credit: string; currency: string; vouchers: Voucher[] } | null>("GET", `${cust(c)}/vouchers`)) ?? { store_credit: "0", currency: "", vouchers: [] },
    listPayouts: (c) => list(call<{ data: Payout[] }>("GET", `${cust(c)}/payouts`)),
    listTrips: (c, q) => list(call<{ data: Trip[] }>("GET", `${cust(c)}/trips`, { query: q })),
    refundCancellationFee: (c, t, req, key) => act(`${cust(c)}/trips/${seg(t)}/fee-refund`, req, key),
    listFoodOrders: (c, q) => list(call<{ data: FoodOrder[] }>("GET", `${cust(c)}/food-orders`, { query: q })),
    cancelFoodOrder: (c, o, req, key) => act(`${cust(c)}/food-orders/${seg(o)}/cancel`, req, key),
    refundMissingItems: (c, o, items, req, key) => act(`${cust(c)}/food-orders/${seg(o)}/missing-items`, { ...req, items }, key),
  };
}
