import { requirePermission } from "@/lib/auth.ts";
import { db } from "@/lib/db.ts";
import { ensureSeeded } from "@/lib/seed.ts";
import { apiActivity } from "@/lib/api/requestLog.ts";
import { tenantRequest } from "@/lib/tenant.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The signed-in client's recent calls to the Orkestra API (API page → Recent API calls). ?errors=1 for refused ones only. */
async function handleGET(req: Request) {
  if (!process.env.DATABASE_URL) return Response.json({ last24: { calls: 0, refused: 0 }, rows: [] }, { status: 503 });
  const sql = db();
  const viewer = await requirePermission(sql, req, "api_view");
  if (viewer instanceof Response) return viewer;
  await ensureSeeded(sql);
  const errors = new URL(req.url).searchParams.get("errors") === "1";
  return Response.json(await apiActivity(sql, errors), { headers: { "Cache-Control": "no-store" } });
}

export const GET = tenantRequest(handleGET);
