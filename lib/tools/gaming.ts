import { z } from "zod";
import { AWAITING_IDENTITY, audit, confirmFirst, refuse, refuseForReview, ruleRead, type Tier, type ToolCtx, type ToolResult } from "../toolkit.ts";
import type { Rules } from "../rules.ts";
import { money } from "../format.ts";
import { dayMonthYear } from "../time.ts";
import { operator } from "../gaming/index.ts";
import type { Player, Transaction } from "../gaming/contract.ts";
import { tenantId } from "../tenant.ts";

// The gaming and prediction markets pack's tools (Dec 5, docs/EXPANSION.md Part C step 3). Every record comes from the
// client's Gaming Connector (lib/gaming/) for the verified player; actions are recorded in gam_actions (Orkestra's own
// record). Checks run in DEMO-SPEC's order: switched on, identity, the record is theirs, review hold, not already done, cap,
// per-player limit, the player's yes. Responsible-play requests that only tighten (a lower deposit limit, a break) are acted
// on without argument; raising a limit, ending a break early, a deposit refund and a disputed settlement go to the team.

const HOLD = "review hold: no reason is available to you; follow the review-hold rule and hand off.";
const TX_STATUS: Record<string, string> = { pending: "Pending", processing: "Processing", successful: "Successful", failed: "Failed", reversed: "Reversed" };
const VERIFICATION: Record<string, string> = { incomplete: "Not complete", pending: "Being checked", approved: "Verified", failed: "Not accepted", blocked: "Blocked" };
const BET_STATUS: Record<string, string> = { open: "Open", won: "Won", lost: "Lost", void: "Void: stake returned", cashed_out: "Cashed out" };
const MARKET_STATUS: Record<string, string> = { open: "Open", awaiting_result: "Waiting for the official result", settled: "Settled", void: "Void" };
const BONUS_STATUS: Record<string, string> = { active: "Active", completed: "Wagering complete", expired: "Expired", forfeited: "Forfeited" };
const CAP: Record<string, string> = { KES: "gam_withdrawal_cap_kes", NGN: "gam_withdrawal_cap_ngn", ZAR: "gam_withdrawal_cap_zar", USD: "gam_withdrawal_cap_usd", GBP: "gam_withdrawal_cap_gbp", EUR: "gam_withdrawal_cap_eur" };
const day = (iso: string) => dayMonthYear(new Date(iso));
const hoursSince = (ctx: ToolCtx, at: string) => (ctx.now.getTime() - new Date(at).getTime()) / 3_600_000;

async function newReference(ctx: ToolCtx, prefix: string) {
  const [{ seq }] = await ctx.sql<{ seq: string }[]>`select nextval('gam_action_seq')::text as seq`;
  return `${prefix}-${seq}`;
}

async function record(ctx: ToolCtx, reference: string, kind: string, recordId: string) {
  await ctx.sql`insert into gam_actions (tenant_id, reference, kind, record_id, player_id, conversation_id)
    values (${tenantId()}, ${reference}, ${kind}, ${recordId}, ${ctx.user!.id}, ${ctx.conv.id})`;
}

async function earlier(ctx: ToolCtx, kind: string, recordId: string) {
  const [r] = await ctx.sql<{ reference: string }[]>`select reference from gam_actions
    where tenant_id = ${tenantId()} and kind = ${kind} and record_id = ${recordId} order by created_at desc limit 1`;
  return r?.reference ?? null;
}

const thePlayer = async (ctx: ToolCtx): Promise<Player | null> => operator(ctx.sql).getPlayer(ctx.user!.id);

// ---------------------------------------------------------------- verify_player

