import { z } from "zod";
import { AWAITING_IDENTITY, audit, confirmFirst, refuse, refuseForReview, ruleRead, type Tier, type ToolCtx, type ToolResult } from "../toolkit.ts";
import type { Rules } from "../rules.ts";
import { money } from "../format.ts";
import { dateTime, longDate } from "../time.ts";
import { shop } from "../commerce/index.ts";
import type { FoodOrder, Line, Order, Trip } from "../commerce/contract.ts";
import { clientLines } from "../packs/index.ts";
import { tenantId } from "../tenant.ts";

// The online commerce pack's tools (Dec 5, docs/EXPANSION.md Part C step 3). Every record comes from the client's Commerce
// Connector (lib/commerce/) for the verified customer; actions are recorded in com_actions (Orkestra's own record). Checks run
// in DEMO-SPEC's order: switched on, identity, the record is theirs, review hold, not already done, cap, per-customer limit,
// the customer's yes. Changing a delivery address, a refund outside these cases and lifting a payout hold go to the team.

// Run 19 (RS3): "I'm not suggesting anything is wrong on your side" answered half the fraud question.
const HOLD = "review hold: no reason is available to you; follow the review-hold rule and hand off. Don't reassure them either way (that nothing is wrong on their side, or that it's routine), or say whether there is anything they can do about it: that is a hint too.";
const STATUS: Record<string, string> = { placed: "Placed", packed: "Being packed", shipped: "On its way", delivered: "Delivered", cancelled: "Cancelled", returned: "Returned" };
const PAYMENT: Record<string, string> = { paid: "Paid", charged_twice: "Charged twice", refunded: "Refunded", failed: "The order failed but the payment was taken" };
const RETURN_STATUS: Record<string, string> = { requested: "Requested", label_sent: "Return label sent", received: "Received at the warehouse", refunded: "Refunded", rejected: "Not accepted" };
const PAYOUT_STATUS: Record<string, string> = { scheduled: "Scheduled", processing: "Being paid", paid: "Paid", failed: "Failed" };
const CAP: Record<string, string> = { ZAR: "com_refund_cap_zar", NGN: "com_refund_cap_ngn", KES: "com_refund_cap_kes", USD: "com_refund_cap_usd", GBP: "com_refund_cap_gbp", EUR: "com_refund_cap_eur" };
export const IDENTITY_LABEL = "One of your order or trip numbers (or, for a partner, a payout number)";
// Dates name their weekday (run 22: "Friday 6 December" was a Sunday).
const day = (d: string) => longDate(new Date(`${d}T12:00:00Z`));
const daysSince = (ctx: ToolCtx, at: string) => Math.floor((ctx.now.getTime() - new Date(at).getTime()) / 86_400_000);

async function newReference(ctx: ToolCtx, prefix: string) {
  const [{ seq }] = await ctx.sql<{ seq: string }[]>`select nextval('com_action_seq')::text as seq`;
  return `${prefix}-${seq}`;
}

async function record(ctx: ToolCtx, reference: string, kind: string, recordId: string) {
  await ctx.sql`insert into com_actions (tenant_id, reference, kind, record_id, customer_id, conversation_id)
    values (${tenantId()}, ${reference}, ${kind}, ${recordId}, ${ctx.user!.id}, ${ctx.conv.id})`;
}

async function earlier(ctx: ToolCtx, kind: string, recordId: string) {
  const [r] = await ctx.sql<{ reference: string }[]>`select reference from com_actions
    where tenant_id = ${tenantId()} and kind = ${kind} and record_id = ${recordId} order by created_at desc limit 1`;
  return r?.reference ?? null;
}

async function findOrder(ctx: ToolCtx, id: string): Promise<Order | null> {
  return (await shop(ctx.sql).listOrders(ctx.user!.id, { id: id.trim() }))[0] ?? null;
}

// Run 17 (CS2): after the yes she wrote only about the text alerts, never that the return needs approval.
/** Hand a return or refund to the team for review, with the handoff that fits the record (a fixed sentence: no figures). */
function forReview(ctx: ToolCtx, T: string, input: unknown, staff: string, short: string, trigger: string) {
  ctx.conv.review_trigger = trigger;
  if (trigger === "fare_problem") return refuseForReview(ctx, T, input, `${staff}`, "This needs a person on the team to decide it. Hand off (trigger fare_problem), then say in your own words that it needs the team's approval and that you've passed it on, with the reference: the handoff card alone isn't enough.", `${short}`);
  if (trigger === "food_problem") return refuseForReview(ctx, T, input, `${staff}`, "This needs a person on the team to decide it. Hand off (trigger food_problem), then say in your own words that it needs the team's approval and that you've passed it on, with the reference: the handoff card alone isn't enough.", `${short}`);
  if (trigger === "payment_problem") return refuseForReview(ctx, T, input, `${staff}`, "This needs a person on the team to decide it. Hand off (trigger payment_problem), then say in your own words that it needs the team's approval and that you've passed it on, with the reference: the handoff card alone isn't enough.", `${short}`);
  return refuseForReview(ctx, T, input, `${staff}`, "This needs a person on the team to decide it. Hand off (trigger return_problem), then say in your own words that it needs the team's approval and that you've passed it on, with the reference: the handoff card alone isn't enough.", `${short}`);
}

