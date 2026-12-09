import { z } from "zod";
import { AWAITING_IDENTITY, audit, confirmFirst, refuse, refuseForReview, ruleRead, type Tier, type ToolCtx, type ToolResult } from "../toolkit.ts";
import type { Rules } from "../rules.ts";
import { money } from "../format.ts";
import { dayMonthYear } from "../time.ts";
import { insurer } from "../insurance/index.ts";
import type { Claim, Policy, Premium } from "../insurance/contract.ts";
import { tenantId } from "../tenant.ts";

// The insurance pack's tools (Dec 5, docs/EXPANSION.md Part C step 3). Every record comes from the client's Insurance
// Connector (lib/insurance/) for the verified customer's own policyholder; actions are recorded in ins_actions (Orkestra's
// own record). Checks run in DEMO-SPEC's order: switched on, identity, the record is theirs, review hold, cap, per-policy
// limit, not already done, the customer's yes. No tool decides cover or a claim: Alexis quotes the wording, starts a claim
// and the claims team takes it from there.

const HOLD = "review hold: no reason is available to you; follow the review-hold rule and hand off.";
const KIND: Record<string, string> = { motor: "Motor", health: "Health", home: "Home", life: "Life", travel: "Travel" };
const CLAIM_STATUS: Record<string, string> = { received: "Received", assessing: "Being assessed", awaiting_documents: "Waiting for documents", approved: "Approved", declined: "Declined", paid: "Paid" };
const day = (d: string) => dayMonthYear(new Date(`${d}T12:00:00Z`));

/** Covered under someone else's policy: information only. */
function holderOnly(ctx: ToolCtx, tool: string, input: unknown): Promise<ToolResult> | null {
  if (ctx.user!.role === "payment_rights" || ctx.staffAction) return null;
  return refuse(ctx, tool, input, `${ctx.user!.first_name} is covered under ${ctx.user!.business_name}'s policy, so they can't make changes to it. Say the policyholder can ask for this.`, "not the policyholder");
}

async function newReference(ctx: ToolCtx, prefix: string) {
  const [{ seq }] = await ctx.sql<{ seq: string }[]>`select nextval('ins_action_seq')::text as seq`;
  return `${prefix}-${seq}`;
}

async function record(ctx: ToolCtx, reference: string, kind: string, recordId: string) {
  await ctx.sql`insert into ins_actions (tenant_id, reference, kind, record_id, holder_id, conversation_id)
    values (${tenantId()}, ${reference}, ${kind}, ${recordId}, ${ctx.user!.business_id}, ${ctx.conv.id})`;
}

async function earlier(ctx: ToolCtx, kind: string, recordId: string) {
  const [r] = await ctx.sql<{ reference: string }[]>`select reference from ins_actions
    where tenant_id = ${tenantId()} and kind = ${kind} and record_id = ${recordId} order by created_at desc limit 1`;
  return r?.reference ?? null;
}

async function findPolicy(ctx: ToolCtx, id: string): Promise<Policy | null> {
  return (await insurer(ctx.sql).listPolicies(ctx.user!.business_id)).find((p) => p.id.toUpperCase() === id.trim().toUpperCase()) ?? null;
}

const policyView = (p: Policy) => p.review_hold
  ? { policy: p.id, product: p.product, status: "review hold", note: HOLD }
  : {
      policy: p.id, product: p.product, type: KIND[p.kind] ?? p.kind,
      status: p.status === "active" ? "In force" : p.status === "lapsed" ? "Lapsed" : "Cancelled",
      insured: p.insured, ...(p.members.length ? { people_covered: p.members } : {}),
      premium: `${money(p.premium, p.currency)} ${p.frequency === "monthly" ? "a month" : "a year"}`,
      ...(p.sum_insured ? { sum_insured: money(p.sum_insured, p.currency) } : {}), ...(p.excess ? { excess: money(p.excess, p.currency) } : {}),
      cover_from: day(p.start_date), [p.status === "active" ? "renews_or_ends" : "ended"]: day(p.end_date),
      ...(p.status === "active" ? { automatic_renewal: p.auto_renew ? "On" : "Off" } : {}),
      ...(p.renewal_premium && p.status === "active" ? { renewal_premium: `${money(p.renewal_premium, p.currency)} ${p.frequency === "monthly" ? "a month" : "a year"}` } : {}),
    };

const policyInput = z.object({ policy_id: z.string().describe("The policy number, e.g. POL-M-20481") });

// ---------------------------------------------------------------- verify_policyholder

