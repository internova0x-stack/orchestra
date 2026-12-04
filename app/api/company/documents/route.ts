import { requirePermission } from "@/lib/auth.ts";
import { db } from "@/lib/db.ts";
import { ensureSeeded } from "@/lib/seed.ts";
import { MAX_DOCUMENT_BYTES, uploadDocument } from "@/lib/companyChecks.ts";
import { tenantRequest } from "@/lib/tenant.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Upload one document (multipart: docType, file). */
async function handlePOST(req: Request) {
  if (!process.env.DATABASE_URL) return Response.json({ error: "not_configured" }, { status: 503 });
  const sql = db();
  const s = await requirePermission(sql, req, "company_checks");
  if (s instanceof Response) return s;
  await ensureSeeded(sql);
  if (Number(req.headers.get("content-length") ?? 0) > MAX_DOCUMENT_BYTES + 100_000) return Response.json({ ok: false, error: "That file is over 4 MB. Upload a smaller copy (a PDF or a photo)." }, { status: 413 });
  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!form || !(file instanceof File)) return Response.json({ ok: false, error: "Choose a file to upload." }, { status: 400 });
  const out = await uploadDocument(sql, s.name, form.get("docType"), { name: file.name, type: file.type, bytes: Buffer.from(await file.arrayBuffer()) });
  return Response.json(out, { status: out.ok ? 200 : 400 });
}

export const POST = tenantRequest(handlePOST);