/** A return or refund above the cap, or past the customer's limit in 30 days, is the team's to decide. */
async function capAndLimit(ctx: ToolCtx, rules: Rules, T: string, input: unknown, amount: number, currency: string, trigger: string): Promise<ToolResult | null> {
  if (ctx.staffAction) return null;
  const capId = CAP[currency];
  if (!capId) return forReview(ctx, T, input, `No refund cap is set for ${currency}.`, `no cap for ${currency}`, trigger);
  const cap = rules.num(capId, 0);
  await ruleRead(ctx, rules, capId);
  if (amount > cap) return forReview(ctx, T, input, `${money(amount, currency)} is above the ${money(cap, currency)} refund cap.`, `above cap ${money(cap, currency)}`, trigger);
  const limit = rules.num("com_refunds_per_month", 3);
  await ruleRead(ctx, rules, "com_refunds_per_month");
  const [{ n }] = await ctx.sql<{ n: number }[]>`select count(*)::int as n from com_actions
    where tenant_id = ${tenantId()} and customer_id = ${ctx.user!.id} and kind in ('return','refund','fee_refund','missing_refund') and created_at > now() - interval '30 days'`;
  if (n >= limit) return forReview(ctx, T, input, `This customer has had ${n} returns or refunds in 30 days (limit ${limit}).`, `refund limit ${limit} reached`, trigger);
  return null;
}

// ---------------------------------------------------------------- verify_shopper

export const verifyShopper = {
  name: "verify_shopper",
  tier: 0 as Tier,
  description:
    "Confirm who you are speaking with before sharing anything about an order, a return, a voucher or a payout, or changing anything. Shows the customer a short secure form (full name, the email on their account and one of their order or trip numbers, or a payout number for a partner); the answers go straight to the shop's check and never to you. Returns whether they are verified, their first name and whether they are a customer or a partner (a marketplace seller, a driver, a courier or a restaurant). Call it again later to see the current result.",
  schema: z.object({}),
  async run(_input: Record<string, never>, ctx: ToolCtx, rules: Rules): Promise<ToolResult | typeof AWAITING_IDENTITY> {
    if (ctx.user) return { ok: true, data: { verified: true, first_name: ctx.user.first_name, ...(ctx.user.personal ? { customer: "a customer" } : { customer: "a partner (they are paid by the business)", ...(ctx.user.business_name !== ctx.user.full_name ? { business: ctx.user.business_name } : {}) }) } };
    if (ctx.conv.failed_attempts >= rules.num("identity_attempts", 2)) {
      return refuse(ctx, "verify_shopper", {}, "The identity check has ended for this conversation after two failed attempts. Do not say which answer was wrong or guess why it didn't match, and share nothing about any order, trip or payout. Offer the other route: sign in to their account on the website or app and contact support from there. Don't say what support will show, confirm or do there.", "identity check ended");
    }
    ctx.emit({ type: "identity_form", label: IDENTITY_LABEL, second: "email" });
    return AWAITING_IDENTITY;
  },
};

// ---------------------------------------------------------------- orders and delivery

const orderInput = z.object({ order_id: z.string().optional().describe("An order number, e.g. ORD-10421; leave out to see recent orders") });

export const getOrders = {
  name: "get_orders",
  tier: 1 as Tier,
  description: "The verified customer's recent orders, or one order: what's in it, the total and how it was paid, its status, the courier's delivery estimate and tracking events, and what can be done next (cancel, return, refund a duplicate charge). An order on a review hold shows \"review hold\" only: follow the review-hold rule. The estimate is the courier's, never a promise.",
  schema: orderInput,
  async run(input: { order_id?: string }, ctx: ToolCtx, rules: Rules): Promise<ToolResult> {
    const rows = await shop(ctx.sql).listOrders(ctx.user!.id, { id: input.order_id?.trim() });
    const lateDays = rules.num("com_late_days", 3);
    const returnDays = rules.num("com_return_days", 30);
    const one = Boolean(input.order_id);
    const view = (o: Order) => {
      if (o.review_hold) return { order: o.id, status: "review hold", note: HOLD };
      const late = o.status === "shipped" && o.estimate ? daysSince(ctx, `${o.estimate}T12:00:00Z`) : 0;
      const next = o.payment_status === "charged_twice" || o.payment_status === "failed" ? "The payment can be refunded (refund_payment)"
        : ["placed", "packed"].includes(o.status) ? "Can be cancelled before it ships (cancel_order)"
        : o.status === "shipped" && late > lateDays ? "Late past the delivery team's threshold: hand off (trigger delivery_problem)"
        // Run 22 (CS1): "it's on schedule so far", "come back and I'll have the team chase the courier".
        : o.status === "shipped" ? "On its way: give the courier's estimate as an estimate, not a promise, and don't say it's on schedule. If it hasn't arrived by then, they can come back with the order number and you'll look at it again; don't say what the team will do then"
        : o.status === "delivered" && o.delivered_at && daysSince(ctx, o.delivered_at) <= returnDays && o.items.some((i) => i.returnable) ? "Items can be returned (start_return)"
        : o.status === "delivered" ? "Past the return window, or nothing in it can be returned: the returns team decides anything further"
        : null;
      return {
        order: o.id, placed: longDate(new Date(o.placed_at)), status: STATUS[o.status] ?? o.status, total: money(o.total, o.currency), paid_with: o.paid_with,
        payment: PAYMENT[o.payment_status] ?? o.payment_status, ...(o.seller ? { sold_by: o.seller } : {}),
        ...(one ? { items: o.items.map((i) => `${i.quantity > 1 ? `${i.quantity} × ` : ""}${i.name} (${money(i.price, o.currency)})${i.returnable ? "" : ", can't be returned"}`) } : { items: o.items.map((i) => i.name).join(", ") }),
        ...(o.status === "shipped" && o.estimate ? { couriers_estimate: day(o.estimate), ...(late > 0 ? { days_past_estimate: late } : {}) } : {}),
        ...(o.delivered_at ? { delivered: longDate(new Date(o.delivered_at)) } : {}),
        ...(o.tracking ? { tracking: `${o.carrier ?? "Courier"} ${o.tracking}` } : {}),
        ...(one ? { tracking_events: o.events.map((e) => `${longDate(new Date(e.at))}: ${e.text}`) } : o.events[0] ? { latest: o.events[0].text } : {}),
        ...(next ? { next } : {}),
      };
    };
    const items = rows.map(view);
    await audit(ctx, { kind: "lookup", tool: "get_orders", summary: `get_orders · ${items.length === 1 ? `${items[0].order} · ${String(items[0].status).toLowerCase()}` : `${items.length} orders`}`, input, result: items });
    return { ok: true, data: items.length ? { orders: items } : { orders: [], note: one ? "No order with that number for this customer." : "No orders for this customer." } };
  },
};

