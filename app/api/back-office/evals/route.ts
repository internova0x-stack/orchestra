import { db } from "@/lib/db.ts";
import { ensureSeeded } from "@/lib/seed.ts";
import { logAccess, opsCan, requireOps } from "@/lib/backoffice/auth.ts";
import { REPEATS, startRun } from "@/lib/evals/runner.ts";
import { caseList, industryList, listRuns } from "@/lib/evals/results.ts";
import { isCopy, notInCopy } from "@/lib/copy.ts";
import { tenantRequest } from "@/lib/tenant.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Evals (docs/EVALS.md): the runs so far and the cases. */
async function handleGET(req: Request) {
  if (!process.env.DATABASE_URL) return Response.json({ error: "not_configured" }, { status: 503 });
  const sql = db();
  await ensureSeeded(sql);
  const me = await requireOps(sql, req, "evals_view");
  if (me instanceof Response) return me;
  return Response.json(
    { runs: await listRuns(sql), cases: caseList(REPEATS), industries: industryList(), repeats: REPEATS, canRun: opsCan(me.role, "evals_run"), aiKey: Boolean(process.env.ANTHROPIC_API_KEY) },
    { headers: { "Cache-Control": "no-store" } },
  );
}

/** Start a run: every case of the chosen industries (all when none is named), five times. It resets the demo clients' sample data before every play. */
async function handlePOST(req: Request) {
  if (isCopy()) return notInCopy(); // a dedicated copy has no Demo bank
  if (!process.env.DATABASE_URL) return Response.json({ error: "not_configured" }, { status: 503 });
  const sql = db();
  await ensureSeeded(sql);
  const me = await requireOps(sql, req, "evals_run");
  if (me instanceof Response) return me;
  if (!process.env.ANTHROPIC_API_KEY) return Response.json({ error: "no_ai", message: "The AI service isn't set up here, so Alexis can't be played." }, { status: 503 });
  const body = await req.json().catch(() => ({}));
  const caseIds = Array.isArray(body.cases) ? body.cases.filter((c: unknown) => typeof c === "string").slice(0, 50) : undefined;
  const industries = Array.isArray(body.industries) ? body.industries.filter((c: unknown) => typeof c === "string").slice(0, 10) : undefined;
  const r = await startRun(sql, me.name, { caseIds, industries });
  if (!r.ok) return Response.json({ error: "busy", message: r.error }, { status: 409 });
  await logAccess(sql, me, "started an eval run", { detail: `run ${r.id}${industries?.length ? `: ${industries.join(", ")}` : ""}${caseIds?.length ? `: ${caseIds.join(", ")}` : ""}` });
  return Response.json({ ok: true, id: r.id });
}

export const GET = tenantRequest(handleGET);
export const POST = tenantRequest(handlePOST);
