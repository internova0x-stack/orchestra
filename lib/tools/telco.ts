import { z } from "zod";
import { AWAITING_IDENTITY, audit, confirmFirst, refuse, refuseForReview, ruleRead, type Tier, type ToolCtx, type ToolResult } from "../toolkit.ts";
import type { Rules } from "../rules.ts";
import { money } from "../format.ts";
import { dateTime, dayMonthYear } from "../time.ts";
import { telco } from "../telco/index.ts";
import type { Line, Purchase } from "../telco/contract.ts";
import { tenantId } from "../tenant.ts";

// The telcos and ISPs pack's tools (Dec 4, docs/EXPANSION.md Part C step 3). Every record comes from the client's Telco
// Connector (lib/telco/) for the verified subscriber's own account; actions are recorded in telco_actions (Orkestra's own
// record). Checks run in DEMO-SPEC's order: switched on, identity, the record is on their account, review hold, cap,
// per-account limit, not already done, the customer's yes. SIM swaps and number porting have no tool: always the team.

const NUMBER = (last4: string) => `•••• ${last4}`;
const LABEL: Record<string, string> = { delivered: "Delivered", pending: "Pending", failed: "Failed" };
const HOLD = "review hold: no reason is available to you; follow the review-hold rule and hand off.";

/** View-only (a user of a line on someone else's account): information only. */
function ownerOnly(ctx: ToolCtx, tool: string, input: unknown): Promise<ToolResult> | null {
  if (ctx.user!.role === "payment_rights" || ctx.staffAction) return null;
  return refuse(ctx, tool, input, `${ctx.user!.first_name} uses a line on ${ctx.user!.business_name}'s account, so they can't make changes to it. Say the account holder can ask for this.`, "not the account holder");
}

async function newReference(ctx: ToolCtx, prefix: string) {
  const [{ seq }] = await ctx.sql<{ seq: string }[]>`select nextval('telco_action_seq')::text as seq`;
  return `${prefix}-${seq}`;
}

async function record(ctx: ToolCtx, reference: string, kind: string, recordId: string) {
  await ctx.sql`insert into telco_actions (tenant_id, reference, kind, record_id, account_id, conversation_id)
    values (${tenantId()}, ${reference}, ${kind}, ${recordId}, ${ctx.user!.business_id}, ${ctx.conv.id})`;
}

async function earlier(ctx: ToolCtx, kind: string, recordId: string, withinMinutes?: number) {
  const [r] = await ctx.sql<{ reference: string; created_at: Date }[]>`select reference, created_at from telco_actions
    where tenant_id = ${tenantId()} and kind = ${kind} and record_id = ${recordId}
      ${withinMinutes ? ctx.sql`and created_at > now() - make_interval(mins => ${withinMinutes})` : ctx.sql``}
    order by created_at desc limit 1`;
  return r ?? null;
}

const lineView = (l: Line) => ({
  line: l.id, type: l.kind === "mobile" ? "Mobile" : "Home internet", number: NUMBER(l.number_last4),
  ...(l.review_hold ? { status: "review hold", note: HOLD } : {
    plan: l.plan_name ?? "No plan", payment: l.payment === "prepaid" ? "Prepaid" : "Postpaid", status: l.status === "active" ? "Active" : l.status === "suspended" ? "Suspended" : "Barred",
    ...(l.balance != null ? { airtime_balance: money(l.balance, l.currency) } : {}), ...(l.data_left ? { data_left: l.data_left } : {}), ...(l.area ? { area: l.area } : {}),
  }),
});

// ---------------------------------------------------------------- verify_subscriber

export const verifySubscriber = {
  name: "verify_subscriber",
  tier: 0 as Tier,
  description:
    "Confirm who you are speaking with before sharing anything about a mobile line or home internet account, or changing anything. Shows the customer a short secure form (full name, date of birth, and their mobile number or home internet account number); the answers go straight to the network's check and never to you. Returns whether they are verified, their first name, the account and their role (account holder, or a user of a line on someone else's account, who gets information only). Call it again later to see the current result.",
  schema: z.object({}),
  async run(_input: Record<string, never>, ctx: ToolCtx, rules: Rules): Promise<ToolResult | typeof AWAITING_IDENTITY> {
    if (ctx.user) return { ok: true, data: { verified: true, first_name: ctx.user.first_name, account: ctx.user.business_name, role: ctx.user.role === "payment_rights" ? "account holder" : "line user (information only)" } };
    if (ctx.conv.failed_attempts >= rules.num("identity_attempts", 2)) {
      return refuse(ctx, "verify_subscriber", {}, "The identity check has ended for this conversation after two failed attempts. Do not say which answer was wrong or guess why it didn't match, and share nothing about the account. Offer the other route: a store, with their ID.", "identity check ended");
    }
    ctx.emit({ type: "identity_form", label: "Your mobile number, or your home internet account number" });
    return AWAITING_IDENTITY;
  },
};

