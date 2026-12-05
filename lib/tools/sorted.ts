import type { StreamEvent } from "../toolkit.ts";
import { tenantId } from "../tenant.ts";
import type { Conversation } from "../session.ts";
import type { Sql } from "../db.ts";

// Did the customer say they were sorted? (Dec 5, Tomi asked how "Resolved by Alexis" is known, then chose "Both".)
// After Alexis's answer the app asks (maybeAskSorted): the app and the website chat show "Yes, that's sorted" and
// "I still need help"; on email and WhatsApp the customer answers in words. Their answer is recorded in code
// (recordSortedAnswer, from runTurn), never by Alexis's say-so. When the customer says it in their own words without being
// asked ("thanks, that's all"), the app recognises that too. (A tool for Alexis to note it herself was tried first and, in
// the scripted conversations, she recorded answers nobody gave: Dec 5.) Only a yes makes a conversation "Resolved by Alexis";
// quiet for 15 minutes without one, it is "Ended, not confirmed" (lib/cases.ts).

export { SORTED_YES_BUTTON, SORTED_NO_BUTTON } from "../sortedWords.ts";

const YES = /^\s*(yes|yeah|yep|yup|sorted|all sorted|that's sorted|thats sorted|all good|that's all|thats all|all done|perfect|great|thanks|thank you|cheers)\b[^?]{0,80}$/i;
const NO = /^\s*(no|nope|not really|not yet|i still need help|still need help|not quite)\b/i;

/** Said without being asked: a clear closing in the customer's own words ("thanks, that's all"). Never a question. */
const CLOSING = /\b(that'?s all|that is all|that'?s everything|that is everything|all sorted|that'?s sorted|that sorts it|sorted now|all good now|problem solved|that'?s all i needed|nothing else|no(thing)? more)\b/i;
export const saysSorted = (text: string) => CLOSING.test(text) && !text.includes("?") && !NO.test(text);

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
  const unasked = !asked && conv.customer_sorted !== true && saysSorted(text);
  if ((asked && answer !== undefined) || unasked) {
    const value = unasked ? true : answer!;
    await sql`update conversations set customer_sorted = ${value}, sorted_at = ${now} where tenant_id = ${tenantId()} and id = ${conv.id}`;
    conv.customer_sorted = value;
    conv.sorted_at = now;
    const summary = unasked ? `customer said it's sorted, in their own words · "${text.slice(0, 100)}"` : value ? "customer said it's sorted" : "customer said they still need help";
    await sql`insert into audit_log (tenant_id, conversation_id, tool_use_id, kind, tool, summary)
      values (${tenantId()}, ${conv.id}, ${`sorted-${now.getTime()}`}, 'rule', 'sorted_check', ${summary})`;
    return value;
  }
  if (conv.customer_sorted === true && answer !== true && !saysSorted(text)) {
    // They came back with something new: it isn't settled any more until they say so again.
    await sql`update conversations set customer_sorted = null, sorted_asked_at = null, sorted_at = null where tenant_id = ${tenantId()} and id = ${conv.id}`;
    conv.customer_sorted = null;
    conv.sorted_asked_at = null;
    conv.sorted_at = null;
  }
  return undefined;
}

/** Alexis's words for "anything else?": an offer, not a question about this request. */
const OFFER = /\b(anything else|something else|else I can|else you need|else you'd like|in the meantime)\b/i;
/** She asks the customer to do or send something ("send me those details", "could you ask them"): the request isn't settled. */
const ASKS_FOR = /\b(send me|(?<!(n't|not|never) )send\b[^.]*\bhere|please ask|could you (ask|send|tell|give|check|confirm)|can you (ask|send|tell|give|check|confirm)|let me know|reply with|I (still )?need (?!to )|ask them for|once you (send|have)|when you (send|have))\b/i;

/**
 * At the end of Alexis's turn, the app (not Alexis) decides whether to ask "Did that sort it?" (Dec 5: as a tool, the
 * scripted conversations showed Alexis calling it before writing her answer, and answers came out cut short). Asked when
 * she looked something up or acted in this turn, nothing is waiting on the customer (a form, a yes, a code), no case is open
 * with the team, and her reply asks nothing of them (a question about the request, or details to send; an "anything else?"
 * offer is fine). The app and the website chat show the buttons; email and WhatsApp get the question in words. A turn that
 * doesn't ask withdraws an earlier question still unanswered, so a later "yes" to something else isn't taken for it.
 */
export async function maybeAskSorted(sql: Sql, conversationId: string, reply: string, turnStart: Date, emit: (e: StreamEvent) => void): Promise<boolean> {
  const ask = await shouldAsk(sql, conversationId, reply.trim(), turnStart);
  if (!ask) {
    await sql`update conversations set sorted_asked_at = null
      where tenant_id = ${tenantId()} and id = ${conversationId} and sorted_asked_at is not null and customer_sorted is null`;
    return false;
  }
  const now = new Date();
  await sql`update conversations set sorted_asked_at = ${now}, customer_sorted = null, sorted_at = null where tenant_id = ${tenantId()} and id = ${conversationId}`;
  await sql`insert into audit_log (tenant_id, conversation_id, tool_use_id, kind, tool, summary)
    values (${tenantId()}, ${conversationId}, ${`sorted-ask-${now.getTime()}`}, 'rule', 'sorted_check', 'asked the customer whether that sorted it')`;
  if (ask.channel === "email" || ask.channel === "whatsapp") {
    emit({ type: "break" });
    emit({ type: "text", delta: "Did that sort it? Just reply yes or no." });
  } else {
    emit({ type: "sorted_check" });
  }
  return true;
}

async function shouldAsk(sql: Sql, conversationId: string, text: string, turnStart: Date): Promise<{ channel: string } | null> {
  if (!text) return null;
  const [c] = await sql<{ channel: string; customer_sorted: boolean | null; pending_action: { confirmed?: boolean } | null; pending_identity_tool_id: string | null; pending_code: unknown; taken_over_by: string | null; awaiting_team: string | null }[]>`
    select channel, customer_sorted, pending_action, pending_identity_tool_id, pending_code, taken_over_by, awaiting_team
    from conversations where tenant_id = ${tenantId()} and id = ${conversationId}`;
  if (!c || c.customer_sorted === true || c.taken_over_by || c.awaiting_team) return null;
  if ((c.pending_action && !c.pending_action.confirmed) || c.pending_identity_tool_id || c.pending_code) return null;
  const [open] = await sql`select 1 from escalations where tenant_id = ${tenantId()} and conversation_id = ${conversationId} and status = 'open' limit 1`;
  if (open) return null;
  const [did] = await sql`select 1 from audit_log where tenant_id = ${tenantId()} and conversation_id = ${conversationId}
    and created_at >= ${turnStart} and kind in ('lookup', 'action') limit 1`;
  if (!did) return null;
  // She asks the customer something about this request ("Is this the payment you mean?") or for details: wait for that.
  const sentences = text.split(/(?<=[.!?:])\s+/);
  if (sentences.some((q) => q.trim().endsWith("?") && !OFFER.test(q))) return null;
  if (ASKS_FOR.test(text)) return null;
  return { channel: c.channel };
}
