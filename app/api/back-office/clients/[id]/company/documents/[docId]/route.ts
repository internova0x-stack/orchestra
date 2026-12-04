import { db } from "@/lib/db.ts";
import { ensureSeeded } from "@/lib/seed.ts";
import { logAccess, requireOps } from "@/lib/backoffice/auth.ts";
import { openDocument, removeDocument } from "@/lib/companyChecks.ts";
import { tenantRequest, withTenant } from "@/lib/tenant.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Open one of a client's documents (Owners and Admins). Each one opened is in the access log, which the client's
 * operations admins see on their Team page. */
async function handleGET(req: Request, { params }: { params: Promise<{ id: string; docId: string }> }) {
  if (!process.env.DATABASE_URL) return Response.json({ error: "not_configured" }, { status: 503 });
  const { id, docId } = await params;
  const sql = db();
  await ensureSeeded(sql);
  const me = await requireOps(sql, req, "company_checks_view");
  if (me instanceof Response) return me;
  const d = await withTenant(id, () => openDocument(sql, id, docId));
  if (!d) return Response.json({ error: "not_found" }, { status: 404 });
  await logAccess(sql, me, "opened a company document", { tenant: id, detail: d.filename });
  return new Response(new Uint8Array(d.bytes), { headers: {
    "Content-Type": d.contentType, "Content-Disposition": `inline; filename="${d.filename.replace(/"/g, "")}"`,
    "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "sandbox",
  } });
}

/** Remove a document uploaded on the client's behalf, or by it (while a draft; Owners and Admins). */
async function handleDELETE(req: Request, { params }: { params: Promise<{ id: string; docId: string }> }) {
  if (!process.env.DATABASE_URL) return Response.json({ error: "not_configured" }, { status: 503 });
  const { id, docId } = await params;
  const sql = db();
  await ensureSeeded(sql);
  const me = await requireOps(sql, req, "company_checks_decide");
  if (me instanceof Response) return me;
  const out = await withTenant(id, () => removeDocument(sql, `${me.name} (Orkestra)`, docId));
  if (out.ok) await logAccess(sql, me, "removed a company document", { tenant: id, detail: docId });
  return Response.json(out, { status: out.ok ? 200 : 400 });
}

export const GET = tenantRequest(handleGET);
export const DELETE = tenantRequest(handleDELETE);