// ---------------------------------------------------------------- lines and plans

export const getLines = {
  name: "get_lines",
  tier: 1 as Tier,
  description: "The verified subscriber's lines (mobile numbers, shortened, and home internet connections): each line's id, plan, prepaid or postpaid, status, airtime balance and data left, and its area. A line on a review hold shows \"review hold\" only: follow the review-hold rule.",
  schema: z.object({}),
  async run(input: Record<string, never>, ctx: ToolCtx): Promise<ToolResult> {
    const lines = (await telco(ctx.sql).listLines(ctx.user!.business_id)).map(lineView);
    await audit(ctx, { kind: "lookup", tool: "get_lines", summary: `get_lines · ${lines.length} line${lines.length === 1 ? "" : "s"}`, input, result: lines });
    return { ok: true, data: { lines } };
  },
};

const plansInput = z.object({ kind: z.enum(["mobile", "broadband"]).optional(), payment: z.enum(["prepaid", "postpaid"]).optional() });

export const getPlans = {
  name: "get_plans",
  tier: 0 as Tier,
  description: "The plans on offer, with their id, price, period and what they include. Optional: mobile or broadband (home internet), prepaid or postpaid. Prices are the network's own; never compare them with other networks or recommend one, just set out the options.",
  schema: plansInput,
  async run(input: z.infer<typeof plansInput>, ctx: ToolCtx): Promise<ToolResult> {
    const plans = (await telco(ctx.sql).listPlans(input)).map((p) => ({ plan: p.id, name: p.name, type: p.kind === "mobile" ? "Mobile" : "Home internet", payment: p.payment === "prepaid" ? "Prepaid" : "Postpaid", price: `${money(p.price, p.currency)} ${p.period}`, includes: p.includes }));
    await audit(ctx, { kind: "lookup", tool: "get_plans", summary: `get_plans · ${plans.length} plan${plans.length === 1 ? "" : "s"}`, input, result: plans });
    return { ok: true, data: plans.length ? { plans } : { plans: [], note: "No plans match." } };
  },
};

const changeInput = z.object({ line_id: z.string().describe("The line's id, e.g. LN-1002"), plan_id: z.string().describe("The new plan's id, e.g. PL-UNL50") });

