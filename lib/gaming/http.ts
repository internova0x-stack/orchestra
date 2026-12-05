import { BankApiError } from "../bank/http.ts";
import type { Bet, Bonus, GamActionRequest, GamActionResult, GamingConnector, Player, PlayerCheck, Transaction } from "./contract.ts";

// The Gaming Connector API over HTTPS (public/openapi/gaming-connector-v1.yaml): Orkestra calls any operator that
// implements the contract, with the address and key its admin connected on the API page. The key goes in the Authorization
// header and never reaches the browser. Errors are BankApiError (the connector error every pack shares).

export function httpOperator(baseUrl: string, apiKey: string, fetcher: typeof fetch = fetch): GamingConnector {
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
          throw new BankApiError(res.status, `Gaming API ${method} ${path}: ${res.status} ${text.slice(0, 200)}`);
        }
        return (await res.json()) as T;
      } catch (err) {
        if (err instanceof BankApiError) throw err;
        if (method === "GET" && attempt === 0) continue;
        throw new BankApiError(0, `Gaming API ${method} ${path}: ${(err as Error).message}`);
      } finally {
        clearTimeout(timer);
      }
    }
  }

  const seg = encodeURIComponent;
  const pl = (id: string) => `/players/${seg(id)}`;
  const list = async <T>(p: Promise<{ data: T[] } | null>) => (await p)?.data ?? [];
  const act = <T extends GamActionResult>(path: string, body: GamActionRequest | (GamActionRequest & { [k: string]: unknown }), key: string) =>
    call<T>("POST", path, { body, idempotencyKey: key }).then((r) => r ?? ({ accepted: false, operator_reference: null, status: "not_found" } as T));

  return {
    verifyIdentity: (check: PlayerCheck) => call<{ player_id: string | null }>("POST", "/identity/verify", { body: check }).then((r) => r ?? { player_id: null }),
    getPlayer: (id) => call<Player | null>("GET", pl(id)),
    listTransactions: (p, q) => list(call<{ data: Transaction[] }>("GET", `${pl(p)}/transactions`, { query: q })),
    retryWithdrawal: (p, tx, req, key) => act(`${pl(p)}/withdrawals/${seg(tx)}/retry`, req, key),
    listBets: (p, q) => list(call<{ data: Bet[] }>("GET", `${pl(p)}/bets`, { query: q })),
    listBonuses: (p) => list(call<{ data: Bonus[] }>("GET", `${pl(p)}/bonuses`)),
    setDepositLimit: (p, limit, req, key) => act(`${pl(p)}/deposit-limit`, { ...req, ...limit }, key),
    startBreak: (p, brk, req, key) => act(`${pl(p)}/breaks`, { ...req, ...brk }, key),
  };
}