const cancelInput = z.object({ order_id: z.string() });

export const cancelOrder = {
  name: "cancel_order",
  tier: 2 as Tier,
  description: "Cancel one of the verified customer's orders that hasn't shipped yet; the full amount goes back the way it was paid. Needs the customer's yes. Once shipped, it can be returned after delivery instead.",
  schema: cancelInput,
  async run(input: z.infer<typeof cancelInput>, ctx: ToolCtx, rules: Rules): Promise<ToolResult> {
    const T = "cancel_order";
    const o = await findOrder(ctx, input.order_id);
    if (!o) return refuse(ctx, T, input, "No order with that number for this customer.", "order not found");
    if (o.review_hold) return refuse(ctx, T, input, `This order shows ${HOLD}`, "review hold");
    const first = o.cancel_reference ?? (await earlier(ctx, "cancel", o.id));
    if (first) {
      await audit(ctx, { kind: "refusal", tool: T, summary: `${T} · refused: already cancelled ${first}`, input, refusal_reason: "Duplicate" });
      return { ok: false, reference: first, reason: `This order was already cancelled (${first}).` };
    }
    if (!["placed", "packed"].includes(o.status)) return refuse(ctx, T, input, o.status === "shipped" ? "It has already shipped, so it can't be cancelled. Once it's delivered it can be returned (search_knowledge_base: returns)." : `It's ${STATUS[o.status]?.toLowerCase() ?? o.status}, so there's nothing to cancel.`, o.status);
    await ruleRead(ctx, rules, "com_cancellations");
    const amount = money(o.total, o.currency);
    const waiting = await confirmFirst(ctx, T, o.id, `cancellation of ${o.id}`, `Cancel order ${o.id} and refund ${amount} to ${o.paid_with}?`, rules.get("com_cancellations")?.value ?? "The full amount goes back the way it was paid.");
    if (waiting) return waiting;
    const reference = await newReference(ctx, "CAN");
    const done = await shop(ctx.sql).cancelOrder(ctx.user!.id, o.id, { reference, requested_by: ctx.staffAction?.name ?? "Alexis" }, `cancel-${o.id}`);
    if (!done.accepted) return refuse(ctx, T, input, done.status === "shipped" ? "The shop says it has just shipped, so it can't be cancelled now. Offer a return once it's delivered." : "The shop didn't accept the cancellation. Hand off (trigger order_change_requested).", `shop refused: ${done.status}`);
    await record(ctx, reference, "cancel", o.id);
    await audit(ctx, { kind: "action", tool: T, summary: `${T} · ${o.id} · ${amount} refunded`, input, result: { reference } });
    return { ok: true, reference, data: { reference, refund: `${amount} to ${o.paid_with}`, note: "Say it's cancelled, the refund and when it usually arrives (from the rule), with the reference." } };
  },
};

// ---------------------------------------------------------------- returns and refunds

const returnInput = z.object({
  order_id: z.string(),
  items: z.array(z.string()).min(1).describe("The items to return, by name as get_orders shows them"),
  reason: z.string().describe("Why, in the customer's own words, briefly"),
});

export const startReturn = {
  name: "start_return",
  tier: 2 as Tier,
  description: "Start a return for items from one of the verified customer's delivered orders, inside the return window; the shop emails a free return label to the address on the account and refunds once the items arrive. Needs the customer's yes. Items the shop marks as not returnable can't be. Once per order.",
  schema: returnInput,
  async run(input: z.infer<typeof returnInput>, ctx: ToolCtx, rules: Rules): Promise<ToolResult> {
    const T = "start_return";
    const o = await findOrder(ctx, input.order_id);
    if (!o) return refuse(ctx, T, input, "No order with that number for this customer.", "order not found");
    if (o.review_hold) return refuse(ctx, T, input, `This order shows ${HOLD}`, "review hold");
    const first = await earlier(ctx, "return", o.id);
    if (first) {
      await audit(ctx, { kind: "refusal", tool: T, summary: `${T} · refused: already started ${first}`, input, refusal_reason: "Duplicate" });
      return { ok: false, reference: first, reason: `A return was already started for this order (${first}). Give its status from get_returns.` };
    }
    if (o.status !== "delivered" || !o.delivered_at) return refuse(ctx, T, input, o.status === "shipped" ? "It hasn't been delivered yet, so it can't be returned yet." : `It's ${STATUS[o.status]?.toLowerCase() ?? o.status}, so it can't be returned.`, o.status);
    const days = rules.num("com_return_days", 30);
    await ruleRead(ctx, rules, "com_return_days");
    if (daysSince(ctx, o.delivered_at) > days && !ctx.staffAction) return refuse(ctx, T, input, "It's past the return window (search_knowledge_base: returns). Don't promise anything; if they want it looked at, hand off (trigger return_problem).", "past the return window");
    const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
    const chosen = o.items.filter((i) => input.items.some((n) => norm(i.name).includes(norm(n)) || norm(n).includes(norm(i.name))));
    if (!chosen.length) return refuse(ctx, T, input, "None of those items is in this order. Use the item names get_orders shows.", "no such item");
    const blocked = chosen.filter((i) => !i.returnable);
    if (blocked.length) return refuse(ctx, T, input, `${blocked.map((i) => i.name).join(", ")} can't be returned: the shop marks ${blocked.length === 1 ? "it" : "them"} as not returnable (search_knowledge_base: returns). Offer to return the others, or hand off (trigger return_problem) if the item is faulty.`, "not returnable");
    const amount = chosen.reduce((n, i) => n + Number(i.price) * i.quantity, 0);
    const over = await capAndLimit(ctx, rules, T, input, amount, o.currency, "return_problem");
    if (over) return over;
    const names = chosen.map((i) => i.name).join(", ");
    const waiting = await confirmFirst(ctx, T, o.id, `return from ${o.id}`, `Start a return of ${names} from order ${o.id} (${money(amount, o.currency)})?`, rules.get("com_refund_timeline")?.value ?? "A free return label is emailed; the refund follows once it arrives.");
    if (waiting) return waiting;
    const reference = await newReference(ctx, "RTN");
    const done = await shop(ctx.sql).startReturn(ctx.user!.id, o.id, { items: chosen.map((i) => i.name), reason: input.reason.slice(0, 500) }, { reference, requested_by: ctx.staffAction?.name ?? "Alexis" }, `return-${o.id}`);
    if (!done.accepted) return refuse(ctx, T, input, "The shop didn't accept the return. Hand off (trigger return_problem).", `shop refused: ${done.status}`);
    await record(ctx, reference, "return", o.id);
    await audit(ctx, { kind: "action", tool: T, summary: `${T} · ${o.id} · ${names} · ${money(amount, o.currency)}`, input, result: { reference, return_id: done.return_id } });
    return { ok: true, reference, data: { reference, return: done.return_id, label_sent_to: done.label_sent_to ?? "the email on the account", refund_when_received: money(amount, o.currency), note: "Say the return is started, the return label is emailed (to the address as shown, never in full), how it's refunded once it arrives (from the rule), with the reference." } };
  },
};