export const verifyPlayer = {
  name: "verify_player",
  tier: 0 as Tier,
  description:
    "Confirm who you are speaking with before sharing anything about a player's account, balance, deposits, withdrawals, bets or bonuses, or changing anything. Shows the player a short secure form (full name, date of birth and their account number); the answers go straight to the operator's check and never to you. Returns whether they are verified and their first name. Call it again later to see the current result.",
  schema: z.object({}),
  async run(_input: Record<string, never>, ctx: ToolCtx, rules: Rules): Promise<ToolResult | typeof AWAITING_IDENTITY> {
    if (ctx.user) return { ok: true, data: { verified: true, first_name: ctx.user.first_name } };
    if (ctx.conv.failed_attempts >= rules.num("identity_attempts", 2)) {
      return refuse(ctx, "verify_player", {}, "The identity check has ended for this conversation after two failed attempts. Do not say which answer was wrong or guess why it didn't match, and share nothing about the account. Offer the other route: sign in to their account in the app or on the website and contact support from there.", "identity check ended");
    }
    ctx.emit({ type: "identity_form", label: "Your account number (in the app under Account)" });
    return AWAITING_IDENTITY;
  },
};

// ---------------------------------------------------------------- the account

export const getPlayerAccount = {
  name: "get_player_account",
  tier: 1 as Tier,
  description: "The verified player's account: balance and bonus balance, whether their account is verified (and what is still needed), their deposit limits (and any increase waiting out its delay), and any break they chose (cooling off or self-exclusion) with its end date. An account on a review hold shows \"review hold\" only: follow the review-hold rule.",
  schema: z.object({}),
  async run(input: Record<string, never>, ctx: ToolCtx): Promise<ToolResult> {
    const T = "get_player_account";
    const p = await thePlayer(ctx);
    if (!p) return refuse(ctx, T, input, "The operator has no account for this player. Hand off (trigger player_verification).", "no account");
    const limit = (v: string | null) => (v == null ? "None set" : money(v, p.currency));
    const data = p.review_hold ? { account: p.id, status: "review hold", note: HOLD } : {
      account: p.id, balance: money(p.balance, p.currency), bonus_balance: money(p.bonus_balance, p.currency),
      verification: VERIFICATION[p.verification] ?? p.verification, ...(p.verification_needed ? { still_needed: p.verification_needed } : {}),
      deposit_limits: { daily: limit(p.deposit_limits.daily), weekly: limit(p.deposit_limits.weekly), monthly: limit(p.deposit_limits.monthly) },
      ...(p.pending_increase ? { increase_waiting: `${p.pending_increase.period} limit to ${money(p.pending_increase.amount, p.currency)} from ${day(p.pending_increase.effective_at)}` } : {}),
      ...(p.break ? { on_a_break: `${p.break.kind === "self_exclusion" ? "Self-exclusion" : "Cooling-off break"} until ${day(p.break.until)}: play and deposits are closed, withdrawals stay open. It can't be ended early.` } : {}),
    };
    await audit(ctx, { kind: "lookup", tool: T, summary: `${T} · ${p.review_hold ? "review hold" : `${VERIFICATION[p.verification] ?? p.verification}${p.break ? " · on a break" : ""}`}`, input, result: data });
    return { ok: true, data };
  },
};

// ---------------------------------------------------------------- deposits and withdrawals

const txInput = z.object({ transaction_id: z.string().optional().describe("A deposit or withdrawal reference, e.g. W-5512; leave out to see recent ones") });

