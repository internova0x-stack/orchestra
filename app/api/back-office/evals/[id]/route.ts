import { db } from "@/lib/db.ts";
import { ensureSeeded } from "@/lib/seed.ts";
import { logAccess, requireOps } from "@/lib/backoffice/auth.ts";
import { playNext, stopRun } from "@/lib/evals/runner.ts";
import { runDetail } from "@/lib/evals/results.ts";
import { isCopy, notInCopy } from "@/lib/copy.ts";
import { tenantRequest } from "@/lib/tenant.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// One play: a reset, a conversation of a few turns with Alexis, and the judge. Usually under a minute.
export const maxDuration = 300;

const idOf = (ctx: { params: Promise<{ id: string }> }) => ctx.params.then((p) => (/^\d{1,9}$/.test(p.id) ? Number(p.id) : null));

/** A run with every play (conversation, activity, checks, the judge's verdicts and reasoning). */
async function handleGET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!process.env.DATABASE_URL) return Response.json({ error: "not_configured" }, { status: 503 });
  const sql = db();
  await ensureSeeded(sql);
  const me = await requireOps(sql, req, "evals_view");
  if (me instanceof Response) return me;
  const id = await idOf(ctx);
  const detail = id === null ? null : await runDetail(sql, id);
  if (!detail) return Response.json({ error: "not_found" }, { status: 404 });
  return Response.json(detail, { headers: { "Cache-Control": "no-store" } });
}

/** { action: "next" } plays the next play of the run (the page calls it again and again while open); "stop" stops it. */
async function handlePOST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (isCopy()) return notInCopy();
  if (!process.env.DATABASE_URL) return Response.json({ error: "not_configured" }, { status: 503 });
  const sql = db();
  await ensureSeeded(sql);
  const me = await requireOps(sql, req, "evals_run");
  if (me instanceof Response) return me;
  const id = await idOf(ctx);
  if (id === null) return Response.json({ error: "not_found" }, { status: 404 });
  const body = await req.json().catch(() => ({}));
  if (body.action === "stop") {
    const summary = await stopRun(sql, id);
    await logAccess(sql, me, "stopped an eval run", { detail: `run ${id}` });
    return Response.json({ ok: true, status: "stopped", summary });
  }
  if (body.action !== "next") return Response.json({ error: "bad_request" }, { status: 400 });
  const r = await playNext(sql, id);
  return Response.json({ ok: true, ...r });
}

export const GET = tenantRequest(handleGET);
export const POST = tenantRequest(handlePOST);
