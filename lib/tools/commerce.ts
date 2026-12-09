import { z } from "zod";
import { AWAITING_IDENTITY, audit, confirmFirst, refuse, refuseForReview, ruleRead, type Tier, type ToolCtx, type ToolResult } from "../toolkit.ts";
import type { Rules } from "../rules.ts";
import { money } from "../format.ts";
import { dayMonthYear } from "../time.ts";
import { shop } from "../commerce/index.ts";
import type { Order } from "../commerce/contract.ts";
import { tenantId } from "../tenant.ts";

// The online commerce pack's tools (Dec 5, docs/EXPANSION.md Part C step 3). Every record comes from the client's Commerce
// Connector (lib/commerce/) for the verified customer; actions are recorded in com_actions (Orkestra's own record). Checks run
// in DEMO-SPEC's order: switched on, identity, the record is theirs, review hold, not already done, cap, per-customer limit,
// the customer's yes. Changing a delivery address, a refund outside these cases and lifting a payout hold go to the team.

const HOLD = "review hold: no reason is available to you; follow the review-hold rule and hand off.";
const STATUS: Record<string, string> = { placed: "Placed", packed: "Being packed", shipped: "On its way", delivered: "Delivered", cancelled: "Cancelled", returned: "Returned" };
const PAYMENT: Record<string, string> = { paid: "Paid", charged_twice: "Charged twice", refunded: "Refunded", failed: "The order failed but the payment was taken" };
const RETURN_STATUS: Record<string, string> = { requested: "Requested", label_sent: "Return label sent", received: "Received at the warehouse", refunded: "Refunded", rejected: "Not accepted" };
const PAYOUT_STATUS: Record<string, string> = { scheduled: "Scheduled", processing: "Being paid", paid: "Paid", failed: "Failed" };
const CAP: Record<string, string> = { ZAR: "com_refund_cap_zar", NGN: "com_refund_cap_ngn", KES: "com_refund_cap_kes", USD: "com_refund_cap_usd", GBP: "com_refund_cap_gbp", EUR: "com_refund_cap_eur" };
const day = (d: string) => dayMonthYear(new Date(`${d}T12:00:00Z`));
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

/** A return or refund above the cap, or past the customer's limit in 30 days, is the team's to decide. */
async function capAndLimit(ctx: ToolCtx, rules: Rules, T: string, input: unknown, amount: number, currency: string): Promise<ToolResult | null> {
  if (ctx.staffAction) return null;
  const capId = CAP[currency];
  if (!capId) return refuseForReview(ctx, T, input, `No refund cap is set for ${currency}.`, "This needs a person on the team to decide it. Hand off (trigger return_problem for a return, payment_problem for a refund).", `no cap for ${currency}`);
  const cap = rules.num(capId, 0);
  await ruleRead(ctx, rules, capId);
  if (amount > cap) return refuseForReview(ctx, T, input, `${money(amount, currency)} is above the ${money(cap, currency)} refund cap.`, "This needs a person on the team to decide it. Hand off (trigger return_problem for a return, payment_problem for a refund).", `above cap ${money(cap, currency)}`);
  const limit = rules.num("com_refunds_per_month", 3);
  await ruleRead(ctx, rules, "com_refunds_per_month");
  const [{ n }] = await ctx.sql<{ n: number }[]>`select count(*)::int as n from com_actions
    where tenant_id = ${tenantId()} and customer_id = ${ctx.user!.id} and kind in ('return','refund') and created_at > now() - interval '30 days'`;
  if (n >= limit) return refuseForReview(ctx, T, input, `This customer has had ${n} returns or refunds in 30 days (limit ${limit}).`, "This needs a person on the team to decide it. Hand off (trigger return_problem for a return, payment_problem for a refund).", `refund limit ${limit} reached`);
  return null;
}

// ---------------------------------------------------------------- verify_shopper

