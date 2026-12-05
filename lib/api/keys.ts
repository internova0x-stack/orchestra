import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { Sql } from "../db.ts";
import { tenantId, useTenant, acrossClients } from "../tenant.ts";
import { noteKey, noteRefusedKey } from "./requestLog.ts";

// API keys for systems that call the Orkestra API. Only a hash is stored; the key is shown once.
// Format: ak_<8-char id>_<secret> (keys made before Dec 3 start orc_ and still work). The id finds the row; the hash is compared in constant time.

const hash = (key: string) => createHash("sha256").update(key).digest("hex");

export async function createApiKey(sql: Sql, name: string, createdBy: string): Promise<{ id: string; key: string; prefix: string }> {
  const id = randomBytes(6).toString("base64url").replace(/[-_]/g, "x").slice(0, 8);
  const key = `ak_${id}_${randomBytes(24).toString("base64url")}`;
  const prefix = `ak_${id}_…`;
  // The key belongs to the client of the request that made it (the signed-in person's).
  await sql`insert into api_keys (tenant_id, id, name, prefix, hash, created_by) values (${tenantId()}, ${id}, ${name.trim().slice(0, 80) || "Unnamed"}, ${prefix}, ${hash(key)}, ${createdBy})`;
  return { id, key, prefix };
}

export async function revokeApiKey(sql: Sql, id: string): Promise<boolean> {
  const r = await sql`update api_keys set revoked_at = now() where tenant_id = ${tenantId()} and id = ${id} and revoked_at is null returning id`;
  return r.length > 0;
}

/** The key's id if the Authorization header carries a live key, else null. */
async function checkApiKeyAcross(sql: Sql, header: string | null): Promise<{ id: string; name: string } | null> {
  const key = header?.replace(/^Bearer\s+/i, "").trim() ?? "";
  const m = key.match(/^(?:ak|orc)_([A-Za-z0-9]{8})_[A-Za-z0-9_-]{20,}$/);
  if (!m) return null;
  // Across clients: the key finds its client; a company not yet approved (lib/signup.ts) has no working key.
  const [row] = await sql<{ id: string; name: string; hash: string; tenant_id: string; revoked: boolean; held: string | null }[]>`select id, name, hash, tenant_id,
    revoked_at is not null as revoked,
    (select case when t.sample_data then 'sample' when t.checks in ('pending', 'rejected') then 'checks' end from tenants t where t.id = api_keys.tenant_id) as held
    from api_keys where id = ${m[1]}`;
  if (!row) return null;
  const a = Buffer.from(hash(key), "hex"), b = Buffer.from(row.hash, "hex");
  // Why a key with a known id was refused is recorded for its client's own team (lib/api/requestLog.ts), never told to the caller.
  if (a.length !== b.length || !timingSafeEqual(a, b)) { noteRefusedKey(row.tenant_id, row.id, row.name, "The key's secret part doesn't match: it may have been copied incompletely."); return null; }
  if (row.revoked) { noteRefusedKey(row.tenant_id, row.id, row.name, "This API key was revoked. Create a new one on the API page."); return null; }
  if (row.held === "checks") { noteRefusedKey(row.tenant_id, row.id, row.name, "API keys work once Orkestra has approved the company checks."); return null; }
  if (row.held === "sample") { noteRefusedKey(row.tenant_id, row.id, row.name, "API keys work once the sample data is removed."); return null; }
  useTenant(row.tenant_id, "API key");
  await sql`update api_keys set last_used_at = now() where tenant_id = ${tenantId()} and id = ${row.id}`.catch(() => {});
  noteKey({ id: row.id, name: row.name });
  return { id: row.id, name: row.name };
}

/** Across all clients (lib/tenant.ts acrossClients): checkApiKey is how a request's client is found, or sets the database up. */
export const checkApiKey: typeof checkApiKeyAcross = (...a) => acrossClients(() => checkApiKeyAcross(...a));