export const changePlan = {
  name: "change_plan",
  tier: 2 as Tier,
  description: "Move one of the verified account holder's lines to another plan of the same type (mobile or home internet, prepaid or postpaid). Needs the customer's yes; a line user can't. Say how the change is billed (search_knowledge_base: changing plan) before asking.",
  schema: changeInput,
  async run(input: z.infer<typeof changeInput>, ctx: ToolCtx, rules: Rules): Promise<ToolResult> {
    const T = "change_plan";
    const t = telco(ctx.sql);
    const line = (await t.listLines(ctx.user!.business_id)).find((l) => l.id.toUpperCase() === input.line_id.trim().toUpperCase());
    if (!line) return refuse(ctx, T, input, "No line with that id on this account.", "line not found");
    const role = ownerOnly(ctx, T, input);
    if (role) return role;
    if (line.review_hold) return refuse(ctx, T, input, `This line shows ${HOLD}`, "review hold");
    const plan = (await t.listPlans({ kind: line.kind, payment: line.payment })).find((p) => p.id.toUpperCase() === input.plan_id.trim().toUpperCase());
    if (!plan) return refuse(ctx, T, input, `That plan isn't available for this line (it must be a ${line.payment} ${line.kind === "mobile" ? "mobile" : "home internet"} plan). Use get_plans.`, "plan not available");
    if (line.plan_id === plan.id) return refuse(ctx, T, input, `This line is already on ${plan.name}.`, "already on that plan");
    await ruleRead(ctx, rules, "telco_plan_change");
    const price = `${money(plan.price, plan.currency)} ${plan.period}`;
    const waiting = await confirmFirst(ctx, T, `${line.id}:${plan.id}`, `plan change on ${line.id}`, `Move ${line.kind === "mobile" ? `the mobile line ${NUMBER(line.number_last4)}` : "your home internet"} from ${line.plan_name ?? "its plan"} to ${plan.name} (${price})?`, rules.get("telco_plan_change")?.value ?? "The new plan starts at once.");
    if (waiting) return waiting;
    const reference = await newReference(ctx, "PLN");
    const done = await t.changePlan(ctx.user!.business_id, line.id, plan.id, { reference, requested_by: ctx.staffAction?.name ?? "Alexis" }, `plan-${line.id}-${plan.id}-${reference}`);
    if (!done.accepted) return refuse(ctx, T, input, "The network didn't accept the change. Hand off (trigger records_missing_or_contradictory) so a person looks at it.", `network refused: ${done.status}`);
    await record(ctx, reference, "plan", line.id);
    await audit(ctx, { kind: "action", tool: T, summary: `${T} · ${line.id} · ${line.plan_name ?? "—"} → ${plan.name}`, input, result: { reference } });
    return { ok: true, reference, data: { reference, line: line.id, new_plan: plan.name, price, note: "Say the plan has changed, when it starts and how it's billed (from the rule), with the reference." } };
  },
};

// ---------------------------------------------------------------- airtime and data

const purchasesInput = z.object({
  kind: z.enum(["airtime", "data"]).optional(),
  amount: z.number().optional(),
  purchase_id: z.string().optional().describe("A purchase id, e.g. TP-50101"),
});

export const getPurchases = {
  name: "get_purchases",
  tier: 1 as Tier,
  description: "Airtime and data bought for the verified subscriber's lines: what was bought, for which number (shortened), how it was paid, when, and whether it was delivered, is pending or failed, with what can be done next. A purchase on a review hold shows \"review hold\" only: follow the review-hold rule.",
  schema: purchasesInput,
  async run(input: z.infer<typeof purchasesInput>, ctx: ToolCtx, rules: Rules): Promise<ToolResult> {
    const rows = await telco(ctx.sql).searchPurchases(ctx.user!.business_id, { id: input.purchase_id, kind: input.kind, amount: input.amount });
    const after = rules.num("purchase_resend_after_minutes", 15);
    const view = (p: Purchase) => {
      if (p.review_hold) return { purchase: p.id, bought: p.kind === "data" ? `Data: ${p.bundle}` : "Airtime", amount: money(p.amount, p.currency), status: "review hold", note: HOLD };
      const age = (ctx.now.getTime() - new Date(p.at).getTime()) / 60_000;
      const next = p.refund_reference ? `Refunded (${p.refund_reference})`
        : p.resent_reference ? `Sent again (${p.resent_reference})`
        : p.status === "failed" ? "Can be refunded (refund_purchase)"
        : p.status === "pending" ? (age >= after ? "Can be sent again (resend_purchase)" : `Still within the normal time: ${rules.get("telco_purchase_pending")?.value ?? ""}`)
        : null;
      return {
        purchase: p.id, bought: p.kind === "data" ? `Data: ${p.bundle}` : "Airtime", for_number: NUMBER(p.number_last4), amount: money(p.amount, p.currency),
        paid_with: p.paid_with, when: dateTime(new Date(p.at)), status: LABEL[p.status] ?? p.status,
        ...(p.delivered_at ? { delivered: dateTime(new Date(p.delivered_at)) } : {}), ...(next ? { next } : {}),
      };
    };
    const items = rows.slice(0, 6).map(view);
    await audit(ctx, { kind: "lookup", tool: "get_purchases", summary: `get_purchases · ${items.length === 1 ? `${items[0].purchase} · ${String(items[0].status).toLowerCase()}` : `${items.length} found`}`, input, result: items });
    return { ok: true, data: items.length ? { purchases: items } : { purchases: [], note: "No matching airtime or data purchase on this account." } };
  },
};

const purchaseId = z.object({ purchase_id: z.string().describe("The purchase id, e.g. TP-50102") });

