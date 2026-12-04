import { db } from "@/lib/db.ts";
import { ensureSeeded } from "@/lib/seed.ts";
import { logAccess, requireOps } from "@/lib/backoffice/auth.ts";
import { openDocument } from "@/lib/companyChecks.ts";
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

export const GET = tenantRequest(handleGET);
