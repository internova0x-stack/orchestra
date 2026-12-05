import type { Sql } from "../db.ts";
import type { GamingConnector } from "./contract.ts";
import { simulatedOperator } from "./simulated.ts";
import { httpOperator } from "./http.ts";
import { BankApiError } from "../bank/http.ts";
import { clientConnector } from "../bank/clientBank.ts";
import { simulatedRecords } from "../sample.ts";

export type { GamingConnector } from "./contract.ts";

// Which operator Orkestra talks to for the current client: the client's own Gaming Connector from the API page (kept in
// bank_connectors, the one connector row a client has, whatever its pack); for a sample client (tenants.sample), the
// simulated operator in this app's database; any other client is refused ("not connected"), never shown invented records.

function notConnected(): GamingConnector {
  return new Proxy({} as GamingConnector, {
    get(_t, prop) {
      if (prop === "then") return undefined;
      return async () => { throw new BankApiError(503, "No Gaming Connector is set up for this company yet (Developers → Connectors)."); };
    },
  });
}

async function resolveOperator(sql: Sql, fetcher: typeof fetch = fetch): Promise<GamingConnector> {
  const own = await clientConnector(sql);
  if (own) return httpOperator(own.url, own.key, fetcher);
  if (await simulatedRecords(sql)) return simulatedOperator(sql);
  return notConnected();
}

/** The current client's operator: every call first works out which one, then passes the call on. */
export function operator(sql: Sql): GamingConnector {
  let resolved: Promise<GamingConnector> | null = null;
  const get = () => (resolved ??= resolveOperator(sql));
  return new Proxy({} as GamingConnector, {
    get(_t, prop) {
      if (prop === "then") return undefined;
      return async (...args: unknown[]) => {
        const c = await get();
        const fn = (c as unknown as Record<string | symbol, unknown>)[prop];
        if (typeof fn !== "function") throw new Error(`Gaming Connector has no ${String(prop)}`);
        return (fn as (...a: unknown[]) => unknown).apply(c, args);
      };
    },
  });
}
