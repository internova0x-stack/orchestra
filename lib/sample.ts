import type { Sql } from "./db.ts";
import { acrossClients, tenantId, useTenant } from "./tenant.ts";

// Sample businesses (tenants.sample, Dec 4): clients whose records are the simulated ones in this app's database, for
// demos of a use case. A real client is never a sample, so it is never shown invented records.

const g = globalThis as unknown as { __orchestraSample?: Map<string, { at: number; sample: boolean }> };
const sampleCache = (g.__orchestraSample ??= new Map());
export function forgetSampleCache() { sampleCache.clear(); }

/** Whether a client is a sample business (its records are the simulated ones). Cached 30 seconds. */
export async function isSample(sql: Sql, tenant = tenantId()): Promise<boolean> {
  const hit = sampleCache.get(tenant);
  if (hit && Date.now() - hit.at < 30_000) return hit.sample;
  const [r] = await acrossClients(async () => sql<{ sample: boolean }[]>`select sample from tenants where id = ${tenant}`);
  sampleCache.set(tenant, { at: Date.now(), sample: Boolean(r?.sample) });
  return Boolean(r?.sample);
}


/**
 * The customer test app playing a sample business's customer (the Demo telco, Part C step 4): the request runs as that
 * client. Only a sample client can be named this way; anything else leaves the request as it was.
 */
export async function useSampleClient(sql: Sql, id: unknown): Promise<boolean> {
  if (typeof id !== "string" || !/^[a-z0-9][a-z0-9-]{1,39}$/.test(id) || id === tenantId()) return false;
  if (!(await isSample(sql, id))) return false;
  useTenant(id, "customer test app (sample client)");
  return true;
}