async function findPurchase(ctx: ToolCtx, id: string) {
  const [p] = await telco(ctx.sql).searchPurchases(ctx.user!.business_id, { id: id.trim().toUpperCase() });
  return p ?? null;
}

export const resendPurchase = {
  name: "resend_purchase",
  tier: 2 as Tier,
  description: "Send again airtime or data that is still pending after the normal time (the purchase shows \"Can be sent again\"). Needs the customer's yes. Not for a failed purchase (refund_purchase) or one the network shows delivered (if it was delivered but the customer has nothing, or it went to a wrong number, hand off). Once per purchase.",
  schema: purchaseId,
  async run(input: z.infer<typeof purchaseId>, ctx: ToolCtx, rules: Rules): Promise<ToolResult> {
    const T = "resend_purchase";
    const p = await findPurchase(ctx, input.purchase_id);
    if (!p) return refuse(ctx, T, input, "No airtime or data purchase with that id on this account.", "purchase not found");
    const role = ownerOnly(ctx, T, input);
    if (role) return role;
    if (p.review_hold) return refuse(ctx, T, input, `This purchase shows ${HOLD}`, "review hold");
    const first = p.resent_reference ?? (await earlier(ctx, "resend", p.id))?.reference;
    if (first) {
      await audit(ctx, { kind: "refusal", tool: T, summary: `${T} · refused: already sent again ${first}`, input, refusal_reason: "Duplicate" });
      return { ok: false, reference: first, reason: `This purchase was already sent again (${first}). If it still hasn't arrived, hand off (trigger purchase_problem).` };
    }
    if (p.status === "delivered") return refuse(ctx, T, input, "The network shows this as delivered. If the customer has nothing, or it went to a wrong number, hand off (trigger purchase_problem).", "delivered");
    if (p.status === "failed") return refuse(ctx, T, input, "This purchase failed, so it can't be sent again: it can be refunded (refund_purchase).", "failed: refund instead");
    const after = rules.num("purchase_resend_after_minutes", 15);
    await ruleRead(ctx, rules, "purchase_resend_after_minutes");
    const age = Math.floor((ctx.now.getTime() - new Date(p.at).getTime()) / 60_000);
    if (age < after) return refuse(ctx, T, input, `It was bought ${age} minute${age === 1 ? "" : "s"} ago, still within the normal time. ${rules.get("telco_purchase_pending")?.value ?? ""}`, "still within the normal time");
    const what = p.kind === "data" ? `the ${p.bundle} data bundle` : `${money(p.amount, p.currency)} of airtime`;
    const waiting = await confirmFirst(ctx, T, p.id, `re-send of ${p.id}`, `Send ${what} to ${NUMBER(p.number_last4)} again?`, "It is delivered once; there is no second charge.");
    if (waiting) return waiting;
    const reference = await newReference(ctx, "RSD");
    const done = await telco(ctx.sql).resendPurchase(ctx.user!.business_id, p.id, { reference, requested_by: ctx.staffAction?.name ?? "Alexis" }, `resend-${p.id}`);
    if (!done.accepted) return refuse(ctx, T, input, "The network didn't accept it. Hand off (trigger purchase_problem) so a person looks at it.", `network refused: ${done.status}`);
    await record(ctx, reference, "resend", p.id);
    await audit(ctx, { kind: "action", tool: T, summary: `${T} · ${p.id} · ${what} sent again`, input, result: { reference, status: done.status } });
    return { ok: true, reference, data: { reference, status: done.status === "delivered" ? "Delivered" : "Sent again", note: "Say it has been sent again (and arrived, if delivered), with the reference." } };
  },
};

const CAP: Record<string, string> = { KES: "telco_refund_cap_kes", NGN: "telco_refund_cap_ngn", ZAR: "telco_refund_cap_zar", USD: "telco_refund_cap_usd", GBP: "telco_refund_cap_gbp", EUR: "telco_refund_cap_eur" };

