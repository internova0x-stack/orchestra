import { z } from "zod";
import { audit, confirmFirst, refuse, refuseForReview, ruleRead, type Tier, type ToolCtx, type ToolResult } from "../toolkit.ts";
import type { Rules } from "../rules.ts";
import { money } from "../format.ts";
import { dateTime } from "../time.ts";
import { bank } from "../bank/index.ts";
import { tenantId } from "../tenant.ts";

// Use case 5 (the rest): waiving a fee. Use case 15 (the rest): account limits and tiers.

const CAP: Record<string, string> = { USD: "waiver_cap_usd", GBP: "waiver_cap_gbp", NGN: "waiver_cap_ngn", KES: "waiver_cap_kes", ZAR: "waiver_cap_zar" };

const waiveInput = z.object({ fee_id: z.string().describe("The fee's id from get_fees, e.g. FE-P0101") });

export const waiveFee = {
  name: "waive_fee",
  tier: 3 as Tier,
  identity: "stronger" as const,
  description:
    "Reverse one fee as a goodwill gesture: only a fee marked waivable, under the cap, and only if the customer hasn't used this year's goodwill waiver. Needs the stronger check and the customer's yes. If the customer says the fee was charged wrongly (a bank error, not a goodwill request), don't waive it: escalate for staff to review the charge. When a waiver isn't possible, decline politely without accusing them.",
  schema: waiveInput,
  async run(input: z.infer<typeof waiveInput>, ctx: ToolCtx, rules: Rules): Promise<ToolResult> {
    const T = "waive_fee";
    const user = ctx.user!;
    const id = input.fee_id.trim().toUpperCase();
    const [fee] = await bank(ctx.sql).listFees(user.business_id, { id });
    if (!fee || fee.kind !== "fee") return refuse(ctx, T, input, "No fee with that id on this account.", "fee not found");
    const [done] = await ctx.sql<{ reference: string }[]>`select reference from waivers where tenant_id = ${tenantId()} and fee_id = ${fee.id}`;
    if (done) {
      await audit(ctx, { kind: "refusal", tool: T, summary: `${T} · refused: already waived ${done.reference}`, input, refusal_reason: "Duplicate waiver" });
      return { ok: false, reference: done.reference, reason: `This fee was already waived (${done.reference}). Show that it's been reversed.` };
    }
    if (!fee.waivable) return refuse(ctx, T, input, "This fee isn't one that can be waived. Explain it plainly; if they think it was charged wrongly, escalate.", "fee not waivable");
    const limit = rules.num("waiver_limit", 1);
    const [{ n }] = await ctx.sql<{ n: number }[]>`
      select count(*)::int as n from waivers where tenant_id = ${tenantId()} and holder_id = ${user.business_id} and created_at > ${new Date(ctx.now.getTime() - 365 * 86_400_000)}`;
    if (n >= limit && !ctx.staffAction) {
      return refuseForReview(ctx, T, input, `The customer has used this year's goodwill waiver (${limit} per 12 months).`, "A goodwill waiver isn't available on this account at the moment. Decline politely, and escalate if they think the fee was charged in error.", "waiver already used this year");
    }
    const capId = CAP[fee.currency];
    const cap = rules.num(capId, 0);
    await ruleRead(ctx, rules, capId, `Fee waiver cap (${fee.currency})`);
    const amount = money(fee.amount, fee.currency);
    if (Number(fee.amount) > cap && !ctx.staffAction) return refuseForReview(ctx, T, input, `${amount} is above the ${money(cap, fee.currency).replace(/\.00$/, "")} waiver cap.`, "A person on the team must decide this waiver. Escalate.", `above cap ${money(cap, fee.currency).replace(/\.00$/, "")}`);
    const waiting = await confirmFirst(ctx, T, fee.id, `waiver of ${fee.id}`, `Waive the ${amount} ${fee.description.toLowerCase()}?`, "It will be refunded to your account. This uses your one goodwill waiver for the next 12 months.");
    if (waiting) return waiting;
    const [{ seq }] = await ctx.sql<{ seq: string }[]>`select nextval('waiver_seq')::text as seq`;
    const reference = `WVR-${seq}`;
    const refunded = await bank(ctx.sql).refundFee(user.business_id, fee.id, { reference, requested_by: "Alexis", reason: "goodwill waiver" }, `fee-refund-${fee.id}`);
    if (!refunded.accepted) return refuse(ctx, T, input, "The bank didn't accept the refund. Escalate so a person looks at the fee.", `bank refused: ${refunded.status}`);
    await ctx.sql`insert into waivers (tenant_id, reference, fee_id, holder_id, conversation_id, amount, currency)
      values (${tenantId()}, ${reference}, ${fee.id}, ${user.business_id}, ${ctx.conv.id}, ${fee.amount}, ${fee.currency})`;
    await audit(ctx, { kind: "action", tool: T, summary: `${T} · ${fee.id} · ${amount} waived`, input, result: { reference } });
    return { ok: true, reference, data: { reference, refunded: amount, fee: fee.description, charged: dateTime(new Date(fee.charged_at)), note: "Say it's been reversed and shows as a refund." } };
  },
};

export const getAccountLimits = {
  name: "get_account_limits",
  tier: 1 as Tier,
  description:
    "The verified customer's account tier and limits (single transfer, daily transfers, balance) and exactly what's needed to move up, such as linking a BVN or NIN. For a hold or block placed by the bank, use get_account_restrictions and its rules instead.",
  schema: z.object({}),
  async run(_input: Record<string, never>, ctx: ToolCtx, rules: Rules): Promise<ToolResult> {
    const b = { kyc_tier: (await bank(ctx.sql).getVerification(ctx.user!.business_id))?.kyc_tier ?? null };
    // The rules are already this customer's country's (Rules.load with their market): only countries that
    // use numbered tiers talk about tiers; elsewhere it's how verification and limits work there.
    let data: Record<string, unknown>;
    const tiers = rules.on("kyc_tiers_used");
    await ruleRead(ctx, rules, "kyc_tiers_used");
    if (tiers && b.kyc_tier) {
      const t = b.kyc_tier;
      const cur = rules.get("tier_currency")?.value?.trim().toUpperCase() || "NGN";
      await ruleRead(ctx, rules, `tier_${t}_single`);
      await ruleRead(ctx, rules, `tier_${t}_daily`);
      data = {
        tier: `Tier ${t}`,
        how_tiers_work: rules.get("kyc_approach")?.value,
        limits: rules.get(`tier_${t}`)?.value,
        single_transfer_limit: money(rules.num(`tier_${t}_single`, 0), cur),
        daily_transfer_limit: money(rules.num(`tier_${t}_daily`, 0), cur),
        ...(t < 3 ? { to_move_up: `Tier ${t + 1}: ${rules.get(`tier_up_${t + 1}`)?.value}`, next_tier_limits: rules.get(`tier_${t + 1}`)?.value } : { note: "Already the highest tier." }),
        note_on_upgrades: "You explain tiers; you can't move anyone up or change a limit. A customer who has submitted what's needed and is still on the lower tier: hand off.",
      };
    } else if (tiers) {
      data = { tier: "Not recorded", how_tiers_work: rules.get("kyc_approach")?.value, note: "This account's tier isn't in the records. Don't guess it; hand off if the customer needs it." };
    } else {
      data = { tier: "No numbered tiers in this country", how_verification_works: rules.get("kyc_approach")?.value, limits: rules.get("limits_standard")?.value };
    }
    await audit(ctx, { kind: "lookup", tool: "get_account_limits", summary: `get_account_limits · ${data.tier}`, result: data });
    return { ok: true, data };
  },
};
