import { db } from "@/lib/db.ts";
import { ensureSeeded } from "@/lib/seed.ts";
import { requireOps } from "@/lib/backoffice/auth.ts";
import { insights, PERIODS, type Period } from "@/lib/backoffice/insights.ts";
import { USE_CASES } from "@/lib/companyDocuments.ts";
import { tenantRequest } from "@/lib/tenant.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Insights across every client (docs/INSIGHTS.md): ?days=7|30|90 and ?useCase=…; figures only, viewing it is logged. */
async function handleGET(req: Request) {
  if (!process.env.DATABASE_URL) return Response.json({ error: "not_configured" }, { status: 503 });
  const sql = db();
  await ensureSeeded(sql);
  const me = await requireOps(sql, req, "insights_view");
  if (me instanceof Response) return me;
  const q = new URL(req.url).searchParams;
  const asked = Number(q.get("days"));
  const days = (PERIODS as readonly number[]).includes(asked) ? (asked as Period) : 30;
  const uc = q.get("useCase");
  const useCase = uc && USE_CASES.some((u) => u.id === uc) ? uc : null;
  return Response.json(await insights(sql, me, days, useCase), { headers: { "Cache-Control": "no-store" } });
}

export const GET = tenantRequest(handleGET);
