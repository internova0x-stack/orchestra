import { db } from "@/lib/db.ts";
import { ensureSeeded } from "@/lib/seed.ts";
import { requireOps } from "@/lib/backoffice/auth.ts";
import { approveChecks, clientPage, editClient, pauseClient, resumeClient } from "@/lib/backoffice/clients.ts";
import { activityFor } from "@/lib/backoffice/activity.ts";
import { issuesFor } from "@/lib/backoffice/issues.ts";
import { copyBehind, copyStates, platformVersion } from "@/lib/backoffice/copies.ts";
import { tenantRequest } from "@/lib/tenant.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** One client's page (written to the access log). */
async function handleGET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!process.env.DATABASE_URL) return Response.json({ error: "not_configured" }, { status: 503 });
  const { id } = await params;
  const sql = db();
  await ensureSeeded(sql);
  const me = await requireOps(sql, req, "clients_view");
  if (me instanceof Response) return me;
  const c = await clientPage(sql, me, id);
  if (!c) return Response.json({ error: "not_found" }, { status: 404 });
  const copy = c.hosting === "dedicated" ? (await copyStates(sql)).find((x) => x.client_id === c.id) ?? null : null;
  return Response.json({ client: c, activity: await activityFor(sql, c), issues: await issuesFor(sql, c), copy: copy && { ...copy, report: undefined, platformVersion: (await platformVersion(sql)).sha, behind: copyBehind({ version: copy.version, at: copy.last_report_at }, await platformVersion(sql)) } }, { headers: { "Cache-Control": "no-store" } });
}

/** Edit, pause (with a reason) or resume a client (Owners and Admins). */
async function handlePATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!process.env.DATABASE_URL) return Response.json({ error: "not_configured" }, { status: 503 });
  const { id } = await params;
  const sql = db();
  await ensureSeeded(sql);
  const me = await requireOps(sql, req, "clients_manage");
  if (me instanceof Response) return me;
  const body = (await req.json().catch(() => ({}))) as { action?: string; reason?: unknown; name?: unknown; kind?: unknown; markets?: unknown; country?: unknown; plan?: unknown; hostingFee?: unknown; dataRegion?: unknown };
  const out = body.action === "pause" ? await pauseClient(sql, me, id, body.reason)
    : body.action === "resume" ? await resumeClient(sql, me, id)
    : body.action === "edit" ? await editClient(sql, me, id, body)
    : body.action === "approve_checks" ? await approveChecks(sql, me, id)
    : { ok: false as const, error: "Unknown action." };
  return Response.json(out, { status: out.ok ? 200 : 400 });
}

export const GET = tenantRequest(handleGET);
export const PATCH = tenantRequest(handlePATCH);
