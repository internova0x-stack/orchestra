import { db } from "@/lib/db.ts";
import { ensureSeeded } from "@/lib/seed.ts";
import { requireOps } from "@/lib/backoffice/auth.ts";
import { checkCopy, prepareCopy, setCopyUrl, setupState } from "@/lib/backoffice/copySetup.ts";
import { tenantRequest } from "@/lib/tenant.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Where a dedicated client's copy setup stands (never a secret). */
async function handleGET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!process.env.DATABASE_URL) return Response.json({ error: "not_configured" }, { status: 503 });
  const { id } = await params;
  const sql = db();
  await ensureSeeded(sql);
  const me = await requireOps(sql, req, "clients_view");
  if (me instanceof Response) return me;
  return Response.json({ setup: await setupState(sql, id) }, { headers: { "Cache-Control": "no-store" } });
}

/** prepare (settings shown once) · address · check (Owners and Admins). */
async function handlePOST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!process.env.DATABASE_URL) return Response.json({ error: "not_configured" }, { status: 503 });
  const { id } = await params;
  const sql = db();
  await ensureSeeded(sql);
  const me = await requireOps(sql, req, "clients_manage");
  if (me instanceof Response) return me;
  const body = (await req.json().catch(() => ({}))) as { action?: string; adminName?: unknown; adminEmail?: unknown; url?: unknown };
  const out = body.action === "prepare" ? await prepareCopy(sql, me, id, body, new URL(req.url).origin)
    : body.action === "address" ? await setCopyUrl(sql, me, id, body.url)
    : body.action === "check" ? await checkCopy(sql, me, id)
    : { ok: false as const, error: "Unknown action." };
  return Response.json(out, { status: out.ok ? 200 : 400, headers: { "Cache-Control": "no-store" } });
}

export const GET = tenantRequest(handleGET);
export const POST = tenantRequest(handlePOST);