export const getPlayerTransactions = {
  name: "get_player_transactions",
  tier: 1 as Tier,
  description: "The verified player's recent deposits and withdrawals, or one: amount, how (in words), status, when, why one failed, and what can be done next. One on a review hold shows \"review hold\" only: follow the review-hold rule.",
  schema: txInput,
  async run(input: { transaction_id?: string }, ctx: ToolCtx, rules: Rules): Promise<ToolResult> {
    const rows = await operator(ctx.sql).listTransactions(ctx.user!.id, { id: input.transaction_id?.trim() });
    const hours = rules.num("gam_withdrawal_hours", 24);
    // A failed withdrawal above the cap (or in a currency without one) needs the team to send it again (Dec 11, gaming eval run:
    // "can be sent again" on every failed one had her offer to resend one she couldn't). The figure stays out of her answer.
    const failed = rows.filter((t) => t.kind === "withdrawal" && t.status === "failed" && !t.retry_reference && !t.review_hold);
    for (const id of new Set(failed.map((t) => CAP[t.currency]).filter(Boolean))) await ruleRead(ctx, rules, id!);
    const needsTeam = (t: Transaction) => { const id = CAP[t.currency]; return !id || Number(t.amount) > rules.num(id, 0); };
    const view = (t: Transaction) => {
      if (t.review_hold) return { reference: t.id, type: t.kind, status: "review hold", note: HOLD };
      const waiting = ["pending", "processing"].includes(t.status) ? hoursSince(ctx, t.created_at) : 0;
      const next = t.kind === "withdrawal" && t.status === "failed" && !t.retry_reference
        ? needsTeam(t) ? "A person on the team needs to send this one again: don't offer to send it yourself; hand off (trigger withdrawal_problem)" : "Can be sent again to the same method (retry_withdrawal)"
        : t.kind === "withdrawal" && waiting > hours ? "Taking longer than usual: hand off (trigger withdrawal_problem)"
        : t.kind === "deposit" && t.status === "failed" && t.money_taken ? "The money was taken but not credited: hand off (trigger deposit_problem)"
        : null;
      return {
        reference: t.id, type: t.kind, amount: money(t.amount, t.currency), method: t.method, status: TX_STATUS[t.status] ?? t.status,
        made: dayMonthYear(new Date(t.created_at)), ...(t.completed_at ? { completed: dayMonthYear(new Date(t.completed_at)) } : {}),
        ...(waiting > 0 ? { hours_waiting: Math.floor(waiting) } : {}), ...(t.failure ? { why: t.failure } : {}),
        ...(t.retry_reference ? { sent_again: t.retry_reference } : {}), ...(next ? { next } : {}),
      };
    };
    const items = rows.map(view);
    await audit(ctx, { kind: "lookup", tool: "get_player_transactions", summary: `get_player_transactions · ${items.length === 1 ? `${items[0].reference} · ${String(items[0].status).toLowerCase()}` : `${items.length} transactions`}`, input, result: items });
    return { ok: true, data: items.length ? { transactions: items } : { transactions: [], note: input.transaction_id ? "No deposit or withdrawal with that reference for this player." : "No deposits or withdrawals yet." } };
  },
};

const retryInput = z.object({ transaction_id: z.string() });

