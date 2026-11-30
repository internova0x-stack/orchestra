import { db } from "@/lib/db.ts";
import { ensureSeeded } from "@/lib/seed.ts";
import { accessLog, requireOps } from "@/lib/backoffice/auth.ts";
import { tenantRequest } from "@/lib/tenant.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The access log: who on the Orchestra team did what, when (Owners and Admins). */
async function handleGET(req: Request) {
  if (!process.env.DATABASE_URL) return Response.json({ error: "not_configured" }, { status: 503 });
  const sql = db();
  await ensureSeeded(sql);
  const me = await requireOps(sql, req, "access_log_view");
  if (me instanceof Response) return me;
  return Response.json({ log: await accessLog(sql) }, { headers: { "Cache-Control": "no-store" } });
}

export const GET = tenantRequest(handleGET);
