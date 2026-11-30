import { db } from "@/lib/db.ts";
import { ensureSeeded } from "@/lib/seed.ts";
import { requireOps } from "@/lib/backoffice/auth.ts";
import { checklist, createInvite, goLive, markRulesReviewed } from "@/lib/backoffice/onboarding.ts";
import { tenantRequest } from "@/lib/tenant.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** A client's onboarding checklist. */
async function handleGET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!process.env.DATABASE_URL) return Response.json({ error: "not_configured" }, { status: 503 });
  const { id } = await params;
  const sql = db();
  await ensureSeeded(sql);
  const me = await requireOps(sql, req, "clients_view");
  if (me instanceof Response) return me;
  return Response.json(await checklist(sql, id), { headers: { "Cache-Control": "no-store" } });
}

/** Send the first-admin invite (the link comes back once), tick rules reviewed, or go live (Owners and Admins). */
async function handlePOST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!process.env.DATABASE_URL) return Response.json({ error: "not_configured" }, { status: 503 });
  const { id } = await params;
  const sql = db();
  await ensureSeeded(sql);
  const me = await requireOps(sql, req, "clients_manage");
  if (me instanceof Response) return me;
  const body = (await req.json().catch(() => ({}))) as { action?: string; name?: unknown; email?: unknown; done?: unknown };
  const out = body.action === "invite" ? await createInvite(sql, me, id, body)
    : body.action === "rules_reviewed" ? await markRulesReviewed(sql, me, id, body.done !== false)
    : body.action === "go_live" ? await goLive(sql, me, id)
    : { ok: false as const, error: "Unknown action." };
  return Response.json(out, { status: out.ok ? 200 : 400, headers: { "Cache-Control": "no-store" } });
}

export const GET = tenantRequest(handleGET);
export const POST = tenantRequest(handlePOST);
