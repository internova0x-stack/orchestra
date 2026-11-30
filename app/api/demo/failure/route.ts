import { db } from "@/lib/db.ts";
import { ensureSeeded } from "@/lib/seed.ts";
import { DEMO_FAILURES as SCENARIOS, notifyFailure } from "@/lib/proactive.ts";
import { tenantId, tenantRequest } from "@/lib/tenant.ts";
import { isCopy, notInCopy } from "@/lib/copy.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Testing only (the customer app's tester panel): play the bank reporting a failed payment for a sample
 * customer, as the Events API would. All records are the simulated bank's invented ones.
 */

async function handleGET() {
  if (isCopy()) return notInCopy(); // a dedicated copy has no Demo bank, simulated bank or back office (lib/copy.ts)
  return Response.json({ scenarios: SCENARIOS.map(({ id, user, label }) => ({ id, user, label })) });
}

async function handlePOST(req: Request) {
  if (isCopy()) return notInCopy(); // a dedicated copy has no Demo bank, simulated bank or back office (lib/copy.ts)
  if (!process.env.DATABASE_URL) return Response.json({ error: "not_configured" }, { status: 503 });
  const body = (await req.json().catch(() => null)) as { scenario?: string } | null;
  const s = SCENARIOS.find((x) => x.id === body?.scenario);
  if (!s) return Response.json({ error: "bad_request" }, { status: 400 });
  const sql = db();
  await ensureSeeded(sql);
  const r = await notifyFailure(sql, s.type, { ...s.data, user_id: s.user });
  await sql`insert into audit_log (tenant_id, kind, tool, summary) values (${tenantId()}, 'rule', 'events_api', ${`simulated event · ${s.type} · ${r.sent ? "customer messaged" : `no message (${r.why.replace(/_/g, " ")})`}`})`;
  return Response.json(r);
}

export const GET = tenantRequest(handleGET);
export const POST = tenantRequest(handlePOST);
