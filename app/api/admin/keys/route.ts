import { requirePermission } from "@/lib/auth.ts";
import { db } from "@/lib/db.ts";
import { ensureSeeded } from "@/lib/seed.ts";
import { createApiKey } from "@/lib/api/keys.ts";
import { logAdmin, requireApiAdmin } from "@/lib/api/admin.ts";
import { tenantId, tenantRequest } from "@/lib/tenant.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The API keys (never the keys themselves: only their prefix). */
async function handleGET(req: Request) {
  if (!process.env.DATABASE_URL) return Response.json({ keys: [] }, { status: 503 });
  const sql = db();
  const viewer = await requirePermission(sql, req, "api_view");
  if (viewer instanceof Response) return viewer;
  await ensureSeeded(sql);
  const keys = await sql`select id, name, prefix, created_by, created_at, last_used_at, revoked_at from api_keys where tenant_id = ${tenantId()} order by created_at desc`;
  return Response.json({ keys }, { headers: { "Cache-Control": "no-store" } });
}

/** Create a key. The full key is in this response only; it isn't stored. */
async function handlePOST(req: Request) {
  if (!process.env.DATABASE_URL) return Response.json({ ok: false }, { status: 503 });
  const sql = db();
  const body = (await req.json().catch(() => ({}))) as { name?: string; staffId?: string };
  const s = await requireApiAdmin(sql, req);
  if (s instanceof Response) return s;
  const k = await createApiKey(sql, body.name ?? "", s.name);
  await logAdmin(sql, s.name, `API key created · ${body.name?.trim() || "Unnamed"} · ${k.prefix}`);
  return Response.json({ ok: true, ...k });
}

export const GET = tenantRequest(handleGET);
export const POST = tenantRequest(handlePOST);
