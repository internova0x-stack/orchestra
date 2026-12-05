import type { Sql } from "../db.ts";
import type { CommerceConnector } from "./contract.ts";
import { simulatedShop } from "./simulated.ts";
import { httpShop } from "./http.ts";
import { BankApiError } from "../bank/http.ts";
import { clientConnector } from "../bank/clientBank.ts";
import { simulatedRecords } from "../sample.ts";

export type { CommerceConnector } from "./contract.ts";

// Which shop Orkestra talks to for the current client: the client's own Commerce Connector from the API page (kept in
// bank_connectors, the one connector row a client has, whatever its pack); for a sample client (tenants.sample), the
// simulated shop in this app's database; any other client is refused ("not connected"), never shown invented records.

function notConnected(): CommerceConnector {
  return new Proxy({} as CommerceConnector, {
    get(_t, prop) {
      if (prop === "then") return undefined;
      return async () => { throw new BankApiError(503, "No Commerce Connector is set up for this company yet (Developers → Connectors)."); };
    },
  });
}

async function resolveShop(sql: Sql, fetcher: typeof fetch = fetch): Promise<CommerceConnector> {
  const own = await clientConnector(sql);
  if (own) return httpShop(own.url, own.key, fetcher);
  if (await simulatedRecords(sql)) return simulatedShop(sql);
  return notConnected();
}

/** The current client's shop: every call first works out which one, then passes the call on. */
export function shop(sql: Sql): CommerceConnector {
  let resolved: Promise<CommerceConnector> | null = null;
  const get = () => (resolved ??= resolveShop(sql));
  return new Proxy({} as CommerceConnector, {
    get(_t, prop) {
      if (prop === "then") return undefined;
      return async (...args: unknown[]) => {
        const c = await get();
        const fn = (c as unknown as Record<string | symbol, unknown>)[prop];
        if (typeof fn !== "function") throw new Error(`Commerce Connector has no ${String(prop)}`);
        return (fn as (...a: unknown[]) => unknown).apply(c, args);
      };
    },
  });
}
