import { db } from "@/lib/db.ts";
import { ensureSeeded } from "@/lib/seed.ts";
import { acceptInvite, inviteFor } from "@/lib/backoffice/onboarding.ts";
import { sessionCookie } from "@/lib/authCookie.ts";
import { tenantRequest } from "@/lib/tenant.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Who a first-admin invite is for (the link itself is the key; outside the site password). */
async function handleGET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  if (!process.env.DATABASE_URL) return Response.json({ error: "not_configured" }, { status: 503 });
  const { token } = await params;
  const sql = db();
  await ensureSeeded(sql);
  const i = await inviteFor(sql, token);
  return i ? Response.json({ client: i.client, name: i.name, email: i.email }, { headers: { "Cache-Control": "no-store" } })
    : Response.json({ error: "not_found" }, { status: 404 });
}

/** Accept it: choose a password, become the institution's first operations admin, signed in to its console. */
async function handlePOST(req: Request, { params }: { params: Promise<{ token: string }> }) {
  if (!process.env.DATABASE_URL) return Response.json({ error: "not_configured" }, { status: 503 });
  const origin = req.headers.get("origin");
  if (origin && origin !== new URL(req.url).origin) return Response.json({ ok: false, error: "forbidden" }, { status: 403 });
  const { token } = await params;
  const sql = db();
  await ensureSeeded(sql);
  const body = (await req.json().catch(() => ({}))) as { password?: unknown };
  const out = await acceptInvite(sql, token, body.password, req.headers.get("user-agent"));
  if (!out.ok) return Response.json(out, { status: 400 });
  return Response.json({ ok: true }, { headers: out.token ? { "Set-Cookie": sessionCookie(out.token, req) } : {} });
}

export const GET = tenantRequest(handleGET);
export const POST = tenantRequest(handlePOST);
