import { db } from "@/lib/db.ts";
import { ensureSeeded } from "@/lib/seed.ts";
import { finishSignIn } from "@/lib/auth.ts";
import { sessionCookie } from "@/lib/authCookie.ts";
import { tenantRequest } from "@/lib/tenant.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The second step of signing in (lib/twoFactor.ts): the ticket from the password step and a code from the app. */
async function handlePOST(req: Request) {
  if (!process.env.DATABASE_URL) return Response.json({ ok: false, error: "The database isn't connected." }, { status: 503 });
  const origin = req.headers.get("origin");
  if (origin && origin !== new URL(req.url).origin) return Response.json({ ok: false, error: "forbidden" }, { status: 403 });
  const sql = db();
  await ensureSeeded(sql);
  const body = (await req.json().catch(() => null)) as { ticket?: unknown; code?: unknown } | null;
  const out = await finishSignIn(sql, body?.ticket, body?.code, req.headers.get("user-agent"));
  if (!out.ok) return Response.json(out, { status: 401 });
  return Response.json({ ok: true, recoveryLeft: out.recoveryLeft }, { headers: { "Set-Cookie": sessionCookie(out.token, req) } });
}

export const POST = tenantRequest(handlePOST);
