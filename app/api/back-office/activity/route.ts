import { db } from "@/lib/db.ts";
import { ensureSeeded } from "@/lib/seed.ts";
import { requireOps } from "@/lib/backoffice/auth.ts";
import { activityOverview } from "@/lib/backoffice/activity.ts";
import { tenantRequest } from "@/lib/tenant.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Activity and performance for every client and for everyone together (figures only; viewing it is logged). */
async function handleGET(req: Request) {
  if (!process.env.DATABASE_URL) return Response.json({ error: "not_configured" }, { status: 503 });
  const sql = db();
  await ensureSeeded(sql);
  const me = await requireOps(sql, req, "clients_view");
  if (me instanceof Response) return me;
  return Response.json(await activityOverview(sql, me), { headers: { "Cache-Control": "no-store" } });
}

export const GET = tenantRequest(handleGET);
