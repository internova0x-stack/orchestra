import { db } from "@/lib/db.ts";
import { ensureSeeded } from "@/lib/seed.ts";
import { logAccess, requireOps } from "@/lib/backoffice/auth.ts";
import { MAX_DOCUMENT_BYTES, uploadDocument } from "@/lib/companyChecks.ts";
import { tenantRequest, withTenant } from "@/lib/tenant.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Upload a document on the client's behalf (Owners and Admins; Part B step 3), while its checks are a draft. */
async function handlePOST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!process.env.DATABASE_URL) return Response.json({ error: "not_configured" }, { status: 503 });
  const { id } = await params;
  const sql = db();
  await ensureSeeded(sql);
  const me = await requireOps(sql, req, "company_checks_decide");
  if (me instanceof Response) return me;
  if (Number(req.headers.get("content-length") ?? 0) > MAX_DOCUMENT_BYTES + 100_000) return Response.json({ ok: false, error: "That file is over 4 MB. Upload a smaller copy (a PDF or a photo)." }, { status: 413 });
  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!form || !(file instanceof File)) return Response.json({ ok: false, error: "Choose a file to upload." }, { status: 400 });
  const bytes = Buffer.from(await file.arrayBuffer());
  const out = await withTenant(id, () => uploadDocument(sql, `${me.name} (Orkestra)`, form.get("docType"), { name: file.name, type: file.type, bytes }));
  if (out.ok) await logAccess(sql, me, "uploaded a company document", { tenant: id, detail: file.name.slice(0, 120) });
  return Response.json(out, { status: out.ok ? 200 : 400 });
}

export const POST = tenantRequest(handlePOST);