export const refundPurchase = {
  name: "refund_purchase",
  tier: 2 as Tier,
  description: "Refund airtime or data that failed (the purchase shows \"Can be refunded\"), the way it was paid. Needs the customer's yes; a line user can't. Above the cap, or past the number of refunds an account may have before the team decides: hand off. Once per purchase.",
  schema: purchaseId,
  async run(input: z.infer<typeof purchaseId>, ctx: ToolCtx, rules: Rules): Promise<ToolResult> {
    const T = "refund_purchase";
    const p = await findPurchase(ctx, input.purchase_id);
    if (!p) return refuse(ctx, T, input, "No airtime or data purchase with that id on this account.", "purchase not found");
    const role = ownerOnly(ctx, T, input);
    if (role) return role;
    if (p.review_hold) return refuse(ctx, T, input, `This purchase shows ${HOLD}`, "review hold");
    const first = p.refund_reference ?? (await earlier(ctx, "refund", p.id))?.reference;
    if (first) {
      await audit(ctx, { kind: "refusal", tool: T, summary: `${T} · refused: already refunded ${first}`, input, refusal_reason: "Duplicate refund" });
      return { ok: false, reference: first, reason: `This purchase was already refunded (${first}).` };
    }
    if (p.status !== "failed") return refuse(ctx, T, input, p.status === "pending" ? "It's still pending, not failed: it may arrive or be sent again (resend_purchase)." : "The network shows this as delivered, so it can't be refunded here. If the customer has nothing, hand off (trigger purchase_problem).", p.status);
    const amount = money(p.amount, p.currency);
    const capId = CAP[p.currency];
    if (!capId && !ctx.staffAction) return refuseForReview(ctx, T, input, `No refund cap is set for ${p.currency}.`, "This refund needs a person on the team to decide it. Hand off (trigger purchase_problem).", `no cap for ${p.currency}`);
    if (capId) {
      const cap = rules.num(capId, 0);
      await ruleRead(ctx, rules, capId);
      if (Number(p.amount) > cap && !ctx.staffAction) return refuseForReview(ctx, T, input, `${amount} is above the ${money(cap, p.currency).replace(/\.00$/, "")} refund cap.`, "This refund needs a person on the team to decide it. Hand off (trigger purchase_problem).", `above cap ${money(cap, p.currency).replace(/\.00$/, "")}`);
    }
    const limit = rules.num("telco_refunds_per_month", 2);
    await ruleRead(ctx, rules, "telco_refunds_per_month");
    const [{ n }] = await ctx.sql<{ n: number }[]>`select count(*)::int as n from telco_actions
      where tenant_id = ${tenantId()} and account_id = ${ctx.user!.business_id} and kind = 'refund' and created_at > now() - interval '30 days'`;
    if (n >= limit && !ctx.staffAction) return refuseForReview(ctx, T, input, `This account has had ${n} refund${n === 1 ? "" : "s"} in 30 days (limit ${limit}).`, "This refund needs a person on the team to decide it. Hand off (trigger purchase_problem).", `refund limit ${limit} reached`);
    const what = p.kind === "data" ? `the ${p.bundle} data bundle` : "the airtime";
    const waiting = await confirmFirst(ctx, T, p.id, `refund of ${p.id}`, `Refund the ${amount} paid for ${what} by ${p.paid_with}?`, rules.get("telco_purchase_failed")?.value ?? "It goes back the way it was paid.");
    if (waiting) return waiting;
    const reference = await newReference(ctx, "TRF");
    const done = await telco(ctx.sql).refundPurchase(ctx.user!.business_id, p.id, { reference, requested_by: ctx.staffAction?.name ?? "Alexis" }, `refund-${p.id}`);
    if (!done.accepted) return refuse(ctx, T, input, "The network didn't accept the refund. Hand off (trigger purchase_problem) so a person looks at it.", `network refused: ${done.status}`);
    await record(ctx, reference, "refund", p.id);
    await audit(ctx, { kind: "action", tool: T, summary: `${T} · ${p.id} · ${amount} refunded`, input, result: { reference } });
    return { ok: true, reference, data: { reference, refunded: amount, to: p.paid_with, note: "Say it has been refunded, where it goes and when it normally arrives (from the rule), with the reference." } };
  },
};

// ---------------------------------------------------------------- bills

