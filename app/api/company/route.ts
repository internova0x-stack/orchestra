import { requirePermission } from "@/lib/auth.ts";
import { db } from "@/lib/db.ts";
import { ensureSeeded } from "@/lib/seed.ts";
import { companyChecks, saveDetails, submitChecks } from "@/lib/companyChecks.ts";
import { tenantRequest } from "@/lib/tenant.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The company's details, documents and what is still needed (Company checks page; operations admins). */
async function handleGET(req: Request) {
  if (!process.env.DATABASE_URL) return Response.json({ error: "not_configured" }, { status: 503 });
  const sql = db();
  const s = await requirePermission(sql, req, "company_checks");
  if (s instanceof Response) return s;
  await ensureSeeded(sql);
  return Response.json(await companyChecks(sql), { headers: { "Cache-Control": "no-store" } });
}

/** Save the details (a draft). */
async function handlePUT(req: Request) {
  if (!process.env.DATABASE_URL) return Response.json({ error: "not_configured" }, { status: 503 });
  const sql = db();
  const s = await requirePermission(sql, req, "company_checks");
  if (s instanceof Response) return s;
  await ensureSeeded(sql);
  const out = await saveDetails(sql, s.name, (await req.json().catch(() => ({}))) as Record<string, unknown>);
  return Response.json(out, { status: out.ok ? 200 : 400 });
}

/** Send for review. */
async function handlePOST(req: Request) {
  if (!process.env.DATABASE_URL) return Response.json({ error: "not_configured" }, { status: 503 });
  const sql = db();
  const s = await requirePermission(sql, req, "company_checks");
  if (s instanceof Response) return s;
  await ensureSeeded(sql);
  const body = (await req.json().catch(() => ({}))) as { action?: string };
  const out = body.action === "submit" ? await submitChecks(sql, s.name) : { ok: false as const, error: "Unknown action." };
  return Response.json(out, { status: out.ok ? 200 : 400 });
}

export const GET = tenantRequest(handleGET);
export const PUT = tenantRequest(handlePUT);
export const POST = tenantRequest(handlePOST);
