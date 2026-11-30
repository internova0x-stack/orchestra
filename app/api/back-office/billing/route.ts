import { db } from "@/lib/db.ts";
import { ensureSeeded } from "@/lib/seed.ts";
import { requireOps } from "@/lib/backoffice/auth.ts";
import { billingOverview } from "@/lib/backoffice/billing.ts";
import { tenantRequest } from "@/lib/tenant.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Every client's month (?month=YYYY-MM): its bill, AI cost and margin, with totals per currency (Owners, Admins, Finance). */
async function handleGET(req: Request) {
  if (!process.env.DATABASE_URL) return Response.json({ error: "not_configured" }, { status: 503 });
  const sql = db();
  await ensureSeeded(sql);
  const me = await requireOps(sql, req, "billing_view");
  if (me instanceof Response) return me;
  return Response.json(await billingOverview(sql, me, new URL(req.url).searchParams.get("month")), { headers: { "Cache-Control": "no-store" } });
}

export const GET = tenantRequest(handleGET);
