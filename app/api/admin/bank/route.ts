import { db } from "@/lib/db.ts";
import { requirePermission } from "@/lib/auth.ts";
import { ensureSeeded } from "@/lib/seed.ts";
import { bankView, checkBank, connectBank, disconnectBank } from "@/lib/bank/clientBank.ts";
import { tenantId, tenantRequest } from "@/lib/tenant.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Which bank Orchestra talks to for this institution (lib/bank/clientBank.ts): its own Bank Connector set up here,
 * or for the demo bank the one in Vercel's settings or the simulated bank. The key itself never comes back.
 */
async function handleGET(req: Request) {
  if (!process.env.DATABASE_URL) return Response.json({}, { status: 503 });
  const sql = db();
  const viewer = await requirePermission(sql, req, "api_view");
  if (viewer instanceof Response) return viewer;
  await ensureSeeded(sql);
  const view = await bankView(sql);
  const recent = await sql<{ n: number }[]>`select count(*)::int as n from audit_log where tenant_id = ${tenantId()} and created_at > now() - interval '7 days' and tool is not null and kind = 'lookup'`;
  return Response.json({
    ...view, mode: view.source === "client" || view.source === "env" ? "live" : view.source === "simulated" ? "simulated" : "none",
    lookupsWeek: recent[0].n,
    referenceServer: process.env.BANK_API_KEY ? "on" : "off (set BANK_API_KEY to serve /api/bank/v1)",
  }, { headers: { "Cache-Control": "no-store" } });
}

/** Connect (address + key, checked first), check again, or disconnect. Operations and IT admins only. */
async function handlePOST(req: Request) {
  if (!process.env.DATABASE_URL) return Response.json({}, { status: 503 });
  const sql = db();
  const s = await requirePermission(sql, req, "api_manage");
  if (s instanceof Response) return s;
  await ensureSeeded(sql);
  const body = (await req.json().catch(() => ({}))) as { action?: string; url?: unknown; key?: unknown };
  const out = body.action === "connect" ? await connectBank(sql, s.name, body)
    : body.action === "check" ? await checkBank(sql, s.name)
    : body.action === "disconnect" ? await disconnectBank(sql, s.name)
    : { ok: false as const, error: "Unknown action." };
  return Response.json(out, { status: out.ok ? 200 : 400 });
}

export const GET = tenantRequest(handleGET);
export const POST = tenantRequest(handlePOST);
