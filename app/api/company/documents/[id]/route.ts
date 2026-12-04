import { requirePermission } from "@/lib/auth.ts";
import { db } from "@/lib/db.ts";
import { ensureSeeded } from "@/lib/seed.ts";
import { removeDocument, viewOwnDocument } from "@/lib/companyChecks.ts";
import { tenantRequest } from "@/lib/tenant.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Open one of the company's documents (logged). */
async function handleGET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!process.env.DATABASE_URL) return Response.json({ error: "not_configured" }, { status: 503 });
  const { id } = await params;
  const sql = db();
  const s = await requirePermission(sql, req, "company_checks");
  if (s instanceof Response) return s;
  await ensureSeeded(sql);
  const d = await viewOwnDocument(sql, s.name, id);
  if (!d) return Response.json({ error: "not_found" }, { status: 404 });
  return new Response(new Uint8Array(d.bytes), { headers: {
    "Content-Type": d.contentType, "Content-Disposition": `inline; filename="${d.filename.replace(/"/g, "")}"`,
    "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "sandbox",
  } });
}

/** Remove a document while the checks are a draft. */
async function handleDELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!process.env.DATABASE_URL) return Response.json({ error: "not_configured" }, { status: 503 });
  const { id } = await params;
  const sql = db();
  const s = await requirePermission(sql, req, "company_checks");
  if (s instanceof Response) return s;
  await ensureSeeded(sql);
  const out = await removeDocument(sql, s.name, id);
  return Response.json(out, { status: out.ok ? 200 : 400 });
}

export const GET = tenantRequest(handleGET);
export const DELETE = tenantRequest(handleDELETE);
