import { z } from "zod";
import { audit, refuse, type Tier, type ToolCtx, type ToolResult } from "../toolkit.ts";
import type { Rules } from "../rules.ts";
import { tenantId } from "../tenant.ts";
import type { Conversation } from "../session.ts";
import type { Sql } from "../db.ts";

// Did the customer say they were sorted? (Dec 5, Tomi asked how "Resolved by Alexis" is known, then chose "Both".)
// Alexis asks with her closing recap (ask_if_sorted): the app and the website chat show "Yes, that's sorted" and
// "I still need help"; on email and WhatsApp the customer answers in words. Their answer is recorded in code
// (recordSortedAnswer, from runTurn), never by Alexis's say-so. When the customer says it in their own words without
// being asked, Alexis notes it (note_customer_sorted). Only a yes makes a conversation "Resolved by Alexis";
// quiet for 15 minutes without one, it is "Ended, not confirmed" (lib/cases.ts).

export { SORTED_YES_BUTTON, SORTED_NO_BUTTON } from "../sortedWords.ts";

const YES = /^\s*(yes|yeah|yep|yup|sorted|all sorted|that's sorted|thats sorted|all good|that's all|thats all|all done|perfect|great|thanks|thank you|cheers)\b[^?]{0,80}$/i;
const NO = /^\s*(no|nope|not really|not yet|i still need help|still need help|not quite)\b/i;

/** The customer's answer to "did that sort it?", or undefined when the message isn't one. */
export function sortedAnswer(text: string): boolean | undefined {
  if (NO.test(text)) return false;
  if (YES.test(text)) return true;
  return undefined;
}

/**
 * Called by runTurn on each customer message. While a question is open, a yes or no answers it; any other message after
 * a yes means the conversation carries on, so the yes no longer stands. Returns the answer recorded this turn.
 */
export async function recordSortedAnswer(sql: Sql, conv: Conversation, text: string, now: Date): Promise<boolean | undefined> {
  const asked = conv.sorted_asked_at && conv.customer_sorted == null;
  const answer = sortedAnswer(text);
  if (asked && answer !== undefined) {
    await sql`update conversations set customer_sorted = ${answer}, sorted_at = ${now} where tenant_id = ${tenantId()} and id = ${conv.id}`;
    conv.customer_sorted = answer;
    conv.sorted_at = now;
    await sql`insert into audit_log (tenant_id, conversation_id, tool_use_id, kind, tool, summary)
      values (${tenantId()}, ${conv.id}, ${`sorted-${now.getTime()}`}, 'rule', 'ask_if_sorted', ${answer ? "customer said it's sorted" : "customer said they still need help"})`;
    return answer;
  }
  if (conv.customer_sorted === true && answer !== true) {
    // They came back with something new: it isn't settled any more until they say so again.
    await sql`update conversations set customer_sorted = null, sorted_asked_at = null, sorted_at = null where tenant_id = ${tenantId()} and id = ${conv.id}`;
    conv.customer_sorted = null;
    conv.sorted_asked_at = null;
    conv.sorted_at = null;
  }
  return undefined;
}

const ASK = "ask_if_sorted";
const NOTE = "note_customer_sorted";

export const askIfSorted = {
  name: ASK,
  tier: 0 as Tier,
  description:
    "Ask the customer whether their request is sorted. Call it once, with your closing recap, when you believe you've dealt with what they asked and nothing is waiting on them or the team. In the app and the website chat they then see two buttons, \"Yes, that's sorted\" and \"I still need help\", so don't ask the question in words too; on email and WhatsApp, end your message by asking whether that sorted it. Their answer is recorded by the app. Don't call it after handing the conversation to the team, or while an action is waiting for their yes.",
  schema: z.object({}),
  async run(input: Record<string, never>, ctx: ToolCtx, rules: Rules): Promise<ToolResult> {
    void rules;
    if (ctx.conv.pending_action && !ctx.conv.pending_action.confirmed) {
      return refuse(ctx, ASK, input, "An action is still waiting for the customer's yes or cancel. Ask whether they're sorted after that.", "action waiting");
    }
    const now = ctx.now;
    await ctx.sql`update conversations set sorted_asked_at = ${now}, customer_sorted = null, sorted_at = null where tenant_id = ${tenantId()} and id = ${ctx.conv.id}`;
    ctx.conv.sorted_asked_at = now;
    ctx.conv.customer_sorted = null;
    const words = ctx.conv.channel === "email" || ctx.conv.channel === "whatsapp";
    if (!words) ctx.emit({ type: "sorted_check" });
    const data = words
      ? { asked: true, note: "End your message by asking whether that sorted it; they reply yes or no." }
      : { asked: true, note: "The customer now sees the two buttons under your reply. Don't ask the question in words as well." };
    await audit(ctx, { kind: "rule", tool: ASK, summary: `${ASK} · asked whether it's sorted`, input, result: data });
    return { ok: true, data };
  },
};

export const noteCustomerSorted = {
  name: NOTE,
  tier: 0 as Tier,
  description:
    "Record what the customer said in their own words about whether their request is sorted, when they say it without answering your question: e.g. \"thanks, that's everything\" (sorted: true) or \"that doesn't help, I still can't pay\" (sorted: false). Only their own clear words count: never record it on their behalf, or because you think it's done.",
  schema: z.object({
    sorted: z.boolean().describe("true: they said it's sorted; false: they said it isn't"),
    said: z.string().trim().min(1).max(200).describe("Their words, quoted"),
  }),
  async run(input: { sorted: boolean; said: string }, ctx: ToolCtx, rules: Rules): Promise<ToolResult> {
    void rules;
    const now = ctx.now;
    await ctx.sql`update conversations set customer_sorted = ${input.sorted}, sorted_at = ${now} where tenant_id = ${tenantId()} and id = ${ctx.conv.id}`;
    ctx.conv.customer_sorted = input.sorted;
    ctx.conv.sorted_at = now;
    const data = { recorded: input.sorted ? "sorted" : "not sorted" };
    await audit(ctx, { kind: "rule", tool: NOTE, summary: `${NOTE} · ${input.sorted ? "customer said it's sorted" : "customer said it isn't sorted"} · "${input.said.slice(0, 100)}"`, input, result: data });
    return { ok: true, data };
  },
};
