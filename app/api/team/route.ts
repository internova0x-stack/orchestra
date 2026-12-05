import { db } from "@/lib/db.ts";
import { ensureSeeded } from "@/lib/seed.ts";
import { addMember, can, listTeam, requirePermission, ROLE_ABOUT, ROLE_NAME, ROLES } from "@/lib/auth.ts";
import { teams } from "@/lib/routing.ts";
import { tenantRequest } from "@/lib/tenant.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The team's accounts. Never a password or its hash. Operations and IT admins manage them; supervisors see them read-only
 * (who, role, teams, last sign-in), without the account's password state.
 */
async function handleGET(req: Request) {
  if (!process.env.DATABASE_URL) return Response.json({ team: [] }, { status: 503 });
  const sql = db();
  await ensureSeeded(sql);
  const me = await requirePermission(sql, req, "team_view");
  if (me instanceof Response) return me;
  const canManage = can(me.role, "team_manage");
  const team = (await listTeam(sql)).map((m) => (canManage ? m : { id: m.id, name: m.name, email: m.email, role: m.role, active: m.active, last_login_at: m.last_login_at, teams: m.teams }));
  const { twoFactorStatus } = await import("@/lib/twoFactor.ts");
  const requireTwoFactor = (await twoFactorStatus(sql, me)).required;
  return Response.json({ team, canManage, requireTwoFactor, roles: ROLES.map((r) => ({ id: r, name: ROLE_NAME[r], about: ROLE_ABOUT[r] })), me: me.id, teams: await teams(sql) }, { headers: { "Cache-Control": "no-store" } });
}

/** Add an account: the temporary password is in this response only. */
async function handlePOST(req: Request) {
  if (!process.env.DATABASE_URL) return Response.json({ ok: false }, { status: 503 });
  const sql = db();
  const me = await requirePermission(sql, req, "team_manage");
  if (me instanceof Response) return me;
  const out = await addMember(sql, me, (await req.json().catch(() => ({}))) ?? {}, await teams(sql));
  return Response.json(out, { status: out.ok ? 200 : 400 });
}

/** Team-wide settings (operations or IT admins): require two-factor sign-in for everyone (lib/twoFactor.ts). */
async function handlePATCH(req: Request) {
  if (!process.env.DATABASE_URL) return Response.json({ ok: false }, { status: 503 });
  const sql = db();
  const me = await requirePermission(sql, req, "team_manage");
  if (me instanceof Response) return me;
  const body = ((await req.json().catch(() => null)) ?? {}) as { requireTwoFactor?: unknown };
  const { setRequired } = await import("@/lib/twoFactor.ts");
  const out = await setRequired(sql, me, body.requireTwoFactor);
  return Response.json(out, { status: out.ok ? 200 : 400 });
}

export const GET = tenantRequest(handleGET);
export const PATCH = tenantRequest(handlePATCH);
export const POST = tenantRequest(handlePOST);