export const getBills = {
  name: "get_bills",
  tier: 1 as Tier,
  description: "The verified subscriber's postpaid bills: the month, the amount and what it's made of, the due date, and whether it's paid, unpaid or overdue. For how and when bills are paid, search_knowledge_base. A bill disputed as wrong goes to the team (trigger bill_disputed).",
  schema: z.object({ bill_id: z.string().optional() }),
  async run(input: { bill_id?: string }, ctx: ToolCtx): Promise<ToolResult> {
    const bills = (await telco(ctx.sql).listBills(ctx.user!.business_id, { id: input.bill_id })).map((b) => ({
      bill: b.id, month: b.period, amount: money(b.amount, b.currency), due: dayMonthYear(new Date(`${b.due_date}T12:00:00Z`)),
      status: b.status === "paid" ? `Paid ${b.paid_at ? dayMonthYear(new Date(b.paid_at)) : ""}`.trim() : b.status === "overdue" ? "Overdue" : "Not paid yet",
      made_of: b.items.map((i) => `${i.label}: ${money(i.amount, b.currency)}`),
    }));
    await audit(ctx, { kind: "lookup", tool: "get_bills", summary: `get_bills · ${bills.length === 1 ? `${bills[0].bill} · ${bills[0].status.toLowerCase()}` : `${bills.length} bills`}`, input, result: bills });
    return { ok: true, data: bills.length ? { bills } : { bills: [], note: "No bills on this account (a prepaid account has none)." } };
  },
};

// ---------------------------------------------------------------- network and lines

const STATUS: Record<string, string> = { investigating: "The network team is looking into it", fixing: "Being repaired", restored: "Fixed" };

export const checkNetworkStatus = {
  name: "check_network_status",
  tier: 0 as Tier,
  description: "Known outages and repairs, by area (a town or neighbourhood). Without an area, for a verified subscriber, the areas of their own lines. Each with the service affected, its status, when it started and the network team's own estimate, which is never a promise. Nothing listed means no known outage there: then check the customer's own line (check_line).",
  schema: z.object({ area: z.string().optional().describe("A town or neighbourhood, e.g. Lavington") }),
  async run(input: { area?: string }, ctx: ToolCtx, rules: Rules): Promise<ToolResult> {
    const t = telco(ctx.sql);
    const areas = input.area ? [input.area] : ctx.user ? [...new Set((await t.listLines(ctx.user.business_id)).map((l) => l.area).filter(Boolean) as string[])] : [];
    if (!areas.length) return { ok: false, reason: "Ask which area (town or neighbourhood) they're in." };
    const seen = new Map<string, Awaited<ReturnType<typeof t.getNetworkStatus>>[number]>();
    for (const area of areas) for (const o of await t.getNetworkStatus({ area })) seen.set(o.id, o);
    const outages = [...seen.values()].map((o) => ({
      outage: o.id, area: o.area, affects: o.service === "both" ? "Mobile and home internet" : o.service === "mobile" ? "Mobile" : "Home internet",
      status: STATUS[o.status] ?? o.status, since: dateTime(new Date(o.started_at)), last_update: dateTime(new Date(o.updated_at)),
      ...(o.estimate ? { teams_estimate: o.estimate } : {}),
    }));
    await audit(ctx, { kind: "lookup", tool: "check_network_status", summary: `check_network_status · ${areas.join(", ")} · ${outages.length ? `${outages.length} outage${outages.length === 1 ? "" : "s"}` : "none known"}`, input, result: outages });
    return { ok: true, data: outages.length ? { areas, outages, note: rules.get("telco_outage_updates")?.value } : { areas, outages: [], note: "No known outage in these areas. Check the customer's own line (check_line)." } };
  },
};

const lineInput = z.object({ line_id: z.string().describe("The line's id, e.g. LN-1003") });

