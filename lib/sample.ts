import type { Sql } from "./db.ts";
import { acrossClients, tenantId } from "./tenant.ts";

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

