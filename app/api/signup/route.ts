import { db } from "@/lib/db.ts";
import { ensureSeeded } from "@/lib/seed.ts";
import { requestSignup, signupVisitor, USE_CASES } from "@/lib/signup.ts";
import { MARKETS } from "@/lib/rules.ts";
import { linesOf } from "@/lib/packs/index.ts";
import { isCopy, notInCopy } from "@/lib/copy.ts";
import { tenantRequest } from "@/lib/tenant.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** What the Get started form offers (outside the site password). */
async function handleGET() {
  if (isCopy()) return notInCopy();
  return Response.json({ markets: MARKETS.map((m) => ({ id: m.id, name: m.name })), useCases: USE_CASES, lines: Object.fromEntries(USE_CASES.map((u) => [u.id, linesOf(u.id)]).filter(([, l]) => l.length)) }, { headers: { "Cache-Control": "no-store" } });
}

/** A company signs up: the confirmation link is emailed (lib/signup.ts). */
async function handlePOST(req: Request) {
  if (isCopy()) return notInCopy();
  if (!process.env.DATABASE_URL) return Response.json({ error: "not_configured" }, { status: 503 });
  const origin = req.headers.get("origin");
  if (origin && origin !== new URL(req.url).origin) return Response.json({ ok: false, error: "forbidden" }, { status: 403 });
  const sql = db();
  await ensureSeeded(sql);
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const out = await requestSignup(sql, body, signupVisitor(req));
  // Whether the email was really sent stays on the server: the page says the same either way.
  return Response.json(out.ok ? { ok: true } : out, { status: out.ok ? 200 : 400 });
}

export const GET = tenantRequest(handleGET);
export const POST = tenantRequest(handlePOST);
