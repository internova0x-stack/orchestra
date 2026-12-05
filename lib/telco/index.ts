import type { Sql } from "../db.ts";
import type { TelcoConnector } from "./contract.ts";
import { simulatedTelco } from "./simulated.ts";
import { httpTelco } from "./http.ts";
import { BankApiError } from "../bank/http.ts";
import { clientConnector } from "../bank/clientBank.ts";
import { simulatedRecords } from "../sample.ts";

export type { TelcoConnector } from "./contract.ts";

// Which telco Orkestra talks to for the current client: the client's own Telco Connector from the API page (kept in
// bank_connectors, the one connector row a client has, whatever its pack); for a sample client (tenants.sample), the
// simulated telco in this app's database; any other client is refused ("not connected"), never shown invented records.

function notConnected(): TelcoConnector {
  return new Proxy({} as TelcoConnector, {
    get(_t, prop) {
      if (prop === "then") return undefined;
      return async () => { throw new BankApiError(503, "No Telco Connector is set up for this company yet (Developers → Connectors)."); };
    },
  });
}

async function resolveTelco(sql: Sql, fetcher: typeof fetch = fetch): Promise<TelcoConnector> {
  const own = await clientConnector(sql);
  if (own) return httpTelco(own.url, own.key, fetcher);
  if (await simulatedRecords(sql)) return simulatedTelco(sql);
  return notConnected();
}

/** The current client's telco: every call first works out which one, then passes the call on. */
export function telco(sql: Sql): TelcoConnector {
  let resolved: Promise<TelcoConnector> | null = null;
  const get = () => (resolved ??= resolveTelco(sql));
  return new Proxy({} as TelcoConnector, {
    get(_t, prop) {
      if (prop === "then") return undefined;
      return async (...args: unknown[]) => {
        const c = await get();
        const fn = (c as unknown as Record<string | symbol, unknown>)[prop];
        if (typeof fn !== "function") throw new Error(`Telco Connector has no ${String(prop)}`);
        return (fn as (...a: unknown[]) => unknown).apply(c, args);
      };
    },
  });
}