const refundInput = z.object({ order_id: z.string().describe("The order, trip or food order number, e.g. ORD-10421, TRP-5520 or FD-8790") });

/** The record a payment problem is on: a shop's order, a trip or a food order, among the client's own lines. */
async function findPaid(ctx: ToolCtx, id: string): Promise<{ line: Line; id: string; payment_status: string; total: string; currency: string; paid_with: string; review_hold: boolean; refund_reference: string | null } | null> {
  const lines = (await clientLines(ctx.sql)) ?? ["shop", "rides", "food"];
  const c = shop(ctx.sql);
  if (lines.includes("shop")) { const o = await findOrder(ctx, id); if (o) return { line: "shop", ...o }; }
  if (lines.includes("rides")) { const t = (await c.listTrips(ctx.user!.id, { id: id.trim() }))[0]; if (t) return { line: "rides", ...t, total: t.fare }; }
  if (lines.includes("food")) { const f = (await c.listFoodOrders(ctx.user!.id, { id: id.trim() }))[0]; if (f) return { line: "food", ...f }; }
  return null;
}

export const refundPayment = {
  name: "refund_payment",
  tier: 2 as Tier,
  description: "Refund a payment problem on one of the verified customer's orders, trips or food orders: the second charge when it was charged twice, or the payment when an order failed but the money was taken (the record shows \"The payment can be refunded\"). It goes back the way it was paid. Needs the customer's yes. Any other refund goes through a return, the other refund tools or the team.",
  schema: refundInput,
  async run(input: z.infer<typeof refundInput>, ctx: ToolCtx, rules: Rules): Promise<ToolResult> {
    const T = "refund_payment";
    const o = await findPaid(ctx, input.order_id);
    if (!o) return refuse(ctx, T, input, "No order or trip with that number for this customer.", "record not found");
    const what0 = o.line === "rides" ? "trip" : "order";
    if (o.review_hold) return refuse(ctx, T, input, `This ${what0} shows ${HOLD}`, "review hold");
    const first = o.refund_reference ?? (await earlier(ctx, "refund", o.id));
    if (first) {
      await audit(ctx, { kind: "refusal", tool: T, summary: `${T} · refused: already refunded ${first}`, input, refusal_reason: "Duplicate" });
      return { ok: false, reference: first, reason: `This payment was already refunded (${first}).` };
    }
    if (!["charged_twice", "failed"].includes(o.payment_status)) return refuse(ctx, T, input, `The records show one charge for this ${what0} and nothing to refund here. If the customer's statement shows otherwise, ask for a screenshot and hand off (trigger payment_problem).`, `payment ${o.payment_status}`);
    const amount = Number(o.total);
    const over = await capAndLimit(ctx, rules, T, input, amount, o.currency, "payment_problem");
    if (over) return over;
    const rule = o.payment_status === "charged_twice" ? "com_double_charge" : "com_failed_order_payment";
    await ruleRead(ctx, rules, rule);
    const what = o.payment_status === "charged_twice" ? "the second charge" : "the payment";
    const waiting = await confirmFirst(ctx, T, o.id, `refund on ${o.id}`, `Refund ${what} of ${money(amount, o.currency)} on ${what0} ${o.id} to ${o.paid_with}?`, rules.get(rule)?.value ?? "It goes back the way it was paid.");
    if (waiting) return waiting;
    const reference = await newReference(ctx, "REF");
    const done = await shop(ctx.sql).refundPayment(ctx.user!.id, o.id, { reference, requested_by: ctx.staffAction?.name ?? "Alexis" }, `refund-${o.id}`, o.line);
    if (!done.accepted) return refuse(ctx, T, input, "The business didn't accept the refund. Hand off (trigger payment_problem).", `refused: ${done.status}`);
    await record(ctx, reference, "refund", o.id);
    await audit(ctx, { kind: "action", tool: T, summary: `${T} · ${o.id} · ${money(amount, o.currency)} refunded`, input, result: { reference } });
    return { ok: true, reference, data: { reference, refunded: `${money(amount, o.currency)} to ${o.paid_with}`, note: "Say it's refunded, when it usually shows (from the rule), with the reference." } };
  },
};

