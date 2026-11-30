import type { Sql } from "../db.ts";
import { billing, monthOf, type Billing } from "../billing.ts";
import { withTenant } from "../tenant.ts";
import { listClients } from "./clients.ts";
import { logAccess, type OpsUser } from "./auth.ts";

// Usage and billing for every client (docs/BACK-OFFICE.md, step 6): each client's month exactly as its own console's Plan
// and usage page shows it (lib/billing.ts, from its conversations, its own plan on its Rules screen and its measured AI
// usage), worked out inside the client, side by side; totals per currency (clients may bill in different ones). Figures
// only; viewing it is in the access log.

export interface ClientBill {
  id: string; name: string; status: string; currency: string;
  conversations: number; resolvedByAlexis: number; handedOff: number; listened: number;
  invoice: Billing["invoice"]; aiCost: number; aiCalls: number; aiPaidBy: "orchestra" | "client"; margin: number; marginPct: number | null;
}

export async function billingOverview(sql: Sql, by: OpsUser, month?: string | null, now = new Date()) {
  const m = month && /^\d{4}-\d{2}$/.test(month) ? month : monthOf(now);
  const bills: ClientBill[] = [];
  const months = new Set<string>([monthOf(now)]);
  for (const c of await listClients(sql)) {
    const b = await withTenant(c.id, () => billing(sql, m, now));
    b.months.forEach((x) => months.add(x));
    bills.push({
      id: c.id, name: c.name, status: c.status, currency: b.currency,
      conversations: b.usage.conversations, resolvedByAlexis: b.usage.resolvedByAlexis, handedOff: b.usage.handedOff, listened: b.usage.listened,
      invoice: b.invoice, aiCost: b.ai.cost, aiCalls: b.ai.calls, aiPaidBy: b.plan.bankPaysAi ? "client" : "orchestra",
      margin: b.orchestra.margin, marginPct: b.orchestra.marginPct,
    });
  }
  const r2 = (n: number) => Math.round(n * 100) / 100;
  const totals = [...new Set(bills.map((b) => b.currency))].map((currency) => {
    const of = bills.filter((b) => b.currency === currency);
    const revenue = r2(of.reduce((n, b) => n + b.invoice.total, 0));
    const aiCost = r2(of.reduce((n, b) => n + (b.aiPaidBy === "orchestra" ? b.aiCost : 0), 0));
    return { currency, clients: of.length, conversations: of.reduce((n, b) => n + b.conversations, 0), revenue, aiCost, margin: r2(revenue - aiCost) };
  });
  await logAccess(sql, by, "viewed usage and billing for every client", { detail: m });
  return { month: m, months: [...months].sort().reverse().slice(0, 12), bills, totals };
}
