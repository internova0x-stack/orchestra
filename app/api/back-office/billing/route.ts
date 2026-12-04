import { db } from "@/lib/db.ts";
import { ensureSeeded } from "@/lib/seed.ts";
import { requireOps } from "@/lib/backoffice/auth.ts";
import { billingOverview } from "@/lib/backoffice/billing.ts";
import { tenantRequest } from "@/lib/tenant.ts";
import { CURRENCY_SYMBOL, priceList } from "@/lib/pricing.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Every client's month (?month=YYYY-MM): its bill, AI cost and margin, with totals per currency (Owners, Admins, Finance). */
async function handleGET(req: Request) {
  if (!process.env.DATABASE_URL) return Response.json({ error: "not_configured" }, { status: 503 });
  const sql = db();
  await ensureSeeded(sql);
  const me = await requireOps(sql, req, "billing_view");
  if (me instanceof Response) return me;
  const overview = await billingOverview(sql, me, new URL(req.url).searchParams.get("month"));
  // Orkestra's price list (lib/pricing.ts): Starter, Growth and Scale in each currency (sample rates).
  const prices = (await priceList(sql)).map((p) => ({ ...p, symbol: CURRENCY_SYMBOL[p.currency] }));
  return Response.json({ ...overview, prices }, { headers: { "Cache-Control": "no-store" } });
}

export const GET = tenantRequest(handleGET);
