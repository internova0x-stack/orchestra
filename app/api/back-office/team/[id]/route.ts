import { db } from "@/lib/db.ts";
import { ensureSeeded } from "@/lib/seed.ts";
import { requireOps, updateOps } from "@/lib/backoffice/auth.ts";
import { tenantRequest } from "@/lib/tenant.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Change a member's role, switch them off or on, or reset their password (Owners and Admins). */
async function handlePATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!process.env.DATABASE_URL) return Response.json({ error: "not_configured" }, { status: 503 });
  const { id } = await params;
  const sql = db();
  await ensureSeeded(sql);
  const me = await requireOps(sql, req, "team_manage");
  if (me instanceof Response) return me;
  const out = await updateOps(sql, me, id, (await req.json().catch(() => ({}))) as Record<string, unknown>);
  return Response.json(out, { status: out.ok ? 200 : 400 });
}

export const PATCH = tenantRequest(handlePATCH);
