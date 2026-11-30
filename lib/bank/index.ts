import type { Sql } from "../db.ts";
import type { BankConnector } from "./contract.ts";
import { simulatedBank } from "./simulated.ts";
import { lazyBank } from "./clientBank.ts";

export type { BankConnector } from "./contract.ts";

/**
 * The bank Orchestra talks to for the current client (lib/clientBank.ts): the client's own Bank Connector from the API
 * page; for the demo client only, otherwise BANK_API_URL + BANK_API_KEY, otherwise the simulated bank in this app's
 * database. A client with no connector is refused, never shown the simulated bank.
 */
export function bank(sql: Sql): BankConnector {
  return lazyBank(sql, () => simulatedBank(sql));
}
