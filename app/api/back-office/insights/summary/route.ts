import { db } from "@/lib/db.ts";
import { ensureSeeded } from "@/lib/seed.ts";
import { logAccess, requireOps } from "@/lib/backoffice/auth.ts";
import { insights } from "@/lib/backoffice/insights.ts";
import { fresh, latestTeamSummary, saveTeamSummary, teamUsage, writeSummary } from "@/lib/backoffice/summary.ts";
import { USE_CASES } from "@/lib/companyDocuments.ts";
import { tenantRequest } from "@/lib/tenant.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const scopeOf = (req: Request) => {
  const uc = new URL(req.url).searchParams.get("useCase");
  return uc && USE_CASES.some((u) => u.id === uc) ? uc : null;
};

/** The latest written summary across clients (Insights step 4) for ?useCase=… or all, or null. */
async function handleGET(req: Request) {
  if (!process.env.DATABASE_URL) return Response.json({ error: "not_configured" }, { status: 503 });
  const sql = db();
  await ensureSeeded(sql);
  const me = await requireOps(sql, req, "insights_view");
  if (me instanceof Response) return me;
  return Response.json({ summary: await latestTeamSummary(sql, scopeOf(req) ?? "all") }, { headers: { "Cache-Control": "no-store" } });
}

/** Writes this week's summary from every client's last 7 days of figures; logged in the access log. */
async function handlePOST(req: Request) {
  if (!process.env.DATABASE_URL) return Response.json({ error: "not_configured" }, { status: 503 });
  const sql = db();
  await ensureSeeded(sql);
  const me = await requireOps(sql, req, "insights_view");
  if (me instanceof Response) return me;
  const useCase = scopeOf(req);
  const last = await latestTeamSummary(sql, useCase ?? "all");
  if (fresh(last)) return Response.json({ summary: last, again: true });
  const v = await insights(sql, me, 7, useCase);
  try {
    const got = await writeSummary({ audience: "team", totals: v.totals, health: v.health, topics: v.topics, patterns: v.patterns, causes: v.causes, warnings: v.warnings }, teamUsage(sql));
    if ("error" in got) return Response.json({ error: "unreadable", message: "The summary couldn't be written this time. Try again in a moment." }, { status: 502 });
    await logAccess(sql, me, "wrote the insights summary", { detail: useCase ? `use case ${useCase}` : "all clients" });
    return Response.json({ summary: await saveTeamSummary(sql, useCase ?? "all", got, me.name) });
  } catch (err) {
    console.error("insights summary failed", err);
    return Response.json({ error: "unavailable", message: "The summary couldn't be written just now. The figures below are up to date." }, { status: 503 });
  }
}

export const GET = tenantRequest(handleGET);
export const POST = tenantRequest(handlePOST);