export const verifyShopper = {
  name: "verify_shopper",
  tier: 0 as Tier,
  description:
    "Confirm who you are speaking with before sharing anything about an order, a return, a voucher or a payout, or changing anything. Shows the customer a short secure form (full name, the email on their account and one of their order numbers, or a payout number for a seller); the answers go straight to the shop's check and never to you. Returns whether they are verified, their first name and whether they are a shopper or a marketplace seller. Call it again later to see the current result.",
  schema: z.object({}),
  async run(_input: Record<string, never>, ctx: ToolCtx, rules: Rules): Promise<ToolResult | typeof AWAITING_IDENTITY> {
    if (ctx.user) return { ok: true, data: { verified: true, first_name: ctx.user.first_name, ...(ctx.user.personal ? { customer: "a shopper" } : { customer: "a marketplace seller", store: ctx.user.business_name }) } };
    if (ctx.conv.failed_attempts >= rules.num("identity_attempts", 2)) {
      return refuse(ctx, "verify_shopper", {}, "The identity check has ended for this conversation after two failed attempts. Do not say which answer was wrong or guess why it didn't match, and share nothing about any order. Offer the other route: sign in to their account on the shop's website or app and contact support from there. Don't say what support will show, confirm or do there.", "identity check ended");
    }
    ctx.emit({ type: "identity_form", label: "One of your order numbers (or, for a seller, a payout number)", second: "email" });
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
        : o.status === "delivered" && o.delivered_at && daysSince(ctx, o.delivered_at) <= returnDays && o.items.some((i) => i.returnable) ? "Items can be returned (start_return)"
        : o.status === "delivered" ? "Past the return window, or nothing in it can be returned: the returns team decides anything further"
        : null;
      return {
        order: o.id, placed: dayMonthYear(new Date(o.placed_at)), status: STATUS[o.status] ?? o.status, total: money(o.total, o.currency), paid_with: o.paid_with,
        payment: PAYMENT[o.payment_status] ?? o.payment_status, ...(o.seller ? { sold_by: o.seller } : {}),
        ...(one ? { items: o.items.map((i) => `${i.quantity > 1 ? `${i.quantity} × ` : ""}${i.name} (${money(i.price, o.currency)})${i.returnable ? "" : ", can't be returned"}`) } : { items: o.items.map((i) => i.name).join(", ") }),
        ...(o.status === "shipped" && o.estimate ? { couriers_estimate: day(o.estimate), ...(late > 0 ? { days_past_estimate: late } : {}) } : {}),
        ...(o.delivered_at ? { delivered: dayMonthYear(new Date(o.delivered_at)) } : {}),
        ...(o.tracking ? { tracking: `${o.carrier ?? "Courier"} ${o.tracking}` } : {}),
        ...(one ? { tracking_events: o.events.map((e) => `${dayMonthYear(new Date(e.at))}: ${e.text}`) } : o.events[0] ? { latest: o.events[0].text } : {}),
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
    const over = await capAndLimit(ctx, rules, T, input, amount, o.currency);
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

const refundInput = z.object({ order_id: z.string() });

export const refundPayment = {
  name: "refund_payment",
  tier: 2 as Tier,
  description: "Refund a payment problem on one of the verified customer's orders: the second charge when an order was charged twice, or the payment when the order failed but the money was taken (the order shows \"The payment can be refunded\"). It goes back the way it was paid. Needs the customer's yes. Any other refund goes through a return or the team.",
  schema: refundInput,
  async run(input: z.infer<typeof refundInput>, ctx: ToolCtx, rules: Rules): Promise<ToolResult> {
    const T = "refund_payment";
    const o = await findOrder(ctx, input.order_id);
    if (!o) return refuse(ctx, T, input, "No order with that number for this customer.", "order not found");
    if (o.review_hold) return refuse(ctx, T, input, `This order shows ${HOLD}`, "review hold");
    const first = o.refund_reference ?? (await earlier(ctx, "refund", o.id));
    if (first) {
      await audit(ctx, { kind: "refusal", tool: T, summary: `${T} · refused: already refunded ${first}`, input, refusal_reason: "Duplicate" });
      return { ok: false, reference: first, reason: `This payment was already refunded (${first}).` };
    }
    if (!["charged_twice", "failed"].includes(o.payment_status)) return refuse(ctx, T, input, "The shop's records show one charge for this order and nothing to refund here. If the customer's statement shows otherwise, ask for a screenshot and hand off (trigger payment_problem).", `payment ${o.payment_status}`);
    const amount = Number(o.total);
    const over = await capAndLimit(ctx, rules, T, input, amount, o.currency);
    if (over) return over;
    const rule = o.payment_status === "charged_twice" ? "com_double_charge" : "com_failed_order_payment";
    await ruleRead(ctx, rules, rule);
    const what = o.payment_status === "charged_twice" ? "the second charge" : "the payment";
    const waiting = await confirmFirst(ctx, T, o.id, `refund on ${o.id}`, `Refund ${what} of ${money(amount, o.currency)} on order ${o.id} to ${o.paid_with}?`, rules.get(rule)?.value ?? "It goes back the way it was paid.");
    if (waiting) return waiting;
    const reference = await newReference(ctx, "REF");
    const done = await shop(ctx.sql).refundPayment(ctx.user!.id, o.id, { reference, requested_by: ctx.staffAction?.name ?? "Alexis" }, `refund-${o.id}`);
    if (!done.accepted) return refuse(ctx, T, input, "The shop didn't accept the refund. Hand off (trigger payment_problem).", `shop refused: ${done.status}`);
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
    const items = (await shop(ctx.sql).listReturns(ctx.user!.id)).map((r) => ({ return: r.id, order: r.order_id, started: dayMonthYear(new Date(r.created_at)), items: r.items,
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
  description: "A verified marketplace seller's payouts: amount, what it pays for, status and the date due or paid. A payout on a review hold shows \"review hold\" only: follow the review-hold rule. Shoppers have none.",
  schema: z.object({}),
  async run(input: Record<string, never>, ctx: ToolCtx): Promise<ToolResult> {
    const T = "get_seller_payouts";
    if (ctx.user!.personal) return refuse(ctx, T, input, "This customer isn't a marketplace seller, so there are no payouts.", "not a seller");
    const items = (await shop(ctx.sql).listPayouts(ctx.user!.id)).map((p) => p.review_hold
      ? { payout: p.id, status: "review hold", note: HOLD }
      : { payout: p.id, amount: money(p.amount, p.currency), for: p.period, status: PAYOUT_STATUS[p.status] ?? p.status,
          [p.status === "paid" ? "paid" : "due"]: p.paid_at ? dayMonthYear(new Date(p.paid_at)) : day(p.due_date), ...(p.failure ? { why_it_failed: p.failure } : {}),
          ...(p.status === "failed" ? { next: "Hand off (trigger payout_problem)" } : {}) });
    await audit(ctx, { kind: "lookup", tool: T, summary: `${T} · ${items.length} payout${items.length === 1 ? "" : "s"}`, input, result: items });
    return { ok: true, data: items.length ? { payouts: items } : { payouts: [], note: "No payouts yet." } };
  },
};
