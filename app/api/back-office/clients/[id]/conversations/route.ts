import { db } from "@/lib/db.ts";
import { ensureSeeded } from "@/lib/seed.ts";
import { requireOps } from "@/lib/backoffice/auth.ts";
import { listConversationsFor, readConversationFor } from "@/lib/backoffice/access.ts";
import { tenantRequest } from "@/lib/tenant.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Owners and Admins, always with a written reason (logged and shown to the client's admins): { reason } lists the client's
 * conversations without their content; { reason, id } reads one.
 */
async function handlePOST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!process.env.DATABASE_URL) return Response.json({ error: "not_configured" }, { status: 503 });
  const { id } = await params;
  const sql = db();
  await ensureSeeded(sql);
  const me = await requireOps(sql, req, "conversations_open");
  if (me instanceof Response) return me;
  const body = (await req.json().catch(() => ({}))) as { reason?: unknown; conversation?: unknown };
  const out = typeof body.conversation === "string"
    ? await readConversationFor(sql, me, id, body.conversation, body.reason)
    : await listConversationsFor(sql, me, id, body.reason);
  return Response.json(out, { status: out.ok ? 200 : 400, headers: { "Cache-Control": "no-store" } });
}

export const POST = tenantRequest(handlePOST);