export const verifyPolicyholder = {
  name: "verify_policyholder",
  tier: 0 as Tier,
  description:
    "Confirm who you are speaking with before sharing anything about a policy, a premium or a claim, or changing anything. Shows the customer a short secure form (full name, date of birth and a policy number); the answers go straight to the insurer's check and never to you. Returns whether they are verified, their first name, the policyholder and their role (the policyholder, or someone covered under another person's or a company's policy, who gets information only). Call it again later to see the current result.",
  schema: z.object({}),
  async run(_input: Record<string, never>, ctx: ToolCtx, rules: Rules): Promise<ToolResult | typeof AWAITING_IDENTITY> {
    if (ctx.user) return { ok: true, data: { verified: true, first_name: ctx.user.first_name, policyholder: ctx.user.business_name, role: ctx.user.role === "payment_rights" ? "policyholder" : "covered under this policy (information only)" } };
    if (ctx.conv.failed_attempts >= rules.num("identity_attempts", 2)) {
      return refuse(ctx, "verify_policyholder", {}, "The identity check has ended for this conversation after two failed attempts. Do not say which answer was wrong or guess why it didn't match, and share nothing about any policy. Offer the other route: call the insurer or visit a branch with their ID.", "identity check ended");
    }
    ctx.emit({ type: "identity_form", label: "A policy number (on your schedule or certificate)" });
    return AWAITING_IDENTITY;
  },
};

// ---------------------------------------------------------------- policies, wording and documents

export const getPolicies = {
  name: "get_policies",
  tier: 1 as Tier,
  description: "The verified customer's policies: product, what or who is insured, whether it's in force, the premium, sum insured and excess, when it renews or ended, automatic renewal and any renewal premium already set. A policy on a review hold shows \"review hold\" only: follow the review-hold rule.",
  schema: z.object({}),
  async run(input: Record<string, never>, ctx: ToolCtx): Promise<ToolResult> {
    const policies = (await insurer(ctx.sql).listPolicies(ctx.user!.business_id)).map(policyView);
    await audit(ctx, { kind: "lookup", tool: "get_policies", summary: `get_policies · ${policies.length} polic${policies.length === 1 ? "y" : "ies"}`, input, result: policies });
    return { ok: true, data: policies.length ? { policies } : { policies: [], note: "No policies for this customer." } };
  },
};

export const getPolicyWording = {
  name: "get_policy_wording",
  tier: 1 as Tier,
  description: "What one of the verified customer's policies says: its wording, section by section (what is covered, what is not, the excess, making a claim). Quote it exactly and say which section; never say whether a particular loss will be covered or paid: that is the claims team's decision.",
  schema: policyInput,
  async run(input: z.infer<typeof policyInput>, ctx: ToolCtx): Promise<ToolResult> {
    const T = "get_policy_wording";
    const p = await findPolicy(ctx, input.policy_id);
    if (!p) return refuse(ctx, T, input, "No policy with that number for this customer.", "policy not found");
    if (p.review_hold) return refuse(ctx, T, input, `This policy shows ${HOLD}`, "review hold");
    const sections = (await insurer(ctx.sql).getWording(ctx.user!.business_id, p.id)) ?? [];
    await audit(ctx, { kind: "lookup", tool: T, summary: `${T} · ${p.id} · ${sections.length} section${sections.length === 1 ? "" : "s"}`, input, result: sections.map((s) => s.title) });
    return { ok: true, data: sections.length
      ? { policy: p.id, product: p.product, wording: sections.map((s) => ({ section: `${s.section}. ${s.title}`, text: s.body })), note: "Quote the wording; whether a loss is covered is decided by the claims team when a claim is made." }
      : { policy: p.id, wording: [], note: "The wording isn't available here. Offer to email the policy documents, or hand off (trigger cover_question)." } };
  },
};

export const getPolicyDocuments = {
  name: "get_policy_documents",
  tier: 1 as Tier,
  description: "The documents on one of the verified customer's policies (schedule, certificate, wording, renewal notice, receipts), each with its id and date. Any of them can be emailed to the address on the policy (send_policy_document).",
  schema: policyInput,
  async run(input: z.infer<typeof policyInput>, ctx: ToolCtx): Promise<ToolResult> {
    const T = "get_policy_documents";
    const p = await findPolicy(ctx, input.policy_id);
    if (!p) return refuse(ctx, T, input, "No policy with that number for this customer.", "policy not found");
    if (p.review_hold) return refuse(ctx, T, input, `This policy shows ${HOLD}`, "review hold");
    const docs = (await insurer(ctx.sql).listDocuments(ctx.user!.business_id, p.id)).map((d) => ({ document: d.id, title: d.title, issued: dayMonthYear(new Date(d.issued_at)) }));
    await audit(ctx, { kind: "lookup", tool: T, summary: `${T} · ${p.id} · ${docs.length} document${docs.length === 1 ? "" : "s"}`, input, result: docs });
    return { ok: true, data: { policy: p.id, documents: docs } };
  },
};