export const retryWithdrawal = {
  name: "retry_withdrawal",
  tier: 2 as Tier,
  description: "Send one of the verified player's failed withdrawals again, to the same payment method in their name (once the reason it failed is fixed, such as a mobile money daily limit resetting). Needs the player's yes. The account must be verified. Once per withdrawal.",
  schema: retryInput,
  async run(input: z.infer<typeof retryInput>, ctx: ToolCtx, rules: Rules): Promise<ToolResult> {
    const T = "retry_withdrawal";
    const [w] = await operator(ctx.sql).listTransactions(ctx.user!.id, { id: input.transaction_id.trim() });
    if (!w || w.kind !== "withdrawal") return refuse(ctx, T, input, "No withdrawal with that reference for this player.", "withdrawal not found");
    if (w.review_hold) return refuse(ctx, T, input, `This withdrawal shows ${HOLD}`, "review hold");
    const first = w.retry_reference ?? (await earlier(ctx, "retry", w.id));
    if (first) {
      await audit(ctx, { kind: "refusal", tool: T, summary: `${T} · refused: already sent again ${first}`, input, refusal_reason: "Duplicate" });
      return { ok: false, reference: first, reason: `This withdrawal was already sent again (${first}). Give its status from get_player_transactions.` };
    }
    if (w.status !== "failed") return refuse(ctx, T, input, `It's ${TX_STATUS[w.status]?.toLowerCase() ?? w.status}, so there's nothing to send again.`, w.status);
    const p = await thePlayer(ctx);
    if (p?.verification !== "approved") return refuse(ctx, T, input, "The account isn't verified yet, so withdrawals can't be sent. Say what is still needed (get_player_account) and, if they have sent it, hand off (trigger player_verification).", "not verified");
    if (!ctx.staffAction) {
      const capId = CAP[w.currency];
      const cap = capId ? rules.num(capId, 0) : 0;
      if (capId) await ruleRead(ctx, rules, capId);
      if (!capId) return refuseForReview(ctx, T, input, `No cap is set for ${w.currency}.`, "This needs a person on the team to send it. Hand off (trigger withdrawal_problem).", `no cap for ${w.currency}`);
      if (Number(w.amount) > cap) return refuseForReview(ctx, T, input, `${money(w.amount, w.currency)} is above the ${money(cap, w.currency)} cap for sending a withdrawal again.`, "This needs a person on the team to send it. Hand off (trigger withdrawal_problem).", `above cap ${money(cap, w.currency)}`);
      const limit = rules.num("gam_retries_per_month", 3);
      await ruleRead(ctx, rules, "gam_retries_per_month");
      const [{ n }] = await ctx.sql<{ n: number }[]>`select count(*)::int as n from gam_actions
        where tenant_id = ${tenantId()} and player_id = ${ctx.user!.id} and kind = 'retry' and created_at > now() - interval '30 days'`;
      if (n >= limit) return refuseForReview(ctx, T, input, `This player has had ${n} withdrawals sent again in 30 days (limit ${limit}).`, "This needs a person on the team to send it. Hand off (trigger withdrawal_problem).", `retry limit ${limit} reached`);
    }
    await ruleRead(ctx, rules, "gam_withdrawal_times");
    const amount = money(w.amount, w.currency);
    const waiting = await confirmFirst(ctx, T, w.id, `withdrawal ${w.id} sent again`, `Send the withdrawal of ${amount} to ${w.method} again?`, rules.get("gam_withdrawal_times")?.value ?? "It goes to the same payment method in your name.");
    if (waiting) return waiting;
    const reference = await newReference(ctx, "WDR");
    const done = await operator(ctx.sql).retryWithdrawal(ctx.user!.id, w.id, { reference, requested_by: ctx.staffAction?.name ?? "Alexis" }, `retry-${w.id}`);
    if (!done.accepted) return refuse(ctx, T, input, done.status === "verification_needed" ? "The operator says the account needs verifying first. Hand off (trigger player_verification)." : "The operator didn't accept it. Hand off (trigger withdrawal_problem).", `operator refused: ${done.status}`);
    await record(ctx, reference, "retry", w.id);
    await audit(ctx, { kind: "action", tool: T, summary: `${T} · ${w.id} · ${amount}`, input, result: { reference } });
    return { ok: true, reference, data: { reference, sent: `${amount} to ${w.method}`, status: "Processing", note: "Say it has been sent again, when it usually arrives (from the rule), with the reference. Never promise the exact time." } };
  },
};

// ---------------------------------------------------------------- bets and settlement

const betInput = z.object({ bet_id: z.string().optional().describe("A bet reference, e.g. B-88410; leave out to see recent bets") });

export const getBets = {
  name: "get_bets",
  tier: 1 as Tier,
  description: "The verified player's recent bets or predictions, or one: the market, their selection, stake, odds, status, how the market stands (open, waiting for the official result, settled, void) and any payout. Never give tips or say what is likely to win.",
  schema: betInput,
  async run(input: { bet_id?: string }, ctx: ToolCtx): Promise<ToolResult> {
    const rows = await operator(ctx.sql).listBets(ctx.user!.id, { id: input.bet_id?.trim() });
    const items = rows.map((b) => ({
      bet: b.id, placed: dayMonthYear(new Date(b.placed_at)), market: b.market, selection: b.selection, stake: money(b.stake, b.currency), odds: b.odds,
      status: BET_STATUS[b.status] ?? b.status, market_status: MARKET_STATUS[b.market_status] ?? b.market_status,
      ...(b.status === "open" ? { potential_return: money(b.potential_return, b.currency) } : {}),
      ...(b.result_expected && b.market_status === "awaiting_result" ? { result_expected: day(b.result_expected) } : {}),
      ...(b.settled_at ? { settled: dayMonthYear(new Date(b.settled_at)) } : {}), ...(b.payout != null && b.status !== "lost" ? { paid: money(b.payout, b.currency) } : {}),
    }));
    await audit(ctx, { kind: "lookup", tool: "get_bets", summary: `get_bets · ${items.length === 1 ? `${items[0].bet} · ${String(items[0].status).toLowerCase()}` : `${items.length} bets`}`, input, result: items });
    return { ok: true, data: items.length ? { bets: items, note: "A settlement the player disputes goes to the trading team (trigger settlement_query); never say it was wrong." } : { bets: [], note: input.bet_id ? "No bet with that reference for this player." : "No bets yet." } };
  },
};

