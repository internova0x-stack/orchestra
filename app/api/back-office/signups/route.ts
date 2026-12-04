import { db } from "@/lib/db.ts";
import { ensureSeeded } from "@/lib/seed.ts";
import { opsCan, requireOps } from "@/lib/backoffice/auth.ts";
import { createSignupAccount, dropSignup, saveSignupSettings, signupSettings, waitingSignups } from "@/lib/signup.ts";
import { tenantRequest } from "@/lib/tenant.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Sign-ups waiting for their email to be confirmed, and the sign-up settings. */
async function handleGET(req: Request) {
  if (!process.env.DATABASE_URL) return Response.json({ error: "not_configured" }, { status: 503 });
  const sql = db();
  await ensureSeeded(sql);
  const me = await requireOps(sql, req, "clients_view");
  if (me instanceof Response) return me;
  return Response.json({ waiting: await waitingSignups(sql), settings: await signupSettings(sql), canManage: opsCan(me.role, "clients_manage") }, { headers: { "Cache-Control": "no-store" } });
}

/** Create a waiting sign-up's account, remove one, or change the settings (Owners and Admins). */
async function handlePOST(req: Request) {
  if (!process.env.DATABASE_URL) return Response.json({ error: "not_configured" }, { status: 503 });
  const sql = db();
  await ensureSeeded(sql);
  const me = await requireOps(sql, req, "clients_manage");
  if (me instanceof Response) return me;
  const body = (await req.json().catch(() => ({}))) as { action?: string; id?: unknown; blockedDomains?: unknown; perAddressPerHour?: unknown; perHour?: unknown };
  const out = body.action === "create" ? await createSignupAccount(sql, me, body.id)
    : body.action === "drop" ? await dropSignup(sql, me, body.id)
    : body.action === "settings" ? await saveSignupSettings(sql, me, body)
    : { ok: false as const, error: "Unknown action." };
  return Response.json(out, { status: out.ok ? 200 : 400 });
}

export const GET = tenantRequest(handleGET);
export const POST = tenantRequest(handlePOST);
