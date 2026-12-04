import { db } from "@/lib/db.ts";
import { ensureSeeded } from "@/lib/seed.ts";
import { logAccess, requireOps } from "@/lib/backoffice/auth.ts";
import { companyChecks, markSeen, saveDetails, unmarkSeen } from "@/lib/companyChecks.ts";
import { decideChecks } from "@/lib/backoffice/companyReview.ts";
import { tenantRequest, withTenant } from "@/lib/tenant.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** A client's company details and the list of its documents (Owners and Admins; logged). */
async function handleGET(req: Request, { params }: Params) {
  if (!process.env.DATABASE_URL) return Response.json({ error: "not_configured" }, { status: 503 });
  const { id } = await params;
  const sql = db();
  await ensureSeeded(sql);
  const me = await requireOps(sql, req, "company_checks_view");
  if (me instanceof Response) return me;
  const c = await withTenant(id, () => companyChecks(sql, id));
  await logAccess(sql, me, "opened a client's company checks", { tenant: id });
  return Response.json(c, { headers: { "Cache-Control": "no-store" } });
}

/** Fill the details in on the client's behalf (Owners and Admins; Part B step 3), while they are a draft. */
async function handlePUT(req: Request, { params }: Params) {
  if (!process.env.DATABASE_URL) return Response.json({ error: "not_configured" }, { status: 503 });
  const { id } = await params;
  const sql = db();
  await ensureSeeded(sql);
  const me = await requireOps(sql, req, "company_checks_decide");
  if (me instanceof Response) return me;
  const input = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const out = await withTenant(id, () => saveDetails(sql, `${me.name} (Orkestra)`, input));
  if (out.ok) await logAccess(sql, me, "filled in a company's details", { tenant: id });
  return Response.json(out, { status: out.ok ? 200 : 400 });
}

/** Decide (approve, more, reject), or mark a document as seen elsewhere (or undo it). */
async function handlePOST(req: Request, { params }: Params) {
  if (!process.env.DATABASE_URL) return Response.json({ error: "not_configured" }, { status: 503 });
  const { id } = await params;
  const sql = db();
  await ensureSeeded(sql);
  const me = await requireOps(sql, req, "company_checks_decide");
  if (me instanceof Response) return me;
  const body = (await req.json().catch(() => ({}))) as { action?: string; decision?: unknown; note?: unknown; docType?: unknown };
  let out: { ok: boolean; error?: string };
  if (body.action === "decide") out = await decideChecks(sql, me, id, body.decision, body.note);
  else if (body.action === "seen") {
    out = await withTenant(id, () => markSeen(sql, me.name, body.docType, body.note));
    if (out.ok) await logAccess(sql, me, "marked a company document as seen elsewhere", { tenant: id, detail: `${String(body.docType)} · ${String(body.note ?? "").slice(0, 200)}` });
  } else if (body.action === "unseen") {
    out = await withTenant(id, () => unmarkSeen(sql, body.docType));
    if (out.ok) await logAccess(sql, me, "undid a document seen elsewhere", { tenant: id, detail: String(body.docType) });
  } else out = { ok: false, error: "Unknown action." };
  return Response.json(out, { status: out.ok ? 200 : 400 });
}

export const GET = tenantRequest(handleGET);
export const PUT = tenantRequest(handlePUT);
export const POST = tenantRequest(handlePOST);