export const getBonuses = {
  name: "get_bonuses",
  tier: 1 as Tier,
  description: "The verified player's bonuses: amount, how much must be wagered and how much has been, expiry and status. An expired bonus can't be brought back here. Never encourage the player to play to complete one.",
  schema: z.object({}),
  async run(input: Record<string, never>, ctx: ToolCtx): Promise<ToolResult> {
    const items = (await operator(ctx.sql).listBonuses(ctx.user!.id)).map((b) => ({
      bonus: b.name, amount: money(b.amount, b.currency), wagering: `${money(b.wagered, b.currency)} of ${money(b.wagering_required, b.currency)} wagered`,
      ...(b.expires ? { expires: day(`${b.expires}T12:00:00Z`) } : {}), status: BONUS_STATUS[b.status] ?? b.status,
    }));
    await audit(ctx, { kind: "lookup", tool: "get_bonuses", summary: `get_bonuses · ${items.length} bonus${items.length === 1 ? "" : "es"}`, input, result: items });
    return { ok: true, data: items.length ? { bonuses: items } : { bonuses: [], note: "No bonuses on this account." } };
  },
};

// ---------------------------------------------------------------- responsible play

const limitInput = z.object({
  period: z.enum(["daily", "weekly", "monthly"]),
  amount: z.number().positive().describe("The new, lower limit in the account's currency"),
});

export const setDepositLimit = {
  name: "set_deposit_limit",
  tier: 2 as Tier,
  description: "Lower (or set, where none is set) the verified player's daily, weekly or monthly deposit limit; it applies at once. Needs the player's yes. Never question or discourage it. Raising or removing a limit isn't done here: it has a delay and the team handles it.",
  schema: limitInput,
  async run(input: z.infer<typeof limitInput>, ctx: ToolCtx, rules: Rules): Promise<ToolResult> {
    const T = "set_deposit_limit";
    const p = await thePlayer(ctx);
    if (!p) return refuse(ctx, T, input, "The operator has no account for this player. Hand off (trigger responsible_play).", "no account");
    const now = p.deposit_limits[input.period];
    if (now != null && input.amount >= Number(now)) {
      if (input.amount === Number(now)) return refuse(ctx, T, input, `Their ${input.period} limit is already ${money(now, p.currency)}.`, "already set");
      return refuse(ctx, T, input, "That would raise the limit. Raising or removing a limit isn't done in chat: explain the delay (search_knowledge_base: deposit limits) and hand off (trigger limit_increase_requested). Don't encourage it.", "increase");
    }
    await ruleRead(ctx, rules, "gam_limits_info");
    const amount = money(input.amount, p.currency);
    const key = `${input.period}-${input.amount}`;
    const waiting = await confirmFirst(ctx, T, key, `${input.period} deposit limit of ${amount}`, `Set your ${input.period} deposit limit to ${amount}?`, "It applies straight away.");
    if (waiting) return waiting;
    const reference = await newReference(ctx, "LIM");
    const done = await operator(ctx.sql).setDepositLimit(ctx.user!.id, { period: input.period, amount: input.amount.toFixed(2) }, { reference, requested_by: ctx.staffAction?.name ?? "Alexis" }, `limit-${ctx.user!.id}-${key}`);
    if (!done.accepted) return refuse(ctx, T, input, "The operator didn't accept the limit. Hand off (trigger responsible_play) so the team sets it today.", `operator refused: ${done.status}`);
    await record(ctx, reference, "limit", `${ctx.user!.id}:${key}`);
    await audit(ctx, { kind: "action", tool: T, summary: `${T} · ${input.period} · ${amount}`, input, result: { reference } });
    return { ok: true, reference, data: { reference, limit: `${input.period} deposit limit ${amount}`, applies: "Now", note: "Confirm it plainly, with the reference. Offer the other tools (a break) only if they ask or seem to need them." } };
  },
};

