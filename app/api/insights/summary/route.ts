import { requirePermission } from "@/lib/auth.ts";
import { db } from "@/lib/db.ts";
import { ensureSeeded } from "@/lib/seed.ts";
import { clientInsights } from "@/lib/backoffice/insights.ts";
import { clientUsage, fresh, latestClientSummary, saveClientSummary, writeSummary } from "@/lib/backoffice/summary.ts";
import { tenantRequest } from "@/lib/tenant.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The organisation's latest written summary (Insights step 4), or null. */
async function handleGET(req: Request) {
  if (!process.env.DATABASE_URL) return Response.json({ error: "not_configured" }, { status: 503 });
  const sql = db();
  const viewer = await requirePermission(sql, req, "insights_view");
  if (viewer instanceof Response) return viewer;
  await ensureSeeded(sql);
  return Response.json({ summary: await latestClientSummary(sql) }, { headers: { "Cache-Control": "no-store" } });
}

/** Writes this week's summary from the last 7 days' figures (never conversations); one written in the last few minutes is handed back. */
async function handlePOST(req: Request) {
  if (!process.env.DATABASE_URL) return Response.json({ error: "not_configured" }, { status: 503 });
  const sql = db();
  const viewer = await requirePermission(sql, req, "insights_view");
  if (viewer instanceof Response) return viewer;
  await ensureSeeded(sql);
  const last = await latestClientSummary(sql);
  if (fresh(last)) return Response.json({ summary: last, again: true });
  const v = await clientInsights(sql, 7);
  try {
    const got = await writeSummary({ audience: "client", totals: { now: v.now, before: v.before }, own: { score: v.score, level: v.level, reasons: v.reasons }, topics: v.topics, patterns: v.patterns, causes: v.causes, warnings: v.warnings }, clientUsage(sql));
    if ("error" in got) return Response.json({ error: "unreadable", message: "The summary couldn't be written this time. Try again in a moment." }, { status: 502 });
    return Response.json({ summary: await saveClientSummary(sql, got, viewer.name) });
  } catch (err) {
    console.error("insights summary failed", err);
    return Response.json({ error: "unavailable", message: "The summary couldn't be written just now. The figures below are up to date." }, { status: 503 });
  }
}

export const GET = tenantRequest(handleGET);
export const POST = tenantRequest(handlePOST);
