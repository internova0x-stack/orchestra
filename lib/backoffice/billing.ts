import type { Sql } from "../db.ts";
import { billing, monthOf, type Billing } from "../billing.ts";
import { withTenant } from "../tenant.ts";
import { listClients } from "./clients.ts";
import { logAccess, type OpsUser } from "./auth.ts";
import { latestReport } from "./copies.ts";

// Usage and billing for every client (docs/BACK-OFFICE.md, step 6): each client's month exactly as its own console's Plan
// and usage page shows it (lib/billing.ts, from its conversations, its own plan on its Rules screen and its measured AI
// usage), worked out inside the client, side by side; totals per currency (clients may bill in different ones). Figures
// only; viewing it is in the access log.

export interface ClientBill {
  id: string; name: string; status: string; currency: string;
  conversations: number; resolvedByAlexis: number; endedUnconfirmed?: number; handedOff: number; listened: number;
  invoice: Billing["invoice"]; aiCost: number; aiCalls: number; aiPaidBy: "orchestra" | "client"; margin: number; marginPct: number | null;
  /** Dedicated clients: the monthly hosting charge (in the bill's total) and when their copy's figures arrived. */
  hostingFee: number; reportAt: Date | null; noReport?: boolean;
}

export async function billingOverview(sql: Sql, by: OpsUser, month?: string | null, now = new Date()) {
  const m = month && /^\d{4}-\d{2}$/.test(month) ? month : monthOf(now);
  const bills: ClientBill[] = [];
  const months = new Set<string>([monthOf(now)]);
  for (const c of await listClients(sql)) {
    if (c.hosting === "dedicated") { bills.push(await dedicatedBill(sql, c, m)); continue; }
    const b = await withTenant(c.id, () => billing(sql, m, now));
    b.months.forEach((x) => months.add(x));
    bills.push({
      id: c.id, name: c.name, status: c.status, currency: b.currency,
      conversations: b.usage.conversations, resolvedByAlexis: b.usage.resolvedByAlexis, endedUnconfirmed: b.usage.endedUnconfirmed, handedOff: b.usage.handedOff, listened: b.usage.listened,
      invoice: b.invoice, aiCost: b.ai.cost, aiCalls: b.ai.calls, aiPaidBy: b.plan.bankPaysAi ? "client" : "orchestra",
      margin: b.orchestra.margin, marginPct: b.orchestra.marginPct, hostingFee: 0, reportAt: null,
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

const r2 = (n: number) => Math.round(n * 100) / 100;

/** A copy's reported invoice; a copy not yet updated reports resolved and handed-off charges apart (before Dec 3). */
type ReportedInvoice = Partial<Billing["invoice"]> & { total: number; resolvedCharge?: number; handoffCharge?: number };
export function currentInvoice(i: ReportedInvoice): Billing["invoice"] {
  return {
    platformFee: i.platformFee ?? 0,
    conversationCharge: i.conversationCharge ?? r2((i.resolvedCharge ?? 0) + (i.handoffCharge ?? 0)),
    listenCharge: i.listenCharge ?? 0,
    total: i.total,
  };
}

/** A dedicated client's month: its copy's reported bill (when the report is for that month) plus its hosting charge. */
async function dedicatedBill(sql: Sql, c: { id: string; name: string; status: string; hosting_fee: number | null }, month: string): Promise<ClientBill> {
  const l = await latestReport(sql, c.id);
  const b = l.report?.billing as { month?: string; currency?: string; usage?: Billing["usage"]; invoice?: ReportedInvoice; ai?: { calls: number; cost: number }; plan?: { bankPaysAi: boolean } } | undefined;
  const fee = c.hosting_fee ?? 0;
  const has = Boolean(b && b.month === month && b.invoice);
  const invoice: Billing["invoice"] = has ? { ...currentInvoice(b!.invoice!), total: r2(b!.invoice!.total + fee) } : { platformFee: 0, conversationCharge: 0, listenCharge: 0, total: r2(fee) };
  const aiPaidBy = b?.plan?.bankPaysAi ? "client" as const : "orchestra" as const;
  const aiCost = has ? b!.ai?.cost ?? 0 : 0;
  const margin = r2(invoice.total - (aiPaidBy === "orchestra" ? aiCost : 0));
  return {
    id: c.id, name: c.name, status: c.status, currency: b?.currency ?? "$",
    conversations: has ? b!.usage?.conversations ?? 0 : 0, resolvedByAlexis: has ? b!.usage?.resolvedByAlexis ?? 0 : 0,
    handedOff: has ? b!.usage?.handedOff ?? 0 : 0, listened: has ? b!.usage?.listened ?? 0 : 0,
    invoice, aiCost, aiCalls: has ? b!.ai?.calls ?? 0 : 0, aiPaidBy, margin, marginPct: invoice.total > 0 ? Math.round((margin / invoice.total) * 100) : null,
    hostingFee: fee, reportAt: l.at, noReport: !has,
  };
}