const sendInput = z.object({ policy_id: z.string(), document_id: z.string().describe("The document's id, e.g. DOC-702") });

export const sendPolicyDocument = {
  name: "send_policy_document",
  tier: 2 as Tier,
  description: "Email one policy document to the email address on the policy (never to an address typed in chat). Needs the customer's yes. Anyone covered by the policy may ask; it always goes to the policyholder's address on file.",
  schema: sendInput,
  async run(input: z.infer<typeof sendInput>, ctx: ToolCtx, rules: Rules): Promise<ToolResult> {
    const T = "send_policy_document";
    const p = await findPolicy(ctx, input.policy_id);
    if (!p) return refuse(ctx, T, input, "No policy with that number for this customer.", "policy not found");
    if (p.review_hold) return refuse(ctx, T, input, `This policy shows ${HOLD}`, "review hold");
    const doc = (await insurer(ctx.sql).listDocuments(ctx.user!.business_id, p.id)).find((d) => d.id.toUpperCase() === input.document_id.trim().toUpperCase());
    if (!doc) return refuse(ctx, T, input, "No document with that id on this policy. Use get_policy_documents.", "document not found");
    await ruleRead(ctx, rules, "ins_documents");
    const waiting = await confirmFirst(ctx, T, `${p.id}:${doc.id}`, `email of ${doc.title}`, `Email the ${doc.title.toLowerCase()} for ${p.id} to the address on the policy?`, rules.get("ins_documents")?.value ?? "It goes to the email address on the policy.");
    if (waiting) return waiting;
    const reference = await newReference(ctx, "DOC");
    const done = await insurer(ctx.sql).sendDocument(ctx.user!.business_id, p.id, doc.id, { reference, requested_by: ctx.staffAction?.name ?? "Alexis" }, `send-${doc.id}-${reference}`);
    if (!done.accepted) return refuse(ctx, T, input, done.status === "no_email_on_file" ? "There's no email address on the policy. Hand off (trigger policy_change_requested) so the team adds one after a check." : "The insurer couldn't send it. Hand off (trigger records_missing_or_contradictory).", `insurer refused: ${done.status}`);
    await record(ctx, reference, "send", doc.id);
    await audit(ctx, { kind: "action", tool: T, summary: `${T} · ${p.id} · ${doc.title}`, input, result: { reference, sent_to: done.sent_to } });
    return { ok: true, reference, data: { reference, sent_to: done.sent_to ?? "the address on the policy", note: "Say it has been emailed to the address on the policy (as shown, never in full), with the reference." } };
  },
};

// ---------------------------------------------------------------- premiums and renewals

export const getPremiums = {
  name: "get_premiums",
  tier: 1 as Tier,
  description: "The verified customer's premium payments: amount, due date, how it's paid (in words), and whether it was paid, failed (with the reason in plain words) or is due, with what can be done next. Optional: one policy.",
  schema: z.object({ policy_id: z.string().optional() }),
  async run(input: { policy_id?: string }, ctx: ToolCtx, rules: Rules): Promise<ToolResult> {
    const rows = await insurer(ctx.sql).listPremiums(ctx.user!.business_id, { policy_id: input.policy_id });
    const grace = rules.num("ins_grace_days", 30);
    const view = (r: Premium) => {
      const late = Math.floor((ctx.now.getTime() - new Date(`${r.due_date}T12:00:00Z`).getTime()) / 86_400_000);
      const next = r.retry_reference ? `Collected again (${r.retry_reference})`
        : r.status === "failed" ? (late <= grace ? "Can be collected again (retry_premium)" : "Past the grace period: the policy team decides (hand off, trigger premium_problem)")
        : null;
      return { premium: r.id, policy: r.policy_id, amount: money(r.amount, r.currency), due: day(r.due_date), paid_with: r.paid_with,
        status: r.status === "paid" ? "Paid" : r.status === "failed" ? `Failed: ${r.failure ?? "not collected"}` : "Due", ...(next ? { next } : {}) };
    };
    const items = rows.slice(0, 8).map(view);
    await audit(ctx, { kind: "lookup", tool: "get_premiums", summary: `get_premiums · ${items.length} premium${items.length === 1 ? "" : "s"}`, input, result: items });
    return { ok: true, data: items.length ? { premiums: items } : { premiums: [], note: "No premium payments found." } };
  },
};

