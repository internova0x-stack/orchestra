import { BankApiError } from "../bank/http.ts";
import type { Claim, CustomerCheck, InsActionRequest, InsActionResult, InsCustomer, InsuranceConnector, NewClaim, Policy, PolicyDocument, Premium, WordingSection } from "./contract.ts";

// The Insurance Connector API over HTTPS (public/openapi/insurance-connector-v1.yaml): Orkestra calls any insurer that
// implements the contract, with the address and key its admin connected on the API page. The key goes in the Authorization
// header and never reaches the browser. Errors are BankApiError (the connector error every pack shares).

export function httpInsurer(baseUrl: string, apiKey: string, fetcher: typeof fetch = fetch): InsuranceConnector {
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
          throw new BankApiError(res.status, `Insurance API ${method} ${path}: ${res.status} ${text.slice(0, 200)}`);
        }
        return (await res.json()) as T;
      } catch (err) {
        if (err instanceof BankApiError) throw err;
        if (method === "GET" && attempt === 0) continue;
        throw new BankApiError(0, `Insurance API ${method} ${path}: ${(err as Error).message}`);
      } finally {
        clearTimeout(timer);
      }
    }
  }

  const seg = encodeURIComponent;
  const holder = (id: string) => `/policyholders/${seg(id)}`;
  const list = async <T>(p: Promise<{ data: T[] } | null>) => (await p)?.data ?? [];
  const act = <T extends InsActionResult>(path: string, body: InsActionRequest & { [k: string]: unknown } | InsActionRequest, key: string) =>
    call<T>("POST", path, { body, idempotencyKey: key }).then((r) => r ?? ({ accepted: false, insurer_reference: null, status: "not_found" } as T));

  return {
    verifyIdentity: (check: CustomerCheck) => call<{ customer_id: string | null }>("POST", "/identity/verify", { body: check }).then((r) => r ?? { customer_id: null }),
    getCustomer: (id) => call<InsCustomer | null>("GET", `/customers/${seg(id)}`),
    listPolicies: (h) => list(call<{ data: Policy[] }>("GET", `${holder(h)}/policies`)),
    getWording: async (h, p) => (await call<{ data: WordingSection[] } | null>("GET", `${holder(h)}/policies/${seg(p)}/wording`))?.data ?? null,
    listDocuments: (h, p) => list(call<{ data: PolicyDocument[] }>("GET", `${holder(h)}/policies/${seg(p)}/documents`)),
    sendDocument: (h, p, d, req, key) => act(`${holder(h)}/policies/${seg(p)}/documents/${seg(d)}/send`, req, key),
    listPremiums: (h, q) => list(call<{ data: Premium[] }>("GET", `${holder(h)}/premiums`, { query: q })),
    retryPremium: (h, id, req, key) => act(`${holder(h)}/premiums/${seg(id)}/retry`, req, key),
    setAutoRenew: (h, p, on, req, key) => act(`${holder(h)}/policies/${seg(p)}/auto-renew`, { ...req, on }, key),
    startClaim: (h, p, claim: NewClaim, req, key) => act(`${holder(h)}/policies/${seg(p)}/claims`, { ...req, ...claim }, key),
    listClaims: (h, q) => list(call<{ data: Claim[] }>("GET", `${holder(h)}/claims`, { query: q })),
  };
}
