import { db } from "@/lib/db.ts";
import { ensureSeeded } from "@/lib/seed.ts";
import { addOps, listOps, requireOps, OPS_ROLES, OPS_ROLE_NAME, OPS_ROLE_ABOUT } from "@/lib/backoffice/auth.ts";
import { tenantRequest } from "@/lib/tenant.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The Orchestra team's accounts (Owners and Admins). */
async function handleGET(req: Request) {
  if (!process.env.DATABASE_URL) return Response.json({ error: "not_configured" }, { status: 503 });
  const sql = db();
  await ensureSeeded(sql);
  const me = await requireOps(sql, req, "team_manage");
  if (me instanceof Response) return me;
  return Response.json({ me: me.id, team: await listOps(sql), roles: OPS_ROLES.map((r) => ({ id: r, name: OPS_ROLE_NAME[r], about: OPS_ROLE_ABOUT[r] })) }, { headers: { "Cache-Control": "no-store" } });
}

/** Add someone (a temporary password is shown once). */
async function handlePOST(req: Request) {
  if (!process.env.DATABASE_URL) return Response.json({ error: "not_configured" }, { status: 503 });
  const sql = db();
  await ensureSeeded(sql);
  const me = await requireOps(sql, req, "team_manage");
  if (me instanceof Response) return me;
  const out = await addOps(sql, me, (await req.json().catch(() => ({}))) as Record<string, unknown>);
  return Response.json(out, { status: out.ok ? 200 : 400 });
}

export const GET = tenantRequest(handleGET);
export const POST = tenantRequest(handlePOST);