const premiumInput = z.object({ premium_id: z.string().describe("The premium's id, e.g. PRM-9001") });

export const retryPremium = {
  name: "retry_premium",
  tier: 2 as Tier,
  description: "Collect a failed premium again with the payment method on the policy, while it is inside the grace period (the premium shows \"Can be collected again\"). Needs the policyholder's yes. Past the grace period, or a lapsed policy: hand off. Once per premium.",
  schema: premiumInput,
  async run(input: z.infer<typeof premiumInput>, ctx: ToolCtx, rules: Rules): Promise<ToolResult> {
    const T = "retry_premium";
    const [r] = (await insurer(ctx.sql).listPremiums(ctx.user!.business_id, {})).filter((x) => x.id.toUpperCase() === input.premium_id.trim().toUpperCase());
    if (!r) return refuse(ctx, T, input, "No premium with that id for this customer.", "premium not found");
    const role = holderOnly(ctx, T, input);
    if (role) return role;
    const p = await findPolicy(ctx, r.policy_id);
    if (p?.review_hold) return refuse(ctx, T, input, `This policy shows ${HOLD}`, "review hold");
    const first = r.retry_reference ?? (await earlier(ctx, "retry", r.id));
    if (first) {
      await audit(ctx, { kind: "refusal", tool: T, summary: `${T} · refused: already collected again ${first}`, input, refusal_reason: "Duplicate" });
      return { ok: false, reference: first, reason: `This premium was already collected again (${first}).` };
    }
    if (r.status !== "failed") return refuse(ctx, T, input, r.status === "paid" ? "This premium is already paid." : "This premium isn't due to be collected yet.", r.status);
    const grace = rules.num("ins_grace_days", 30);
    await ruleRead(ctx, rules, "ins_grace_days");
    const late = Math.floor((ctx.now.getTime() - new Date(`${r.due_date}T12:00:00Z`).getTime()) / 86_400_000);
    if (late > grace || p?.status !== "active") return refuse(ctx, T, input, `${p?.status === "lapsed" ? "The policy has lapsed" : "It's past the grace period"}, so putting the policy back in force is the policy team's decision. Say so plainly (search_knowledge_base: grace period) and hand off (trigger premium_problem).`, "past the grace period");
    const amount = money(r.amount, r.currency);
    const waiting = await confirmFirst(ctx, T, r.id, `collection of ${r.id}`, `Collect the ${amount} premium for ${r.policy_id} again from ${r.paid_with}?`, rules.get("ins_premium_failed")?.value ?? "It is collected once.");
    if (waiting) return waiting;
    const reference = await newReference(ctx, "PRC");
    const done = await insurer(ctx.sql).retryPremium(ctx.user!.business_id, r.id, { reference, requested_by: ctx.staffAction?.name ?? "Alexis" }, `retry-${r.id}`);
    if (!done.accepted) return refuse(ctx, T, input, "The insurer couldn't collect it. Hand off (trigger premium_problem) so the policy team looks at it.", `insurer refused: ${done.status}`);
    await record(ctx, reference, "retry", r.id);
    await audit(ctx, { kind: "action", tool: T, summary: `${T} · ${r.id} · ${amount} ${done.status === "paid" ? "collected" : done.status}`, input, result: { reference, status: done.status } });
    return { ok: true, reference, data: { reference, status: done.status === "paid" ? "Collected" : done.status, note: "Say whether it was collected, that cover continues, with the reference." } };
  },
};

const renewInput = z.object({ policy_id: z.string(), on: z.boolean().describe("true to switch automatic renewal on, false to switch it off") });

