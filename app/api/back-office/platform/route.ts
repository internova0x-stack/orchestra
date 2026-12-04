import { db } from "@/lib/db.ts";
import { ensureSeeded } from "@/lib/seed.ts";
import { logAccess, requireOps } from "@/lib/backoffice/auth.ts";
import { platformRegion, regionName, savePlatformRegion } from "@/lib/dataRegion.ts";
import { tenantRequest } from "@/lib/tenant.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Record where the shared platform's data is stored (Owners and Admins; lib/dataRegion.ts). */
async function handlePATCH(req: Request) {
  if (!process.env.DATABASE_URL) return Response.json({ error: "not_configured" }, { status: 503 });
  const sql = db();
  await ensureSeeded(sql);
  const me = await requireOps(sql, req, "clients_manage");
  if (me instanceof Response) return me;
  const body = (await req.json().catch(() => ({}))) as { dataRegion?: unknown };
  const was = await platformRegion(sql);
  const out = await savePlatformRegion(sql, body.dataRegion);
  if (out.ok && out.region !== was) await logAccess(sql, me, "recorded the shared platform's data region", { detail: `${regionName(was) ?? "not recorded"} → ${regionName(out.region)}` });
  return Response.json(out, { status: out.ok ? 200 : 400 });
}

export const PATCH = tenantRequest(handlePATCH);