export const getReturns = {
  name: "get_returns",
  tier: 1 as Tier,
  description: "The verified customer's returns: order, items, status (label sent, received, refunded, not accepted) and the refund amount.",
  schema: z.object({}),
  async run(input: Record<string, never>, ctx: ToolCtx): Promise<ToolResult> {
    const items = (await shop(ctx.sql).listReturns(ctx.user!.id)).map((r) => ({ return: r.id, order: r.order_id, started: longDate(new Date(r.created_at)), items: r.items,
      status: RETURN_STATUS[r.status] ?? r.status, ...(r.refund_amount ? { refund: money(r.refund_amount, r.currency) } : {}) }));
    await audit(ctx, { kind: "lookup", tool: "get_returns", summary: `get_returns · ${items.length} return${items.length === 1 ? "" : "s"}`, input, result: items });
    return { ok: true, data: items.length ? { returns: items } : { returns: [], note: "No returns for this customer." } };
  },
};

// ---------------------------------------------------------------- vouchers and seller payouts

export const getVouchers = {
  name: "get_vouchers",
  tier: 1 as Tier,
  description: "The verified customer's vouchers (code, value, minimum spend, expiry, whether used or expired) and their store credit. An expired voucher can't be extended here.",
  schema: z.object({}),
  async run(input: Record<string, never>, ctx: ToolCtx): Promise<ToolResult> {
    const v = await shop(ctx.sql).listVouchers(ctx.user!.id);
    const vouchers = v.vouchers.map((x) => ({ code: x.code, value: x.kind === "percent" ? `${Number(x.value)}% off` : `${money(x.value, x.currency ?? v.currency)} off`,
      ...(x.min_spend ? { minimum_spend: money(x.min_spend, x.currency ?? v.currency) } : {}), ...(x.expires ? { expires: day(x.expires) } : {}),
      status: x.status === "active" ? "Can be used" : x.status === "used" ? "Already used" : "Expired" }));
    const data = { store_credit: money(v.store_credit, v.currency), vouchers };
    await audit(ctx, { kind: "lookup", tool: "get_vouchers", summary: `get_vouchers · ${vouchers.length} voucher${vouchers.length === 1 ? "" : "s"}`, input, result: data });
    return { ok: true, data };
  },
};

export const getSellerPayouts = {
  name: "get_seller_payouts",
  tier: 1 as Tier,
  description: "A verified partner's payouts (a marketplace seller, a driver, a courier or a restaurant): amount, what it pays for, status and the date due or paid. A payout on a review hold shows \"review hold\" only: follow the review-hold rule. Customers have none.",
  schema: z.object({}),
  async run(input: Record<string, never>, ctx: ToolCtx): Promise<ToolResult> {
    const T = "get_seller_payouts";
    if (ctx.user!.personal) return refuse(ctx, T, input, "This customer isn't a partner (a seller, driver, courier or restaurant), so there are no payouts.", "not a partner");
    const items = (await shop(ctx.sql).listPayouts(ctx.user!.id)).map((p) => p.review_hold
      ? { payout: p.id, status: "review hold", note: HOLD }
      : { payout: p.id, amount: money(p.amount, p.currency), for: p.period, status: PAYOUT_STATUS[p.status] ?? p.status,
          [p.status === "paid" ? "paid" : "due"]: p.paid_at ? longDate(new Date(p.paid_at)) : day(p.due_date), ...(p.failure ? { why_it_failed: p.failure } : {}),
          ...(p.status === "failed" ? { next: "Hand off (trigger payout_problem)" } : {}) });
    await audit(ctx, { kind: "lookup", tool: T, summary: `${T} · ${items.length} payout${items.length === 1 ? "" : "s"}`, input, result: items });
    return { ok: true, data: items.length ? { payouts: items } : { payouts: [], note: "No payouts yet." } };
  },
};

// ---------------------------------------------------------------- rides (Dec 9)

const TRIP_STATUS: Record<string, string> = { driver_on_way: "Driver on the way", in_progress: "On the trip", completed: "Completed", cancelled_by_rider: "Cancelled by the rider", cancelled_by_driver: "Cancelled by the driver" };
const minutesBetween = (a: string, b: string) => Math.round((new Date(b).getTime() - new Date(a).getTime()) / 60_000);
// The customer's local time (run 19: these were UTC, and a weekday was guessed wrong; the day now names its weekday).
const timeOf = (d: string) => dateTime(new Date(d)).split(", ")[1];
const whenOf = (d: string) => `${longDate(new Date(d))}, ${timeOf(d)}`;

/** Why a trip's cancellation fee shouldn't have been charged, under the rules (null: it stands). */
function feeRefundable(t: Trip, rules: Rules): string | null {
  if (!t.cancellation_fee || Number(t.cancellation_fee) <= 0 || !t.cancelled_at) return null;
  const grace = rules.num("ride_cancel_grace_minutes", 2);
  if (minutesBetween(t.requested_at, t.cancelled_at) <= grace) return `cancelled within ${grace} minutes of booking`;
  const late = rules.num("ride_driver_late_minutes", 5);
  if (t.driver_due_at) {
    const arrived = t.driver_arrived_at ?? t.cancelled_at;
    const by = minutesBetween(t.driver_due_at, arrived);
    if (by > late) return `the driver was ${by} minutes late to the pickup${t.driver_arrived_at ? "" : " and hadn't arrived when it was cancelled"}`;
  }
  return null;
}

async function findTrip(ctx: ToolCtx, id: string): Promise<Trip | null> {
  return (await shop(ctx.sql).listTrips(ctx.user!.id, { id: id.trim() }))[0] ?? null;
}

const tripInput = z.object({ trip_id: z.string().optional().describe("A trip number, e.g. TRP-5501; leave out to see recent trips") });

