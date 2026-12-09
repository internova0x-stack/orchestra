import type { Sql } from "./db.ts";
import { acrossClients, tenantId, useTenant } from "./tenant.ts";

// Sample businesses (tenants.sample, Dec 4): clients whose records are the simulated ones in this app's database, for
// demos of a use case. A real client is never a sample, so it is never shown invented records.

const g = globalThis as unknown as { __orchestraSample?: Map<string, { at: number; sample: boolean; sampleData: boolean }> };
const sampleCache = (g.__orchestraSample ??= new Map());
export function forgetSampleCache() { sampleCache.clear(); }

/** Whether a client is a sample business (its records are the simulated ones). Cached 30 seconds. */
export async function isSample(sql: Sql, tenant = tenantId()): Promise<boolean> {
  return (await flags(sql, tenant)).sample;
}

/**
 * Whether a client's records are the simulated ones: a sample business, or a signed-up company exploring with sample
 * data (tenants.sample_data, Dec 5, lib/sampleData.ts) until it connects its own system. Cached 30 seconds.
 */
export async function simulatedRecords(sql: Sql, tenant = tenantId()): Promise<boolean> {
  const f = await flags(sql, tenant);
  return f.sample || f.sampleData;
}

/** Whether a client is a signed-up company exploring with sample data (not a sample business). Cached 30 seconds. */
export async function exploringWithSampleData(sql: Sql, tenant = tenantId()): Promise<boolean> {
  const f = await flags(sql, tenant);
  return f.sampleData && !f.sample;
}

async function flags(sql: Sql, tenant: string): Promise<{ sample: boolean; sampleData: boolean }> {
  const hit = sampleCache.get(tenant);
  if (hit && Date.now() - hit.at < 30_000) return hit;
  const [r] = await acrossClients(async () => sql<{ sample: boolean; sample_data: boolean }[]>`select sample, sample_data from tenants where id = ${tenant}`);
  const f = { at: Date.now(), sample: Boolean(r?.sample), sampleData: Boolean(r?.sample_data) };
  sampleCache.set(tenant, f);
  return f;
}


/**
 * The customer test app playing a sample business's customer (the Demo telco, Part C step 4): the request runs as that
 * client. Only a sample client can be named this way, or a signed-up company exploring with sample data
 * (lib/sampleData.ts) by its own signed-in team; anything else leaves the request as it was.
 */
export async function useSampleClient(sql: Sql, id: unknown, req?: Request): Promise<boolean> {
  if (typeof id !== "string" || !/^[a-z0-9][a-z0-9-]{1,39}$/.test(id) || id === tenantId()) return false;
  const f = await flags(sql, id);
  if (f.sample) {
    useTenant(id, "customer test app (sample client)");
    return true;
  }
  if (!f.sampleData || !req) return false;
  // Its own sample customers: only for someone signed in to that company's console (never named by the request alone).
  const { currentStaff } = await import("./auth.ts");
  const me = await currentStaff(sql, req);
  if (me?.tenant !== id) return false;
  useTenant(id, "customer test app (own sample data)");
  return true;
}
