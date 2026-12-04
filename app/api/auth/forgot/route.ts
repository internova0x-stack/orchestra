import { db } from "@/lib/db.ts";
import { ensureSeeded } from "@/lib/seed.ts";
import { requestPasswordReset } from "@/lib/passwordReset.ts";
import { tenantRequest } from "@/lib/tenant.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Forgot your password: email a one-use reset link. The answer never says whether the email has an account. */
async function handlePOST(req: Request) {
  if (!process.env.DATABASE_URL) return Response.json({ ok: false, error: "The database isn't connected." }, { status: 503 });
  const origin = req.headers.get("origin");
  if (origin && origin !== new URL(req.url).origin) return Response.json({ ok: false, error: "forbidden" }, { status: 403 });
  const sql = db();
  await ensureSeeded(sql);
  const body = (await req.json().catch(() => null)) as { email?: unknown } | null;
  await requestPasswordReset(sql, body?.email).catch((err) => console.error("password reset", err));
  return Response.json({ ok: true });
}

export const POST = tenantRequest(handlePOST);