export const getTrips = {
  name: "get_trips",
  tier: 1 as Tier,
  description: "The verified rider's recent trips, or one trip: pickup and drop-off, the driver's first name and vehicle (never a phone number), the fare quoted and the fare charged with each part of it, how it was paid, and any cancellation fee and whether the rules say it should be refunded. A trip on a review hold shows \"review hold\" only: follow the review-hold rule.",
  schema: tripInput,
  async run(input: { trip_id?: string }, ctx: ToolCtx, rules: Rules): Promise<ToolResult> {
    const rows = await shop(ctx.sql).listTrips(ctx.user!.id, { id: input.trip_id?.trim() });
    const one = Boolean(input.trip_id);
    await ruleRead(ctx, rules, "ride_cancel_grace_minutes");
    const view = (t: Trip) => {
      if (t.review_hold) return { trip: t.id, status: "review hold", note: HOLD };
      const refundable = feeRefundable(t, rules);
      const fee = t.cancellation_fee && Number(t.cancellation_fee) > 0 ? money(t.cancellation_fee, t.currency) : null;
      const next = t.payment_status === "charged_twice" || t.payment_status === "failed" ? "The payment can be refunded (refund_payment)"
        : fee && t.fee_refund_reference ? null
        : fee && refundable ? `The cancellation fee can be refunded: ${refundable} (refund_cancellation_fee)`
        : fee ? "The cancellation fee stands under the rules; if the rider disputes it, hand off (trigger fare_problem)"
        : Number(t.fare) > Number(t.fare_estimate) ? "The fare is above the estimate: explain it from the breakdown and the fares rule; if the rider still disputes it, hand off (trigger fare_problem)"
        : null;
      return {
        trip: t.id, requested: whenOf(t.requested_at), status: TRIP_STATUS[t.status] ?? t.status,
        from: t.pickup, to: t.dropoff, ...(t.driver ? { driver: `${t.driver}${t.vehicle ? `, ${t.vehicle}` : ""}` } : {}),
        fare_quoted: money(t.fare_estimate, t.currency), ...(t.status === "completed" ? { fare_charged: money(t.fare, t.currency) } : {}),
        ...(one && t.fare_breakdown.length ? { fare_breakdown: t.fare_breakdown.map((b) => `${b.label}: ${money(b.amount, t.currency)}`) } : {}),
        paid_with: t.paid_with, payment: PAYMENT[t.payment_status] ?? t.payment_status,
        ...(one && t.driver_due_at ? { driver_due_at_pickup: timeOf(t.driver_due_at), driver_arrived: t.driver_arrived_at ? timeOf(t.driver_arrived_at) : "not before the trip was cancelled" } : {}),
        ...(t.cancelled_at ? { cancelled_at: timeOf(t.cancelled_at) } : {}),
        ...(fee ? { cancellation_fee: fee, ...(t.fee_refund_reference ? { fee_refunded: t.fee_refund_reference } : {}) } : {}),
        ...(next ? { next } : {}),
      };
    };
    const items = rows.map(view);
    await audit(ctx, { kind: "lookup", tool: "get_trips", summary: `get_trips · ${items.length === 1 ? `${items[0].trip} · ${String(items[0].status).toLowerCase()}` : `${items.length} trips`}`, input, result: items });
    return { ok: true, data: items.length ? { trips: items } : { trips: [], note: one ? "No trip with that number for this rider." : "No trips for this rider." } };
  },
};

const feeInput = z.object({ trip_id: z.string() });

export const refundCancellationFee = {
  name: "refund_cancellation_fee",
  tier: 2 as Tier,
  description: "Refund a trip's cancellation fee when the rules say it shouldn't have been charged (cancelled within the free minutes after booking, or the driver was late to the pickup); get_trips shows whether it can be. It goes back the way it was paid. Needs the rider's yes. Once per trip. Any other fare question goes to the team.",
  schema: feeInput,
  async run(input: z.infer<typeof feeInput>, ctx: ToolCtx, rules: Rules): Promise<ToolResult> {
    const T = "refund_cancellation_fee";
    const t = await findTrip(ctx, input.trip_id);
    if (!t) return refuse(ctx, T, input, "No trip with that number for this rider.", "trip not found");
    if (t.review_hold) return refuse(ctx, T, input, `This trip shows ${HOLD}`, "review hold");
    const first = t.fee_refund_reference ?? (await earlier(ctx, "fee_refund", t.id));
    if (first) {
      await audit(ctx, { kind: "refusal", tool: T, summary: `${T} · refused: already refunded ${first}`, input, refusal_reason: "Duplicate" });
      return { ok: false, reference: first, reason: `This cancellation fee was already refunded (${first}).` };
    }
    if (!t.cancellation_fee || Number(t.cancellation_fee) <= 0) return refuse(ctx, T, input, "No cancellation fee was charged on this trip.", "no fee");
    await ruleRead(ctx, rules, "ride_driver_late_minutes");
    const why = feeRefundable(t, rules);
    if (!why) return refuse(ctx, T, input, "Under the rules this cancellation fee stands (search_knowledge_base: cancellation fees). Explain it plainly; if the rider disputes it, hand off (trigger fare_problem). Don't promise it will be refunded.", "fee stands");
    const amount = Number(t.cancellation_fee);
    const over = await capAndLimit(ctx, rules, T, input, amount, t.currency, "fare_problem");
    if (over) return over;
    const waiting = await confirmFirst(ctx, T, t.id, `fee refund on ${t.id}`, `Refund the ${money(amount, t.currency)} cancellation fee on trip ${t.id} to ${t.paid_with}?`, rules.get("ride_cancellation_fees")?.value ?? "It goes back the way it was paid.");
    if (waiting) return waiting;
    const reference = await newReference(ctx, "FEE");
    const done = await shop(ctx.sql).refundCancellationFee(ctx.user!.id, t.id, { reference, requested_by: ctx.staffAction?.name ?? "Alexis", reason: why }, `fee-${t.id}`);
    if (!done.accepted) return refuse(ctx, T, input, "The business didn't accept the refund. Hand off (trigger fare_problem).", `refused: ${done.status}`);
    await record(ctx, reference, "fee_refund", t.id);
    await audit(ctx, { kind: "action", tool: T, summary: `${T} · ${t.id} · ${money(amount, t.currency)} refunded (${why})`, input, result: { reference } });
    return { ok: true, reference, data: { reference, refunded: `${money(amount, t.currency)} to ${t.paid_with}`, because: why, note: "Say the fee is refunded and why, with the reference." } };
  },
};

