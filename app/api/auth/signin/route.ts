import { db } from "@/lib/db.ts";
import { ensureSeeded } from "@/lib/seed.ts";
import { needsSetup, signIn } from "@/lib/auth.ts";
import { sessionCookie } from "@/lib/authCookie.ts";
import { tenantRequest } from "@/lib/tenant.ts";
import { isCopy } from "@/lib/copy.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Whether the console still needs its first account (the sign-in page then offers to create it). */
async function handleGET() {
  if (!process.env.DATABASE_URL) return Response.json({ needsSetup: false, error: "not_configured" }, { status: 503 });
  const sql = db();
  await ensureSeeded(sql);
  return Response.json({ needsSetup: await needsSetup(sql), signup: !isCopy() }, { headers: { "Cache-Control": "no-store" } });
}

async function handlePOST(req: Request) {
  if (!process.env.DATABASE_URL) return Response.json({ ok: false, error: "The database isn't connected." }, { status: 503 });
  const origin = req.headers.get("origin");
  if (origin && origin !== new URL(req.url).origin) return Response.json({ ok: false, error: "forbidden" }, { status: 403 });
  const sql = db();
  await ensureSeeded(sql);
  const body = (await req.json().catch(() => null)) as { email?: unknown; password?: unknown } | null;
  const out = await signIn(sql, body?.email, body?.password, req.headers.get("user-agent"));
  if (!out.ok) return Response.json(out, { status: 401 });
  // Two-factor on (lib/twoFactor.ts): no session yet; the code comes next, with this one-use ticket.
  if (out.twoFactor) return Response.json({ ok: true, twoFactor: true, ticket: out.ticket }, { headers: { "Cache-Control": "no-store" } });
  return Response.json({ ok: true }, { headers: { "Set-Cookie": sessionCookie(out.token, req) } });
}

export const GET = tenantRequest(handleGET);
export const POST = tenantRequest(handlePOST);
