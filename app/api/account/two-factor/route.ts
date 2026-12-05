import { db } from "@/lib/db.ts";
import { ensureSeeded } from "@/lib/seed.ts";
import { currentStaff } from "@/lib/auth.ts";
import { confirmTwoFactor, newRecovery, startTwoFactor, turnOffTwoFactor, twoFactorStatus } from "@/lib/twoFactor.ts";
import { tenantRequest } from "@/lib/tenant.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Your own two-factor sign-in (Account page, lib/twoFactor.ts). Anyone signed in, including someone whose company
// requires it and who hasn't set it up yet (every other screen refuses them until they have).

async function handleGET(req: Request) {
  if (!process.env.DATABASE_URL) return Response.json({ ok: false }, { status: 503 });
  const sql = db();
  await ensureSeeded(sql);
  const me = await currentStaff(sql, req);
  if (!me) return Response.json({ ok: false, error: "sign_in" }, { status: 401 });
  return Response.json(await twoFactorStatus(sql, me), { headers: { "Cache-Control": "no-store" } });
}

async function handlePOST(req: Request) {
  if (!process.env.DATABASE_URL) return Response.json({ ok: false }, { status: 503 });
  const origin = req.headers.get("origin");
  if (origin && origin !== new URL(req.url).origin) return Response.json({ ok: false, error: "forbidden" }, { status: 403 });
  const sql = db();
  await ensureSeeded(sql);
  const me = await currentStaff(sql, req);
  if (!me) return Response.json({ ok: false, error: "sign_in" }, { status: 401 });
  const body = ((await req.json().catch(() => null)) ?? {}) as { action?: unknown; code?: unknown };
  const out = body.action === "start" ? await startTwoFactor(sql, me)
    : body.action === "confirm" ? await confirmTwoFactor(sql, me, body.code)
    : body.action === "recovery" ? await newRecovery(sql, me, body.code)
    : body.action === "off" ? await turnOffTwoFactor(sql, me, body.code)
    : { ok: false as const, error: "Unknown action." };
  return Response.json(out, { status: out.ok ? 200 : 400, headers: { "Cache-Control": "no-store" } });
}

export const GET = tenantRequest(handleGET);
export const POST = tenantRequest(handlePOST);