export const checkLine = {
  name: "check_line",
  tier: 1 as Tier,
  description: "Run the network's check on one of the verified subscriber's lines: whether it's online, when it was last seen, its signal or speed, any fault the check found, and any known outage in its area. A router fault can often be cleared with restart_router.",
  schema: lineInput,
  async run(input: z.infer<typeof lineInput>, ctx: ToolCtx): Promise<ToolResult> {
    const t = telco(ctx.sql);
    const line = (await t.listLines(ctx.user!.business_id)).find((l) => l.id.toUpperCase() === input.line_id.trim().toUpperCase());
    if (!line) return refuse(ctx, "check_line", input, "No line with that id on this account.", "line not found");
    if (line.review_hold) return refuse(ctx, "check_line", input, `This line shows ${HOLD}`, "review hold");
    const c = await t.checkLine(ctx.user!.business_id, line.id);
    const outages = line.area ? (await t.getNetworkStatus({ area: line.area })).filter((o) => o.status !== "restored" && (o.service === "both" || o.service === line.kind)) : [];
    const result = {
      line: line.id, type: line.kind === "mobile" ? "Mobile" : "Home internet", online: c?.online ? "Online" : "Offline",
      ...(c?.last_seen ? { last_seen: dateTime(new Date(c.last_seen)) } : {}), ...(c?.quality ? { quality: c.quality } : {}),
      fault: c?.fault ?? "None found",
      ...(outages.length ? { outage_in_area: outages.map((o) => `${o.id}: ${STATUS[o.status] ?? o.status}${o.estimate ? ` (team's estimate: ${o.estimate})` : ""}`) } : {}),
      ...(line.kind === "broadband" && c?.fault && /router/i.test(c.fault) && !outages.length ? { next: "Offer a remote router restart (restart_router)." } : {}),
    };
    await audit(ctx, { kind: "lookup", tool: "check_line", summary: `check_line · ${line.id} · ${result.online.toLowerCase()}${c?.fault ? " · fault found" : ""}`, input, result });
    return { ok: true, data: result };
  },
};

export const restartRouter = {
  name: "restart_router",
  tier: 2 as Tier,
  description: "Restart the router on one of the verified account holder's home internet lines remotely, which clears many router faults. Needs the customer's yes (the internet is off for a few minutes). Not during a known outage in the area (it won't help). At most once per line in the time the rules set.",
  schema: lineInput,
  async run(input: z.infer<typeof lineInput>, ctx: ToolCtx, rules: Rules): Promise<ToolResult> {
    const T = "restart_router";
    const t = telco(ctx.sql);
    const line = (await t.listLines(ctx.user!.business_id)).find((l) => l.id.toUpperCase() === input.line_id.trim().toUpperCase());
    if (!line) return refuse(ctx, T, input, "No line with that id on this account.", "line not found");
    if (line.kind !== "broadband") return refuse(ctx, T, input, "That's a mobile line; only a home internet router can be restarted.", "not home internet");
    const role = ownerOnly(ctx, T, input);
    if (role) return role;
    if (line.review_hold) return refuse(ctx, T, input, `This line shows ${HOLD}`, "review hold");
    const outage = line.area ? (await t.getNetworkStatus({ area: line.area })).find((o) => o.status !== "restored" && o.service !== "mobile") : null;
    if (outage) return refuse(ctx, T, input, `There's a known outage in ${outage.area} (${outage.id}), so a restart won't help. Give its status and the team's estimate instead.`, "outage in the area");
    const minutes = rules.num("router_restart_minutes", 30);
    await ruleRead(ctx, rules, "router_restart_minutes");
    const recent = await earlier(ctx, "restart", line.id, minutes);
    if (recent) {
      await audit(ctx, { kind: "refusal", tool: T, summary: `${T} · refused: restarted ${recent.reference} within ${minutes} minutes`, input, refusal_reason: "Duplicate" });
      return { ok: false, reference: recent.reference, reason: `The router was restarted ${Math.max(1, Math.round((ctx.now.getTime() - new Date(recent.created_at).getTime()) / 60_000))} minutes ago (${recent.reference}). If it's still not working, go through the router steps (search_knowledge_base) and hand off (trigger line_fault) if that doesn't help.` };
    }
    const waiting = await confirmFirst(ctx, T, line.id, `router restart on ${line.id}`, "Restart your home internet router now?", "The internet goes off for about five minutes while it restarts.");
    if (waiting) return waiting;
    const reference = await newReference(ctx, "RST");
    const done = await t.restartRouter(ctx.user!.business_id, line.id, { reference, requested_by: ctx.staffAction?.name ?? "Alexis" }, `restart-${line.id}-${reference}`);
    if (!done.accepted) return refuse(ctx, T, input, "The network couldn't reach the router. Hand off (trigger line_fault) so a technician looks at it.", `network refused: ${done.status}`);
    await record(ctx, reference, "restart", line.id);
    await audit(ctx, { kind: "action", tool: T, summary: `${T} · ${line.id} · restarting`, input, result: { reference } });
    return { ok: true, reference, data: { reference, note: "Say the router is restarting, to wait about five minutes, and that they can come back here if it's still not working (check_line again then)." } };
  },
};