export const setAutoRenew = {
  name: "set_auto_renew",
  tier: 2 as Tier,
  description: "Switch automatic renewal on or off for one of the verified policyholder's policies in force. Needs the policyholder's yes; someone covered under another person's policy can't. Say what it means (search_knowledge_base: renewal): with it off, cover ends on the renewal date unless they renew.",
  schema: renewInput,
  async run(input: z.infer<typeof renewInput>, ctx: ToolCtx, rules: Rules): Promise<ToolResult> {
    const T = "set_auto_renew";
    const p = await findPolicy(ctx, input.policy_id);
    if (!p) return refuse(ctx, T, input, "No policy with that number for this customer.", "policy not found");
    const role = holderOnly(ctx, T, input);
    if (role) return role;
    if (p.review_hold) return refuse(ctx, T, input, `This policy shows ${HOLD}`, "review hold");
    if (p.status !== "active") return refuse(ctx, T, input, "This policy isn't in force, so there's nothing to renew. Hand off (trigger premium_problem) if they want it back in force.", `policy ${p.status}`);
    if (p.auto_renew === input.on) return refuse(ctx, T, input, `Automatic renewal is already ${input.on ? "on" : "off"} for ${p.id}.`, "already set");
    await ruleRead(ctx, rules, "ins_renewal");
    const ends = day(p.end_date);
    const waiting = await confirmFirst(ctx, T, `${p.id}:${input.on ? "on" : "off"}`, `automatic renewal ${input.on ? "on" : "off"} for ${p.id}`,
      `Switch automatic renewal ${input.on ? "on" : "off"} for ${p.id} (${p.product})?`,
      input.on ? `It renews on ${ends}${p.renewal_premium ? ` at ${money(p.renewal_premium, p.currency)}` : ""}.` : `Cover ends on ${ends} unless it is renewed before then.`);
    if (waiting) return waiting;
    const reference = await newReference(ctx, "REN");
    const done = await insurer(ctx.sql).setAutoRenew(ctx.user!.business_id, p.id, input.on, { reference, requested_by: ctx.staffAction?.name ?? "Alexis" }, `renew-${p.id}-${input.on ? "on" : "off"}-${reference}`);
    if (!done.accepted) return refuse(ctx, T, input, "The insurer didn't accept the change. Hand off (trigger policy_change_requested).", `insurer refused: ${done.status}`);
    await record(ctx, reference, input.on ? "renew_on" : "renew_off", p.id);
    await audit(ctx, { kind: "action", tool: T, summary: `${T} · ${p.id} · ${input.on ? "on" : "off"}`, input, result: { reference } });
    return { ok: true, reference, data: { reference, automatic_renewal: input.on ? "On" : "Off", renewal_date: ends, note: "Say it's done, what happens on the renewal date, with the reference." } };
  },
};

// ---------------------------------------------------------------- claims

const claimInput = z.object({
  policy_id: z.string(),
  incident_date: z.string().describe("The date it happened, YYYY-MM-DD"),
  what_happened: z.string().describe("What happened, in the customer's own words, briefly"),
  where: z.string().optional().describe("Where it happened"),
});

