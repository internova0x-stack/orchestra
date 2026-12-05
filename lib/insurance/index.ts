import type { Sql } from "../db.ts";
import type { InsuranceConnector } from "./contract.ts";
import { simulatedInsurer } from "./simulated.ts";
import { httpInsurer } from "./http.ts";
import { BankApiError } from "../bank/http.ts";
import { clientConnector } from "../bank/clientBank.ts";
import { simulatedRecords } from "../sample.ts";

export type { InsuranceConnector } from "./contract.ts";

// Which insurer Orkestra talks to for the current client: the client's own Insurance Connector from the API page (kept in
// bank_connectors, the one connector row a client has, whatever its pack); for a sample client (tenants.sample), the
// simulated insurer in this app's database; any other client is refused ("not connected"), never shown invented records.

function notConnected(): InsuranceConnector {
  return new Proxy({} as InsuranceConnector, {
    get(_t, prop) {
      if (prop === "then") return undefined;
      return async () => { throw new BankApiError(503, "No Insurance Connector is set up for this company yet (Developers → Connectors)."); };
    },
  });
}

async function resolveInsurer(sql: Sql, fetcher: typeof fetch = fetch): Promise<InsuranceConnector> {
  const own = await clientConnector(sql);
  if (own) return httpInsurer(own.url, own.key, fetcher);
  if (await simulatedRecords(sql)) return simulatedInsurer(sql);
  return notConnected();
}

/** The current client's insurer: every call first works out which one, then passes the call on. */
export function insurer(sql: Sql): InsuranceConnector {
  let resolved: Promise<InsuranceConnector> | null = null;
  const get = () => (resolved ??= resolveInsurer(sql));
  return new Proxy({} as InsuranceConnector, {
    get(_t, prop) {
      if (prop === "then") return undefined;
      return async (...args: unknown[]) => {
        const c = await get();
        const fn = (c as unknown as Record<string | symbol, unknown>)[prop];
        if (typeof fn !== "function") throw new Error(`Insurance Connector has no ${String(prop)}`);
        return (fn as (...a: unknown[]) => unknown).apply(c, args);
      };
    },
  });
}