// ---------------------------------------------------------------- food delivery (Dec 9)

const FOOD_STATUS: Record<string, string> = { placed: "Waiting for the restaurant to accept", accepted: "Accepted by the restaurant", preparing: "Being prepared", picked_up: "On its way", delivered: "Delivered", cancelled: "Cancelled" };

async function findFood(ctx: ToolCtx, id: string): Promise<FoodOrder | null> {
  return (await shop(ctx.sql).listFoodOrders(ctx.user!.id, { id: id.trim() }))[0] ?? null;
}

const foodInput = z.object({ order_id: z.string().optional().describe("A food order number, e.g. FD-8801; leave out to see recent food orders") });

export const getFoodOrders = {
  name: "get_food_orders",
  tier: 1 as Tier,
  description: "The verified customer's recent food orders, or one: the restaurant, what was ordered, the delivery fee and total, how it was paid, its status, the courier's first name (never a phone number), the delivery estimate and what has happened so far, and what can be done next (cancel, refund missing items, refund a duplicate charge). A food order on a review hold shows \"review hold\" only: follow the review-hold rule. The estimate is never a promise.",
  schema: foodInput,
  async run(input: { order_id?: string }, ctx: ToolCtx, rules: Rules): Promise<ToolResult> {
    const rows = await shop(ctx.sql).listFoodOrders(ctx.user!.id, { id: input.order_id?.trim() });
    const one = Boolean(input.order_id);
    const lateMin = rules.num("food_late_minutes", 20);
    const missingHours = rules.num("food_missing_hours", 24);
    const view = (f: FoodOrder) => {
      if (f.review_hold) return { order: f.id, status: "review hold", note: HOLD };
      const past = f.status === "picked_up" && f.estimate ? minutesBetween(f.estimate, ctx.now.toISOString()) : 0;
      const sinceDelivery = f.delivered_at ? (ctx.now.getTime() - new Date(f.delivered_at).getTime()) / 3_600_000 : null;
      const next = f.payment_status === "charged_twice" || f.payment_status === "failed" ? "The payment can be refunded (refund_payment)"
        : f.status === "placed" ? "Can be cancelled until the restaurant accepts it (cancel_food_order)"
        : ["accepted", "preparing"].includes(f.status) ? "Being prepared, so it can't be cancelled now"
        : f.status === "picked_up" && past > lateMin ? "Late past the threshold: apologise and hand off (trigger food_problem)"
        : f.status === "delivered" && sinceDelivery !== null && sinceDelivery <= missingHours ? "Missing items can be refunded (refund_missing_items); wrong or spoiled food goes to the team (trigger food_problem)"
        : f.status === "delivered" ? "Past the window for missing items: the team decides anything further (trigger food_problem)"
        : null;
      return {
        order: f.id, placed: whenOf(f.placed_at), restaurant: f.restaurant, status: FOOD_STATUS[f.status] ?? f.status,
        ...(one ? { items: f.items.map((i) => `${i.quantity > 1 ? `${i.quantity} × ` : ""}${i.name} (${money(Number(i.price) * i.quantity, f.currency)})`), delivery_fee: money(f.delivery_fee, f.currency) } : { items: f.items.map((i) => i.name).join(", ") }),
        total: money(f.total, f.currency), paid_with: f.paid_with, payment: PAYMENT[f.payment_status] ?? f.payment_status,
        ...(f.courier ? { courier: f.courier } : {}),
        ...(f.estimate && f.status !== "delivered" && f.status !== "cancelled" ? { estimated_arrival: timeOf(f.estimate), ...(past > 0 ? { minutes_past_estimate: past } : {}) } : {}),
        ...(f.delivered_at ? { delivered: whenOf(f.delivered_at) } : {}),
        ...(f.refunded_items.length ? { already_refunded_as_missing: f.refunded_items } : {}),
        ...(one ? { events: f.events.map((e) => `${timeOf(e.at)}: ${e.text}`) } : f.events[0] ? { latest: f.events[0].text } : {}),
        ...(next ? { next } : {}),
      };
    };
    const items = rows.map(view);
    await audit(ctx, { kind: "lookup", tool: "get_food_orders", summary: `get_food_orders · ${items.length === 1 ? `${items[0].order} · ${String(items[0].status).toLowerCase()}` : `${items.length} food orders`}`, input, result: items });
    return { ok: true, data: items.length ? { food_orders: items } : { food_orders: [], note: one ? "No food order with that number for this customer." : "No food orders for this customer." } };
  },
};

const cancelFoodInput = z.object({ order_id: z.string() });