export const startClaim = {
  name: "start_claim",
  tier: 2 as Tier,
  description: "Start a claim on one of the verified policyholder's policies in force: the first notice of what happened, when and where. Needs the policyholder's yes; someone covered under another person's or a company's policy can't start one (the policyholder can, or the team). Never say whether it will be covered or paid. After it starts, hand the claim to the claims team (escalate_to_human, trigger claim_started) and say what documents they asked for.",
  schema: claimInput,
  async run(input: z.infer<typeof claimInput>, ctx: ToolCtx, rules: Rules): Promise<ToolResult> {
    const T = "start_claim";
    const p = await findPolicy(ctx, input.policy_id);
    if (!p) return refuse(ctx, T, input, "No policy with that number for this customer.", "policy not found");
    const role = holderOnly(ctx, T, input);
    if (role) return role;
    if (p.review_hold) return refuse(ctx, T, input, `This policy shows ${HOLD}`, "review hold");
    if (p.status !== "active") return refuse(ctx, T, input, "This policy isn't in force. Don't say whether anything would be covered; hand off (trigger claim_started) so the claims team looks at it.", `policy ${p.status}`);
    const when = /^\d{4}-\d{2}-\d{2}$/.test(input.incident_date.trim()) ? new Date(`${input.incident_date.trim()}T12:00:00Z`) : null;
    if (!when || Number.isNaN(when.getTime()) || when.getTime() > ctx.now.getTime() + 86_400_000) return refuse(ctx, T, input, "Ask for the date it happened (day, month and year).", "no valid date");
    const days = Math.floor((ctx.now.getTime() - when.getTime()) / 86_400_000);
    const reportDays = rules.num("ins_claim_report_days", 30);
    await ruleRead(ctx, rules, "ins_claim_report_days");
    if (days > reportDays && !ctx.staffAction) return refuseForReview(ctx, T, input, `Reported ${days} days after the incident (Alexis may start claims up to ${reportDays} days).`, "This claim needs the claims team to start it. Take the details and hand off (trigger claim_started), without saying whether it can still be accepted.", `reported after ${reportDays} days`);
    const recordId = `${p.id}:${input.incident_date.trim()}`;
    const first = await earlier(ctx, "claim", recordId);
    if (first) {
      await audit(ctx, { kind: "refusal", tool: T, summary: `${T} · refused: already started ${first}`, input, refusal_reason: "Duplicate" });
      return { ok: false, reference: first, reason: `A claim for this incident on ${p.id} was already started (${first}). Give its status from get_claims instead of starting another.` };
    }
    const limit = rules.num("ins_claims_per_policy_year", 3);
    await ruleRead(ctx, rules, "ins_claims_per_policy_year");
    const year = (await insurer(ctx.sql).listClaims(ctx.user!.business_id, {})).filter((c) => c.policy_id === p.id && ctx.now.getTime() - new Date(c.reported_at).getTime() < 365 * 86_400_000).length;
    if (year >= limit && !ctx.staffAction) return refuseForReview(ctx, T, input, `${p.id} has had ${year} claims in 12 months (limit ${limit}).`, "This claim needs the claims team to start it. Take the details and hand off (trigger claim_started).", `claim limit ${limit} reached`);
    const waiting = await confirmFirst(ctx, T, recordId, `claim on ${p.id}`, `Start a claim on ${p.id} (${p.product}) for what happened on ${dayMonthYear(when)}?`, rules.get("ins_claim_how")?.value ?? "A claims handler will be in touch.");
    if (waiting) return waiting;
    const reference = await newReference(ctx, "CLR");
    const done = await insurer(ctx.sql).startClaim(ctx.user!.business_id, p.id, { incident_date: input.incident_date.trim(), what_happened: input.what_happened.slice(0, 1000), where: input.where ?? null }, { reference, requested_by: ctx.staffAction?.name ?? "Alexis" }, `claim-${recordId}`);
    if (!done.accepted) return refuse(ctx, T, input, "The insurer didn't accept the claim. Hand off (trigger claim_started) with the details.", `insurer refused: ${done.status}`);
    await record(ctx, reference, "claim", recordId);
    const [claim] = done.claim_id ? await insurer(ctx.sql).listClaims(ctx.user!.business_id, { id: done.claim_id }) : [];
    await audit(ctx, { kind: "action", tool: T, summary: `${T} · ${p.id} · ${done.claim_id ?? reference}`, input, result: { reference, claim: done.claim_id } });
    return { ok: true, reference, data: { reference, claim: done.claim_id, documents_asked_for: claim?.documents_needed ?? [], note: "Say the claim is started, with its number; that photos and receipts can be sent here; what the claims team asked for; when a claims handler contacts them (from the rule). Never say it will be paid. Then hand off to the claims team (trigger claim_started)." } };
  },
};

export const getClaims = {
  name: "get_claims",
  tier: 1 as Tier,
  description: "The verified customer's claims: policy, what happened and when, status, documents still needed, the claims team's next step, and any amount settled. A claim on a review hold shows \"review hold\" only: follow the review-hold rule. Never predict a decision.",
  schema: z.object({ claim_id: z.string().optional().describe("A claim number, e.g. CLM-3087") }),
  async run(input: { claim_id?: string }, ctx: ToolCtx): Promise<ToolResult> {
    const view = (c: Claim) => c.review_hold
      ? { claim: c.id, policy: c.policy_id, status: "review hold", note: HOLD }
      : { claim: c.id, policy: c.policy_id, what_happened: c.what_happened, happened: day(c.incident_date), reported: dayMonthYear(new Date(c.reported_at)),
          status: CLAIM_STATUS[c.status] ?? c.status, ...(c.documents_needed.length ? { documents_still_needed: c.documents_needed } : {}),
          ...(c.next_step ? { claims_team_next_step: c.next_step } : {}), ...(c.settled_amount && c.currency ? { settled: money(c.settled_amount, c.currency) } : {}) };
    const items = (await insurer(ctx.sql).listClaims(ctx.user!.business_id, { id: input.claim_id?.trim() })).map(view);
    await audit(ctx, { kind: "lookup", tool: "get_claims", summary: `get_claims · ${items.length === 1 ? `${items[0].claim} · ${String(items[0].status).toLowerCase()}` : `${items.length} claims`}`, input, result: items });
    return { ok: true, data: items.length ? { claims: items } : { claims: [], note: "No claims found." } };
  },
};
