import { requirePermission } from "@/lib/auth.ts";
import { db } from "@/lib/db.ts";
import { ensureSeeded } from "@/lib/seed.ts";
import { FIXED_RULES } from "@/lib/ruleSet.ts";
import { MARKETS, type Market } from "@/lib/rules.ts";
import { pendingChanges } from "@/lib/ruleChanges.ts";
import { tenantId, tenantRequest } from "@/lib/tenant.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Every rule for the Rules screen, as it stands in one market (?market=US|UK|CA|EU|AE|NG) or for all markets, and
 * the changes waiting for approval. Source links stay in the database: never shown (owner, Nov 23).
 */
async function handleGET(req: Request) {
  if (!process.env.DATABASE_URL) return Response.json({ error: "not_configured", rules: [], fixed: FIXED_RULES, markets: MARKETS, pending: [] }, { status: 503 });
  const m = new URL(req.url).searchParams.get("market");
  const market: Market | null = MARKETS.some((x) => x.id === m) ? (m as Market) : null;
  const sql = db();
  const viewer = await requirePermission(sql, req, "rules_view");
  if (viewer instanceof Response) return viewer;
  await ensureSeeded(sql);
  const rules = await sql`
    select r.id, r.category, r.name, r.kind, r.origin, coalesce(o.value, r.value) as value, r.value as default_value,
      (o.value is not null) as overridden, r.unit, coalesce(o.updated_by, r.updated_by) as updated_by, coalesce(o.updated_at, r.updated_at) as updated_at,
      (select count(*)::int from rule_overrides x where x.tenant_id = r.tenant_id and x.rule_id = r.id) as markets_with_own
    from rules r left join rule_overrides o on o.tenant_id = r.tenant_id and o.rule_id = r.id and o.market = ${market ?? "none"}
    where r.tenant_id = ${tenantId()} and (${market === null} or r.markets is null or ${market ?? ""} = any(r.markets))
    order by r.sort`;
  // With a market chosen, rules that apply only in other markets are left out (lib/ruleSet.ts RULE_MARKETS).
  const [{ hidden }] = market
    ? await sql<{ hidden: number }[]>`select count(*)::int as hidden from rules where tenant_id = ${tenantId()} and markets is not null and not (${market} = any(markets))`
    : [{ hidden: 0 }];
  return Response.json({ rules, hidden, fixed: FIXED_RULES, markets: MARKETS, pending: await pendingChanges(sql) }, { headers: { "Cache-Control": "no-store" } });
}

export const GET = tenantRequest(handleGET);