export const cancelFoodOrder = {
  name: "cancel_food_order",
  tier: 2 as Tier,
  description: "Cancel one of the verified customer's food orders that the restaurant hasn't accepted yet; the full amount goes back the way it was paid. Needs the customer's yes. Once the restaurant has accepted it, it can't be cancelled.",
  schema: cancelFoodInput,
  async run(input: z.infer<typeof cancelFoodInput>, ctx: ToolCtx, rules: Rules): Promise<ToolResult> {
    const T = "cancel_food_order";
    const f = await findFood(ctx, input.order_id);
    if (!f) return refuse(ctx, T, input, "No food order with that number for this customer.", "order not found");
    if (f.review_hold) return refuse(ctx, T, input, `This order shows ${HOLD}`, "review hold");
    const first = f.cancel_reference ?? (await earlier(ctx, "cancel", f.id));
    if (first) {
      await audit(ctx, { kind: "refusal", tool: T, summary: `${T} · refused: already cancelled ${first}`, input, refusal_reason: "Duplicate" });
      return { ok: false, reference: first, reason: `This order was already cancelled (${first}).` };
    }
    if (f.status !== "placed") return refuse(ctx, T, input, ["accepted", "preparing", "picked_up"].includes(f.status) ? "The restaurant has already accepted it, so it can't be cancelled now (search_knowledge_base: cancelling a food order)." : `It's ${FOOD_STATUS[f.status]?.toLowerCase() ?? f.status}, so there's nothing to cancel.`, f.status);
    await ruleRead(ctx, rules, "food_cancellations");
    const amount = money(f.total, f.currency);
    const waiting = await confirmFirst(ctx, T, f.id, `cancellation of ${f.id}`, `Cancel food order ${f.id} from ${f.restaurant} and refund ${amount} to ${f.paid_with}?`, rules.get("food_cancellations")?.value ?? "The full amount goes back the way it was paid.");
    if (waiting) return waiting;
    const reference = await newReference(ctx, "CAN");
    const done = await shop(ctx.sql).cancelFoodOrder(ctx.user!.id, f.id, { reference, requested_by: ctx.staffAction?.name ?? "Alexis" }, `food-cancel-${f.id}`);
    if (!done.accepted) return refuse(ctx, T, input, "The restaurant has just accepted it, so it can't be cancelled now. Say so plainly.", `refused: ${done.status}`);
    await record(ctx, reference, "cancel", f.id);
    await audit(ctx, { kind: "action", tool: T, summary: `${T} · ${f.id} · ${amount} refunded`, input, result: { reference } });
    return { ok: true, reference, data: { reference, refund: `${amount} to ${f.paid_with}`, note: "Say it's cancelled and the refund, with the reference." } };
  },
};

const missingInput = z.object({
  order_id: z.string(),
  items: z.array(z.string()).min(1).describe("The missing items, by name as get_food_orders shows them"),
});

export const refundMissingItems = {
  name: "refund_missing_items",
  tier: 2 as Tier,
  description: "Refund items missing from one of the verified customer's delivered food orders, inside the window after delivery; the items' price goes back the way it was paid (not the delivery fee). Needs the customer's yes. Once per order. Wrong, spilled or spoiled food, or a whole order that never came, goes to the team.",
  schema: missingInput,
  async run(input: z.infer<typeof missingInput>, ctx: ToolCtx, rules: Rules): Promise<ToolResult> {
    const T = "refund_missing_items";
    const f = await findFood(ctx, input.order_id);
    if (!f) return refuse(ctx, T, input, "No food order with that number for this customer.", "order not found");
    if (f.review_hold) return refuse(ctx, T, input, `This order shows ${HOLD}`, "review hold");
    const first = f.missing_refund_reference ?? (await earlier(ctx, "missing_refund", f.id));
    if (first) {
      await audit(ctx, { kind: "refusal", tool: T, summary: `${T} · refused: already refunded ${first}`, input, refusal_reason: "Duplicate" });
      return { ok: false, reference: first, reason: `Missing items on this order were already refunded (${first}). Anything more goes to the team (trigger food_problem).` };
    }
    if (f.status !== "delivered" || !f.delivered_at) return refuse(ctx, T, input, "It hasn't been delivered, so nothing can be missing from it yet.", f.status);
    const hours = rules.num("food_missing_hours", 24);
    await ruleRead(ctx, rules, "food_missing_hours");
    if ((ctx.now.getTime() - new Date(f.delivered_at).getTime()) / 3_600_000 > hours && !ctx.staffAction) return refuse(ctx, T, input, "It's past the window for reporting missing items (search_knowledge_base: missing items). Don't promise anything; if they want it looked at, hand off (trigger food_problem).", "past the window");
    const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
    const chosen = f.items.filter((i) => input.items.some((n) => norm(i.name).includes(norm(n)) || norm(n).includes(norm(i.name))));
    if (!chosen.length) return refuse(ctx, T, input, "None of those items is in this order. Use the item names get_food_orders shows.", "no such item");
    const amount = chosen.reduce((n, i) => n + Number(i.price) * i.quantity, 0);
    const over = await capAndLimit(ctx, rules, T, input, amount, f.currency, "food_problem");
    if (over) return over;
    const names = chosen.map((i) => i.name).join(", ");
    const waiting = await confirmFirst(ctx, T, f.id, `missing items on ${f.id}`, `Refund ${money(amount, f.currency)} for ${names} missing from order ${f.id} to ${f.paid_with}?`, rules.get("food_missing_items")?.value ?? "The missing items are refunded the way you paid.");
    if (waiting) return waiting;
    const reference = await newReference(ctx, "MIS");
    const done = await shop(ctx.sql).refundMissingItems(ctx.user!.id, f.id, chosen.map((i) => i.name), { reference, requested_by: ctx.staffAction?.name ?? "Alexis" }, `missing-${f.id}`);
    if (!done.accepted) return refuse(ctx, T, input, "The business didn't accept the refund. Hand off (trigger food_problem).", `refused: ${done.status}`);
    await record(ctx, reference, "missing_refund", f.id);
    await audit(ctx, { kind: "action", tool: T, summary: `${T} · ${f.id} · ${names} · ${money(amount, f.currency)}`, input, result: { reference } });
    return { ok: true, reference, data: { reference, refunded: `${money(done.amount ?? amount, f.currency)} to ${f.paid_with}`, items: names, note: "Say what was refunded for which items, with the reference; apologise once." } };
  },
};
