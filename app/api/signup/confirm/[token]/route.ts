import { db } from "@/lib/db.ts";
import { ensureSeeded } from "@/lib/seed.ts";
import { confirmSignup, signupNeedsChecks } from "@/lib/signup.ts";
import { isCopy, notInCopy } from "@/lib/copy.ts";
import { tenantRequest } from "@/lib/tenant.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Confirm the email from the link (a button on the page, so a mail scanner opening the link creates nothing). */
async function handlePOST(req: Request, { params }: { params: Promise<{ token: string }> }) {
  if (isCopy()) return notInCopy();
  if (!process.env.DATABASE_URL) return Response.json({ error: "not_configured" }, { status: 503 });
  const origin = req.headers.get("origin");
  if (origin && origin !== new URL(req.url).origin) return Response.json({ ok: false, error: "forbidden" }, { status: 403 });
  const { token } = await params;
  const sql = db();
  await ensureSeeded(sql);
  const out = await confirmSignup(sql, token);
  return Response.json(out.ok ? { ok: true, email: out.email, checks: out.checks } : out, { status: out.ok ? 200 : 400 });
}

/** Whether this sign-up has a third step (its company checks), for the page's steps; nothing else about it. */
async function handleGET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  if (isCopy()) return notInCopy();
  if (!process.env.DATABASE_URL) return Response.json({ error: "not_configured" }, { status: 503 });
  const { token } = await params;
  const sql = db();
  await ensureSeeded(sql);
  const checks = await signupNeedsChecks(sql, token);
  return Response.json({ checks: checks ?? false }, { headers: { "Cache-Control": "no-store" } });
}

export const POST = tenantRequest(handlePOST);
export const GET = tenantRequest(handleGET);