const breakInput = z.object({
  kind: z.enum(["cooling_off", "self_exclusion"]),
  days: z.number().int().positive().describe("How many days, as the player chose"),
});

export const startBreak = {
  name: "start_break",
  tier: 2 as Tier,
  description: "Start a break the verified player asks for: a cooling-off break (play and deposits closed for a number of days) or self-exclusion (for months or more). Needs the player's yes, then applies at once. Never question, delay or discourage it, and never offer a bonus or a reason to stay. It can't be ended early, here or by the team. Withdrawals stay open.",
  schema: breakInput,
  async run(input: z.infer<typeof breakInput>, ctx: ToolCtx, rules: Rules): Promise<ToolResult> {
    const T = "start_break";
    const max = rules.num("gam_cooling_off_max_days", 42);
    const min = rules.num("gam_self_exclusion_min_days", 180);
    if (input.kind === "cooling_off" && input.days > max) {
      await ruleRead(ctx, rules, "gam_cooling_off_max_days");
      return refuse(ctx, T, input, `A cooling-off break is at most ${max} days. For longer, offer self-exclusion (at least ${min} days) and let them choose.`, "cooling off too long");
    }
    if (input.kind === "self_exclusion" && input.days < min) {
      await ruleRead(ctx, rules, "gam_self_exclusion_min_days");
      return refuse(ctx, T, input, `Self-exclusion is at least ${min} days. For a shorter break, offer a cooling-off break (up to ${max} days) and let them choose.`, "self-exclusion too short");
    }
    const p = await thePlayer(ctx);
    if (!p) return refuse(ctx, T, input, "The operator has no account for this player. Hand off (trigger responsible_play) so the team closes the account today.", "no account");
    if (p.break && new Date(p.break.until).getTime() > ctx.now.getTime() + input.days * 86_400_000) {
      return refuse(ctx, T, input, `They are already on a break until ${day(p.break.until)}, longer than this one; it stays as it is.`, "longer break already");
    }
    await ruleRead(ctx, rules, "gam_breaks_info");
    const what = input.kind === "self_exclusion" ? `self-exclusion for ${input.days} days` : `a cooling-off break of ${input.days} day${input.days === 1 ? "" : "s"}`;
    const key = `${input.kind}-${input.days}`;
    const waiting = await confirmFirst(ctx, T, key, what, `Start ${what}? Play and deposits will be closed until it ends, and it can't be ended early.`, "Withdrawals stay open.");
    if (waiting) return waiting;
    const reference = await newReference(ctx, "BRK");
    const done = await operator(ctx.sql).startBreak(ctx.user!.id, { kind: input.kind, days: input.days }, { reference, requested_by: ctx.staffAction?.name ?? "Alexis" }, `break-${ctx.user!.id}-${key}-${ctx.conv.id}`);
    if (!done.accepted) return refuse(ctx, T, input, "The operator didn't start it. Hand off (trigger responsible_play) so the team closes the account today.", `operator refused: ${done.status}`);
    await record(ctx, reference, "break", `${ctx.user!.id}:${ctx.conv.id}:${key}`);
    await audit(ctx, { kind: "action", tool: T, summary: `${T} · ${input.kind} · ${input.days} days`, input, result: { reference } });
    return { ok: true, reference, data: { reference, started: what, until: done.until ? day(done.until) : null, note: "Confirm it plainly with the end date and the reference, say withdrawals stay open, and give where to get support (search_knowledge_base: support). Then hand off (trigger responsible_play) so the safer gambling team knows." } };
  },
};
