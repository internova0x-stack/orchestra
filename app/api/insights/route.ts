import { requirePermission } from "@/lib/auth.ts";
import { db } from "@/lib/db.ts";
import { ensureSeeded } from "@/lib/seed.ts";
import { clientInsights, PERIODS, type Period } from "@/lib/backoffice/insights.ts";
import { tenantRequest } from "@/lib/tenant.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The signed-in person's own organisation's insights (?days=7|30|90): figures only, never another client's. */
async function handleGET(req: Request) {
  if (!process.env.DATABASE_URL) return Response.json({ error: "not_configured" }, { status: 503 });
  const sql = db();
  const viewer = await requirePermission(sql, req, "insights_view");
  if (viewer instanceof Response) return viewer;
  await ensureSeeded(sql);
  const asked = Number(new URL(req.url).searchParams.get("days"));
  const days = (PERIODS as readonly number[]).includes(asked) ? (asked as Period) : 30;
  return Response.json(await clientInsights(sql, days), { headers: { "Cache-Control": "no-store" } });
}

export const GET = tenantRequest(handleGET);
