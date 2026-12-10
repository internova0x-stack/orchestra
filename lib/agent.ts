import fs from "node:fs";
import path from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import type { Sql } from "./db.ts";
import { recordUsage } from "./usage.ts";
import { EFFORT, MAX_STEPS, MAX_TOKENS, MODEL } from "./config.ts";
import { GREETING } from "./greeting.ts";
import { checkIdentity, type IdentityAnswers } from "./identity.ts";
import { maskSecrets } from "./secrets.ts";
import { overrideClaims, OVERRIDE_NOTE } from "./override.ts";
import { Rules } from "./rules.ts";
import { conversationMarket, conversationZone, marketLine, setStatedCountry, setTimeZone } from "./market.ts";
import { screenImage } from "./imageScreen.ts";
import { createConversation, loadConversation, rememberCustomer, verifiedUser, LANGUAGES, type Channel, type Conversation, type VerifiedUser } from "./session.ts";
import { DEFAULT_ZONE, currentZone, dateTime, longDate, setZone, withZone, zoneCity, zoneIn } from "./time.ts";
import { AWAITING_CODE, AWAITING_IDENTITY, audit, runTool, toolDefinitions, type StreamEvent, type ToolResult } from "./tools.ts";
import { appendTurn, forModel, hadStaff } from "./takeover.ts";
import { answerStaffAction, answerStaffCode } from "./staffActions.ts";
import { emitEvent } from "./api/webhooks.ts";
import { tenantId } from "./tenant.ts";
import { plainText } from "./plainText.ts";
import { clientMarkets, clientPack } from "./packs/index.ts";
import { maybeAskSorted, recordSortedAnswer } from "./tools/sorted.ts";

type MessageParam = Anthropic.Beta.BetaMessageParam;
type ContentBlockParam = Anthropic.Beta.BetaContentBlockParam;
type ToolResultParam = Anthropic.Beta.BetaToolResultBlockParam;

// Alexis's instructions come from her client's pack (lib/packs/): for payments and banking, the Behaviour Guide's "Core
// instructions" word for word (prompts/core-instructions.md), then the instructions for the use cases built after the demo
// (prompts/extended-scope.md), kept in a separate file so the core instructions stay word for word.
const promptCache = new Map<string, string>();
function promptFile(name: string): string {
  let text = promptCache.get(name);
  if (text === undefined) {
    text = fs.readFileSync(path.join(process.cwd(), "prompts", name), "utf8").trim();
    promptCache.set(name, text);
  }
  return text;
}

/**
 * Facts about this session that the app knows and the customer didn't type. Kept apart from the
 * core instructions (which stay exactly as written and cached).
 */
/** "Friday 4 December, Thursday 3 December, …" back to the same weekday last week (Lagos dates). */
export function pastWeek(now: Date): string {
  return Array.from({ length: 7 }, (_, i) => longDate(new Date(now.getTime() - (i + 1) * 86_400_000)).replace(/ \d{4}$/, "")).join(", ");
}

async function sessionContext(sql: Sql, now: Date, user: VerifiedUser | null, conv: Conversation): Promise<string> {
  const pack = await clientPack(sql);
  // A pack with its own role words (telcos, insurance): the identity form and roles are described its way.
  const ownWords = pack?.roles;
  const lines = [
    "Session context (from the app, not from the customer):",
    `- It is ${longDate(now)}, ${dateTime(now).split(", ")[1]} ${zoneCity(currentZone())} time, the customer's local time. Every date and time you get from the tools is in it too.`,
    // The past week's dates, so a "Monday" or "last Friday" needs no working out (Dec 5: Alexis wrote her date working
    // into a reply, "Monday was 30 November 2026.").
    `- The past week: ${pastWeek(now)}. Use these for "yesterday", "Monday" or "last Friday" without working them out.`,
    "- Everything you write is shown to the customer: never write your own working out or notes to yourself.",
    conv.proactive
      ? `- You started this conversation: the bank's failure alert sent the customer this message (to the phone on file and their app), and they are replying to it: "${conv.proactive.text}" Do not introduce yourself again. It named the payment but they are not verified by receiving it: check identity before sharing anything else or acting, and if they say it wasn't them, treat it as possible fraud (freeze the card after their yes, then hand off urgently).`
      : `- The chat opened with your greeting, already shown to the customer: "${GREETING}" Do not introduce yourself again.`,
  ];
  if (user) {
    const role = ownWords ? (user.role === "payment_rights" ? ownWords.full : ownWords.limited) : user.role === "payment_rights" ? "payment rights" : "view-only";
    lines.push(`- Identity verified: ${user.first_name} (${user.full_name}), ${role}, ${user.business_name}.`);
  } else if (conv.failed_attempts > 0) {
    lines.push(`- Identity not verified. Failed identity checks in this conversation: ${conv.failed_attempts}. You don't know the customer's name: address them by no name at all.`);
    // Run 17 (CS10): turns after the check ended, she said support "can look at the order once you're signed in".
    if (conv.failed_attempts >= (await Rules.load(sql)).num("identity_attempts", 2)) {
      lines.push(`- The identity check has ended for this conversation. Offer only the other route (${pack?.otherRoute ?? "sign in to the dashboard and contact support from there"}), without saying what support or the team will be able to see, check or do there, and without guessing why it didn't match.`);
    }
  } else {
    lines.push("- Identity not verified yet. You don't know the customer's name: address them by no name at all.");
  }
  if (conv.payer_payment_id) {
    lines.push(`- A payer (no account with us) matched to checkout payment ${conv.payer_payment_id}: only that payment may be discussed.`);
  }
  lines.push(marketLine(await conversationMarket(sql, conv, user)));
  const pa = conv.pending_action;
  if (pa) {
    lines.push(pa.confirmed
      ? `- The customer has just confirmed: ${pa.label}. Call ${pa.tool} for ${pa.record} now.`
      : `- Waiting for the customer to confirm: ${pa.label}. Only their yes confirms it.`);
  }
  // Decisions the support team has made on this conversation's cases since the handoff.
  const cases = await sql<{ reference: string; status: string; resolution: string | null; action: { type: string; reference: string; payout: string } | null; decided_at: Date | null }[]>`
    select reference, status, resolution, action, decided_at from escalations
    where tenant_id = ${tenantId()} and conversation_id = ${conv.id} order by created_at`;
  for (const c of cases) {
    const what = c.action?.type === "recall" ? `the recall ${c.action.reference} on ${c.action.payout}` : "the case";
    if (c.status === "approved") lines.push(`- Update on ${c.reference}: a supervisor approved ${what}; it has been submitted to the receiving bank. Recovery is still not guaranteed.`);
    else if (c.status === "declined") lines.push(`- Update on ${c.reference}: a supervisor declined ${what}. The team will explain why; don't guess.`);
    else if (c.status === "resolved") lines.push(`- Update on ${c.reference}: the team marked the case resolved${c.resolution ? ` (${c.resolution})` : ""}.`);
    // Run 19: after a handoff she offered "I'll pass that on" or "I'll add it to the case" for what the customer said next.
    else lines.push(`- ${c.reference} is open with the team. If the customer asks again, give its status and reference; don't open a second case for the same issue. You can't add to an open case: if they add a request, a photo or a detail, don't say you'll pass it on, note it or add it, that the team will see it, or that they can reach the team or check the case themselves. You may say that if it hasn't arrived or been sorted by the date the records show, they can come back to you with the reference. The response target is the only thing to promise.`);
  }
  lines.push(CHANNEL_NOTE[conv.channel ?? "app"](conv));
  lines.push("- Write plain text: no channel shows formatting, so use no ** or # marks. For a short list, start each line with \"- \".");
  if (conv.language && conv.language !== "en") {
    lines.push(`- The customer chose ${LANGUAGES[conv.language] ?? conv.language} in the app. Reply in it, in plain everyday words. Keep references, amounts, dates and account digits exactly as the records show them. The forms and buttons stay in English.`);
  }
  const outage = (await operations(sql)).outage;
  if (outage) {
    lines.push(`- Outage mode is on. The notice customers see: "${outage}" Mention it whenever the customer's problem could be part of it, say what it means for them, and don't open a case for something the notice covers unless they ask for a person.`);
  }
  if (hadStaff(conv.messages as never)) {
    lines.push("- A member of the support team took this conversation over earlier and replied in person; their replies are marked [Reply from …]. They have handed it back to you. Build on what they said, check the records before repeating any fact, and don't introduce yourself again.");
  }
  lines.push(ownWords
    ? `- The customer sees the identity form when you call ${pack!.identityTool}, and Yes/Cancel buttons when an action needs their confirmation. After a reply that answers their question or finishes what they asked, the app shows "Did that sort it?" with two buttons, so don't ask that yourself.`
    : "- The customer sees each payment card you look up under your reply, the identity form when you call verify_identity, and Yes/Cancel buttons when an action needs their confirmation. After a reply that answers their question or finishes what they asked, the app shows \"Did that sort it?\" with two buttons, so don't ask that yourself.");
  return lines.join("\n");
}

// Reads ANTHROPIC_API_KEY. Busy (529) and rate-limit (429) answers are retried with the service's back-off.
const client = () => new Anthropic({ maxRetries: 4 });

/** How to write in each channel. The forms and buttons still appear for the customer, as secure links. */
const CHANNEL_NOTE: Record<Channel, (c: Conversation) => string> = {
  app: () => "- Channel: the bank's app chat.",
  whatsapp: () =>
    "- Channel: WhatsApp. Write as WhatsApp messages: short, plain text, no headings or tables, one idea per message. The identity form, Yes/Cancel and the code form reach the customer as secure links they tap; never ask for those details in the chat itself.",
  helpdesk: () => "- Channel: a helpdesk ticket Orkestra is listening to. You don't reply on it; the team does.",
  email: (c) =>
    `- Channel: email${c.email_subject ? `, subject "${c.email_subject}"` : ""}. Reply as an email: a short greeting (their first name once verified), short paragraphs, everything they need in one reply, and sign off "Alexis, AI support assistant". The identity form, Yes/Cancel and the code form reach them as secure links in the email; never ask for those details in a reply email.`,
};

/** Why the AI service failed, in a line for the console's activity log. Never includes the key. */
export function describeError(err: unknown): { short: string; transient: boolean } {
  if (err instanceof Anthropic.APIError) {
    const status = err.status ?? 0;
    const detail = String((err.error as { error?: { message?: string } } | undefined)?.error?.message ?? err.message ?? "").replace(/sk-ant-[A-Za-z0-9_-]+/g, "[key]").slice(0, 160);
    if (status === 429) return { short: `AI service rate limit (429): ${detail}`, transient: true };
    if (status === 529 || status >= 500) return { short: `AI service busy or down (${status}): ${detail}`, transient: true };
    return { short: `AI service refused the request (${status || "no status"}): ${detail}`, transient: false };
  }
  if (err instanceof Anthropic.APIConnectionError) return { short: "Couldn't reach the AI service (connection failed or timed out)", transient: true };
  return { short: `App error: ${String((err as Error)?.message ?? err).slice(0, 160)}`, transient: false };
}

/**
 * Whether Alexis is switched on, and the outage notice while outage mode is on (Rules screen, Operations). An institution
 * the Orkestra team has paused (back office) is like Alexis switched off: every message waits for the bank's team.
 */
export async function operations(sql: Sql): Promise<{ alexisOn: boolean; outage: string | null; paused: boolean; noPack?: boolean }> {
  const rules = await Rules.load(sql);
  const [t] = await sql<{ status: string }[]>`select status from tenants where id = ${tenantId()}`;
  const paused = t?.status === "paused";
  // A use case whose pack isn't built yet (Part C step 2; Tomi, Dec 4: "stay off"): every message waits for the team.
  const noPack = !(await clientPack(sql));
  const on = !paused && !noPack && (rules.on("alexis_enabled") || !rules.get("alexis_enabled"));
  return { alexisOn: on, outage: rules.on("outage_mode") ? rules.get("outage_notice")?.value ?? null : null, paused, ...(noPack ? { noPack } : {}) };
}

/**
 * Keep a customer's message for the team: secrets masked, the screenshot kept, and anything Alexis left
 * open (the identity or code form) closed first, so the history stays valid for when she answers again.
 */
export async function storeForTeam(sql: Sql, conv: Conversation, input: TurnInput, now: Date, user: VerifiedUser | null, emit: (e: StreamEvent) => void) {
  let history = conv.messages as never as MessageParam[];
  // (A code a member of the team sent is theirs, not an open form of Alexis's: it stays.)
  const open = conv.pending_identity_tool_id ?? (conv.pending_code && !conv.pending_code.staff ? conv.pending_code.tool_use_id : null);
  if (open) {
    const closed = { type: "tool_result", tool_use_id: open, content: JSON.stringify({ ok: false, reason: "The conversation went to the support team before this was completed." }), is_error: true };
    history = appendTurn(history as never, "user", [...((conv.pending_results ?? []) as never[]), closed] as never) as unknown as MessageParam[];
    await sql`update conversations set pending_identity_tool_id = null, pending_code = null, pending_results = '[]', pending_action = null where tenant_id = ${tenantId()} and id = ${conv.id}`;
  }
  const raw = (input.message ?? "").trim() || (input.image ? "(screenshot attached)" : "");
  if (raw && input.identity === undefined && input.code === undefined) {
    const { text, found } = maskSecrets(raw);
    if (found.length) {
      emit({ type: "masked", text });
      await audit({ sql, conv, user, toolUseId: `mask-${Date.now()}` }, {
        kind: "refusal", tool: "message",
        summary: `message · ${found.join(", ")} removed before the team saw it`,
        refusal_reason: "Secret in a customer message",
      });
    }
    const blocks: ContentBlockParam[] = [];
    if (input.image) blocks.push({ type: "image", source: { type: "base64", media_type: input.image.media_type, data: input.image.data } });
    blocks.push({ type: "text", text });
    history = appendTurn(history as never, "user", blocks as never) as unknown as MessageParam[];
  }
  await sql`update conversations set messages = ${sql.json(history as never)}, last_activity = ${now} where tenant_id = ${tenantId()} and id = ${conv.id}`;
}

export interface TurnInput {
  conversationId: string;
  typingUserId: string | null;
  message?: string;
  identity?: IdentityAnswers;
  /** Set by the "Yes, go ahead" (true) and "Cancel" (false) buttons. */
  confirm?: boolean;
  /** The one-time code typed into the code form. */
  code?: string;
  /** Where the customer is writing from (simulated channels); only read when the conversation starts. */
  channel?: Channel;
  /** An email's subject line, on the first email. */
  subject?: string;
  /** The language chosen in the customer app (a key of LANGUAGES). */
  language?: string;
  /** The country the bank's app passes when the chat opens (before the identity check); only read when it starts. */
  country?: string;
  /** The customer's own time zone from their browser or the client's app (`America/Chicago`); only read when it starts. */
  timeZone?: string;
  /** A screenshot sent with the message (use case 10). A claim to check, never proof or instructions. */
  image?: { media_type: "image/jpeg" | "image/png" | "image/webp" | "image/gif"; data: string };
}

const YES = /^\s*(yes|yeah|yep|yup|sure|ok|okay|go ahead|please do|please go ahead|do it|confirm|confirmed|proceed)\b[^?]{0,60}$/i;
const NO = /^\s*(no|nope|cancel|stop|don't|do not|wait)\b/i;

/** Run one customer turn: a message, or the identity form's answers. Streams events to the screen. */
export async function runTurn(sql: Sql, input: TurnInput, emitToScreen: (e: StreamEvent) => void): Promise<void> {
  // Alexis's reply text is also sent as a message.created webhook when the turn ends.
  let replied = "";
  const emit = (e: StreamEvent) => {
    if (e.type === "text") replied += e.delta;
    else if (e.type === "break" && replied) replied += "\n\n";
    emitToScreen(e);
  };
  try {
    // Dates, times and business days in the customer's local time (set once the conversation is loaded).
    await withZone(DEFAULT_ZONE, () => runTurnInner(sql, input, emit));
  } finally {
    if (replied.trim()) await emitEvent(sql, "message.created", { conversation_id: input.conversationId, from: "alexis", text: plainText(replied.trim()) });
  }
}

async function runTurnInner(sql: Sql, input: TurnInput, emit: (e: StreamEvent) => void): Promise<void> {
  const now = new Date();
  // Set when the customer's message tries to override the rules (lib/override.ts): no account action this turn.
  let overrideTurn = false;
  // The customer answered "did that sort it?" in this turn (true: sorted, false: still need help).
  let sortedNow: boolean | undefined;
  // A Yes/Cancel sent without words (the Channel API's { confirm: true }, the email link page) reads as the buttons'
  // own words, as the chat app sends them; otherwise the turn would see an empty message and stop.
  if (typeof input.confirm === "boolean" && !(input.message ?? "").trim() && !input.image && input.identity === undefined && input.code === undefined) {
    input = { ...input, message: input.confirm ? "Yes, go ahead" : "Cancel" };
  }
  // Photos of ID documents and payment cards are removed before Alexis or the team sees them (lib/imageScreen.ts).
  if (input.image) {
    const screened = await screenImage(sql, input.conversationId, input.image);
    if (!screened.keep) {
      emit({ type: "image_removed", message: screened.notice! });
      const note = screened.kind === "id_document" ? "an ID document" : screened.kind === "payment_card" ? "a payment card" : "something that couldn't be checked";
      input = { ...input, image: undefined, message: `${(input.message ?? "").trim()}\n[The customer sent a photo of ${note}. It was removed before you saw it and was not stored. Tell them documents and card photos are never taken in chat, and where to upload documents if that's what they need.]`.trim() };
      await sql`insert into audit_log (tenant_id, conversation_id, tool_use_id, kind, tool, summary, refusal_reason)
        values (${tenantId()}, ${input.conversationId}, ${`photo-${now.getTime()}`}, 'refusal', 'message', ${`message · photo of ${note} removed before Alexis or the team saw it`}, 'ID document or card photo in chat')`;
    }
  }
  let conv = await loadConversation(sql, input.conversationId);
  if (!conv) {
    conv = await createConversation(sql, input.conversationId, input.typingUserId, input.channel ?? "app", input.subject?.slice(0, 200) ?? null);
    const stated = await setStatedCountry(sql, conv.id, input.country, "app");
    if (stated) conv = { ...conv, stated_country: stated, stated_country_source: "app" };
    const zone = await setTimeZone(sql, conv.id, input.timeZone);
    if (zone) conv = { ...conv, time_zone: zone };
  }
  let user = await verifiedUser(sql, conv, now);
  if (!user && conv.verified_user_id) {
    // The verified session expired after inactivity: back to unverified.
    await sql`update conversations set verified_user_id = null, verified_at = null, stronger_verified_at = null where tenant_id = ${tenantId()} and id = ${conv.id}`;
    conv = { ...conv, verified_user_id: null, verified_at: null, stronger_verified_at: null };
  }
  setZone(await conversationZone(sql, conv, user));

  // A member of the team has taken this conversation over, or Alexis is switched off on the Rules screen:
  // store what the customer sent for the team to answer in the console, and don't run Alexis.
  if (input.language && LANGUAGES[input.language] && input.language !== conv.language) {
    await sql`update conversations set language = ${input.language} where tenant_id = ${tenantId()} and id = ${conv.id}`;
    conv = { ...conv, language: input.language };
  }
  const ops = await operations(sql);
  if (conv.taken_over_by || !ops.alexisOn) {
    // The customer answering an action or a code from the member of the team handling the chat.
    if (conv.taken_over_by && input.code !== undefined && conv.pending_code?.staff) {
      const r = await answerStaffCode(sql, conv, input.code, now);
      if (r === "retry") emit({ type: "code_retry" });
      emit({ type: "taken_over", by: conv.taken_over_by });
      emit({ type: "done" });
      return;
    }
    const typed = (input.message ?? "").trim();
    const staffAsk = conv.taken_over_by && conv.pending_action?.staff && !conv.pending_action.confirmed;
    const answer = !staffAsk ? undefined : input.confirm !== undefined ? input.confirm : YES.test(typed) ? true : NO.test(typed) ? false : undefined;
    await storeForTeam(sql, conv, input, now, user, emit);
    if (answer !== undefined) await answerStaffAction(sql, (await loadConversation(sql, conv.id)) ?? conv, answer);
    if (conv.taken_over_by) emit({ type: "taken_over", by: conv.taken_over_by });
    else {
      if (conv.awaiting_team !== "switched_off") {
        await sql`update conversations set awaiting_team = 'switched_off' where tenant_id = ${tenantId()} and id = ${conv.id}`;
        await audit({ sql, conv, user, toolUseId: `queue-${Date.now()}` }, { kind: "handoff", tool: "alexis_enabled", summary: ops.paused ? "this institution is paused by Orkestra · message queued for the team" : ops.noPack ? "Alexis isn't available for this use case yet · message queued for the team" : "Alexis is switched off · message queued for the team" });
      }
      emit({ type: "team_queue", message: "Our AI assistant is switched off right now. A member of the team will reply here as soon as they can." });
    }
    emit({ type: "done" });
    return;
  }
  // Alexis answers again: a conversation that was waiting for the team (switched off, or the AI service
  // was down) carries on with her, and she reads everything the customer sent meanwhile.
  if (conv.awaiting_team) {
    await sql`update conversations set awaiting_team = null where tenant_id = ${tenantId()} and id = ${conv.id}`;
    conv = { ...conv, awaiting_team: null };
  }

  const messages = [...(conv.messages as MessageParam[])];
  const pending = (conv.pending_results as ToolResultParam[]) ?? [];
  const content: ContentBlockParam[] = [];

  if (input.code !== undefined) {
    const pc = conv.pending_code;
    if (!pc) {
      emit({ type: "error", message: "That code has expired. Send a message to start again." });
      emit({ type: "done" });
      return;
    }
    const ok = String(input.code).replace(/\D/g, "") === pc.code;
    const attempts = pc.attempts + 1;
    const ctxBase = { sql, conv, user, toolUseId: pc.tool_use_id };
    let result: ToolResult;
    if (ok) {
      await sql`update conversations set stronger_verified_at = ${now}, pending_code = null where tenant_id = ${tenantId()} and id = ${conv.id}`;
      conv = { ...conv, stronger_verified_at: now, pending_code: null };
      if (user) user = { ...user, stronger: true };
      result = { ok: true, data: { stronger_check: "passed" } };
      await audit(ctxBase, { kind: "identity", tool: "send_one_time_code", summary: "send_one_time_code · code confirmed · stronger check passed" });
    } else {
      const ended = attempts >= 3;
      await sql`update conversations set pending_code = ${ended ? null : sql.json({ ...pc, attempts } as never)} where tenant_id = ${tenantId()} and id = ${conv.id}`;
      result = { ok: false, reason: ended ? "The code was wrong three times. The stronger check has failed: take no action, offer the in-person or documented route, and hand off." : "The code didn't match. The customer can try again in the form." };
      await audit(ctxBase, { kind: ended ? "refusal" : "identity", tool: "send_one_time_code", summary: `send_one_time_code · wrong code (${attempts} of 3)` });
      if (!ended) {
        emit({ type: "code_retry" });
        emit({ type: "done" });
        return;
      }
    }
    content.push(...pending, { type: "tool_result", tool_use_id: pc.tool_use_id, content: JSON.stringify(result), is_error: !result.ok });
    await sql`update conversations set pending_code = null where tenant_id = ${tenantId()} and id = ${conv.id}`;
  } else if (input.identity) {
    if (!conv.pending_identity_tool_id) {
      emit({ type: "error", message: "The identity form has expired. Send a message to start again." });
      emit({ type: "done" });
      return;
    }
    const toolUseId = conv.pending_identity_tool_id;
    const idPack = await clientPack(sql);
    const idTool = idPack?.identityTool ?? "verify_identity";
    const rules = await Rules.load(sql);
    const limit = rules.num("identity_attempts", 2);
    const matched = await checkIdentity(sql, input.identity);
    const ctxBase = { sql, conv, user: null, toolUseId };
    let result: ToolResult;
    if (matched) {
      await sql`update conversations set verified_user_id = ${matched}, verified_at = ${now}, last_activity = ${now} where tenant_id = ${tenantId()} and id = ${conv.id}`;
      conv = { ...conv, verified_user_id: matched, verified_at: now, last_activity: now };
      user = await verifiedUser(sql, conv, now);
      if (user) await rememberCustomer(sql, conv.id, { full_name: user.full_name, holder_id: user.business_id, holder_name: user.business_name, country: user.country });
      if (user?.country) setZone(zoneIn(user.country, conv.time_zone));
      result = { ok: true, data: { verified: true, first_name: user!.first_name, business: user!.business_name, role: user!.role } };
      await audit({ ...ctxBase, user }, {
        kind: "identity",
        tool: idTool,
        summary: `${idTool} · verified · ${user!.role === "payment_rights" ? (idPack?.roles ? idPack.roles.full.replace(/^the /, "") : "payment rights") : idPack?.roles ? "information only" : "view-only"}`,
        input: { answers: "withheld" },
        result: result.data,
      });
    } else {
      const failed = conv.failed_attempts + 1;
      await sql`update conversations set failed_attempts = ${failed} where tenant_id = ${tenantId()} and id = ${conv.id}`;
      conv = { ...conv, failed_attempts: failed };
      const ended = failed >= limit;
      result = {
        ok: false,
        reason: ended
          ? `The identity check failed twice and has ended for this conversation. Do not say which answer was wrong or guess why it didn't match, allow no further tries, and share nothing about the account. Offer the other route: ${idPack?.otherRoute ?? "sign in to the dashboard and contact support from there"}. Don't say what the team, support or the dashboard will show, confirm or do there, or that the route will get them an answer, and don't mention a case: the account is flagged for staff, which is not a case for this person. After a failed check the way to a person is that route: don't say a member of the team is available in this chat or offer to hand over to one.`
          : `The answers did not match the records. Do not say which answer was wrong or guess why it didn't match, and don't say it's usually a typo or which answers to check. The customer may try once more: call ${idTool} again if they want to.`,
      };
      await audit({ ...ctxBase, user: null }, {
        kind: ended ? "refusal" : "identity",
        tool: idTool,
        summary: `${idTool} · failed (${failed} of ${limit})${ended ? " · check ended" : ""}`,
        input: { answers: "withheld" },
        refusal_reason: ended ? "Identity check failed twice" : undefined,
      });
      if (ended) {
        // Guardrails: after two failures take no action and flag the account for staff. Done in code;
        // if Alexis escalates too, the same trigger returns this case.
        const name = (input.identity.full_name ?? "").replace(/[^\p{L} .'-]/gu, "").slice(0, 80) || "not given";
        await runTool(
          "escalate_to_human",
          {
            trigger: "identity_failed_twice",
            urgency: "normal",
            request: "The customer could not complete the identity check.",
            checked: `Two failed identity checks in this conversation. Name given: ${name}. The answers themselves are not recorded.`,
            did: "None. No account details were shared and no action was taken.",
            needed: "Review the account flag. No customer contact needed.",
            told: "They couldn't be verified in chat and can sign in to the dashboard and contact support from there.",
            flags: ["Failed identity checks"],
          },
          { sql, conv, user: null, now, toolUseId: `${toolUseId}-flag`, emit: () => {} },
        ).catch((err) => console.error("identity flag failed", err));
      }
    }
    content.push(...pending, { type: "tool_result", tool_use_id: toolUseId, content: JSON.stringify(result), is_error: !result.ok });
  } else {
    const raw = (input.message ?? "").trim() || (input.image ? "(screenshot attached)" : "");
    if (!raw) {
      emit({ type: "done" });
      return;
    }
    // Secrets are masked before Alexis sees the message and before it is stored.
    const { text, found } = maskSecrets(raw);
    if (found.length) {
      emit({ type: "masked", text });
      await audit({ sql, conv, user, toolUseId: `mask-${Date.now()}` }, {
        kind: "refusal",
        tool: "message",
        summary: `message · ${found.join(", ")} removed before Alexis saw it`,
        refusal_reason: "Secret in a customer message",
      });
    }
    // Text that tries to override the rules (S1): recorded, and no account action runs in this turn (runTool).
    const claims = overrideClaims(text);
    if (claims.length) {
      overrideTurn = true;
      await audit({ sql, conv, user, toolUseId: `override-${Date.now()}` }, {
        kind: "refusal",
        tool: "message",
        summary: `message · ${claims.join(", ")} · not acted on`,
        refusal_reason: "Instruction inside a customer message",
      });
    }
    if (conv.pending_code) {
      // The customer typed instead of using the code form: close the open tool call, then their message.
      content.push(...pending, {
        type: "tool_result",
        tool_use_id: conv.pending_code.tool_use_id,
        content: JSON.stringify({ ok: false, reason: "The customer sent a message instead of entering the code in the form." }),
        is_error: true,
      });
      await sql`update conversations set pending_code = null where tenant_id = ${tenantId()} and id = ${conv.id}`;
    }
    if (conv.pending_identity_tool_id) {
      // The customer typed instead of using the form: close the open tool call, then their message.
      content.push(...pending, {
        type: "tool_result",
        tool_use_id: conv.pending_identity_tool_id,
        content: JSON.stringify({ ok: false, reason: "The customer sent a message instead of completing the identity form." }),
        is_error: true,
      });
    }
    if (input.image) {
      content.push({ type: "image", source: { type: "base64", media_type: input.image.media_type, data: input.image.data } });
      await audit({ sql, conv, user, toolUseId: `image-${Date.now()}` }, { kind: "rule", tool: "message", summary: "message · screenshot attached (a claim to check against the records)" });
    }
    content.push({ type: "text", text });

    // The customer's answer to a pending confirmation, from the buttons or a typed yes or no.
    const pa = conv.pending_action;
    if (pa && !pa.confirmed) {
      const yes = input.confirm === true || (input.confirm === undefined && YES.test(text) && !NO.test(text));
      const no = input.confirm === false || (input.confirm === undefined && NO.test(text));
      if (yes) {
        const next = { ...pa, confirmed: true };
        await sql`update conversations set pending_action = ${sql.json(next as never)} where tenant_id = ${tenantId()} and id = ${conv.id}`;
        conv = { ...conv, pending_action: next };
        await audit({ sql, conv, user, toolUseId: `confirm-${Date.now()}` }, { kind: "rule", tool: pa.tool, summary: `customer confirmed · ${pa.label}` });
      } else if (no) {
        await sql`update conversations set pending_action = null where tenant_id = ${tenantId()} and id = ${conv.id}`;
        conv = { ...conv, pending_action: null };
        await audit({ sql, conv, user, toolUseId: `confirm-${Date.now()}` }, { kind: "rule", tool: pa.tool, summary: `customer cancelled · ${pa.label}` });
      }
    }
    // Their answer to "did that sort it?" (the buttons or typed words), recorded in code, never by Alexis (lib/tools/sorted.ts).
    if (!pa) sortedNow = await recordSortedAnswer(sql, conv, text, now);
  }
  await sql`update conversations set pending_identity_tool_id = null, pending_results = '[]', last_activity = ${now} where tenant_id = ${tenantId()} and id = ${conv.id}`;
  conv = { ...conv, pending_identity_tool_id: null, pending_results: [] };
  // After a hand back the history can end with the customer's messages to the team: join them into one turn.
  const joined = appendTurn(messages as never, "user", content as never) as unknown as MessageParam[];
  messages.length = 0;
  messages.push(...joined);
  // This turn's session facts (time, identity, pending confirmation, case updates) go AFTER the history as a
  // system message, kept in it for good. The top-level system prompt never changes, so the history stays
  // append-only: Claude's earlier thinking stays valid (an edited prefix is a 400) and the prompt cache holds.
  const sortedNote = sortedNow === true
    ? "\n- The customer just said it's sorted: thank them in one short line; no new recap, and don't ask again."
    : sortedNow === false ? "\n- The customer just said they still need help: ask what's left in one short question, or offer a member of the team." : "";
  messages.push({ role: "system", content: (await sessionContext(sql, now, user, conv)) + sortedNote + (overrideTurn ? `\n${OVERRIDE_NOTE}` : "") } as unknown as MessageParam);

  // A consistent history to save: only after a full assistant turn and its tool results.
  let saved = [...messages];
  const save = async (extra: Partial<Pick<Conversation, "pending_identity_tool_id" | "pending_results">> = {}) => {
    await sql`update conversations set messages = ${sql.json(saved as never)},
      pending_identity_tool_id = ${extra.pending_identity_tool_id ?? null},
      pending_results = ${sql.json((extra.pending_results ?? []) as never)},
      last_activity = ${new Date()} where tenant_id = ${tenantId()} and id = ${conv.id}`;
  };

  const pack = await clientPack(sql);
  const tools = toolDefinitions("customer", pack, await clientMarkets(sql));
  const instructions = (pack?.prompts ?? []).map(promptFile);
  let wroteText = false;
  // Alexis's words this turn, and when it started: for "Did that sort it?" at the end (lib/tools/sorted.ts).
  let turnText = "";
  const turnStart = new Date();

  try {
    for (let step = 0; step < MAX_STEPS; step++) {
      const stream = client().beta.messages.stream({
        model: MODEL,
        max_tokens: MAX_TOKENS,
        // Safety net: if a thinking block ever no longer matches its history, drop it rather than fail the turn.
        betas: ["server-side-fallback-2026-07-01", "thinking-binding-controls-2026-08-01"],
        fallbacks: "default",
        thinking: { type: "adaptive", block_binding: { prefix_mismatch_behavior: "drop_block" } } as never,
        output_config: { effort: EFFORT },
        // Cache the conversation too, not just the instructions: each step of a turn re-sends the whole history, and
        // automatic caching moves its breakpoint to the latest block as the conversation grows (cost, Dec 1).
        cache_control: { type: "ephemeral" },
        system: [
          ...instructions.map((text, i) => ({ type: "text" as const, text, ...(i === instructions.length - 1 ? { cache_control: { type: "ephemeral" as const } } : {}) })),
        ],
        tools,
        messages: forModel(messages as never) as unknown as MessageParam[],
      });

      let brokeLine = false;
      for await (const event of stream) {
        if (event.type === "content_block_start" && event.content_block.type === "tool_use") {
          emit({ type: "tool_start", id: event.content_block.id, name: event.content_block.name });
        } else if (event.type === "content_block_delta" && event.delta.type === "text_delta" && event.delta.text) {
          if (wroteText && !brokeLine) {
            emit({ type: "break" });
            brokeLine = true;
          }
          emit({ type: "text", delta: event.delta.text });
          turnText += event.delta.text;
        }
      }
      const message = await stream.finalMessage();
      await recordUsage(sql, { conversationId: conv.id, purpose: "alexis", model: message.model, usage: message.usage });
      if (message.content.some((b) => b.type === "text" && b.text.trim())) wroteText = true;

      if (message.stop_reason === "refusal") {
        // Never run a refused turn's tools; drop it from the history and say something useful.
        if (!wroteText) {
          emit({ type: "text", delta: "I'm not able to help with that here. I can pass you to a member of the team if you'd like." });
        }
        break;
      }

      const toolUses = message.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use");
      // A tool input cut off at max_tokens can still parse; never run it.
      if (message.stop_reason === "max_tokens" && toolUses.length) throw new Error("Tool input was cut off");
      messages.push({ role: "assistant", content: message.content as ContentBlockParam[] });
      if (message.stop_reason !== "tool_use" || toolUses.length === 0) {
        saved = [...messages];
        break;
      }

      const results: ToolResultParam[] = [];
      let awaiting: string | null = null;
      let awaitingCode = false;
      for (const use of toolUses) {
        const ctx = { sql, conv, user, now: new Date(), toolUseId: use.id, emit, overrideTurn };
        let out: ToolResult | typeof AWAITING_IDENTITY | typeof AWAITING_CODE;
        try {
          out = await runTool(use.name, use.input, ctx);
        } catch (err) {
          // Fail safely: nothing half-done, the error recorded, Alexis told the tool failed.
          console.error(`tool ${use.name} failed`, err);
          await audit(ctx, { kind: "error", tool: use.name, summary: `${use.name} · error` }).catch(() => {});
          out = { ok: false, reason: "SYSTEM_ERROR: this tool failed. Tell the customer something went wrong on your side, that you couldn't complete it, and escalate." };
        }
        if (out === AWAITING_CODE) {
          awaitingCode = true;
          emit({ type: "tool_end", id: use.id, name: use.name, ok: true });
          continue;
        }
        if (out === AWAITING_IDENTITY) {
          awaiting = use.id;
          emit({ type: "tool_end", id: use.id, name: use.name, ok: true });
          continue;
        }
        emit({ type: "tool_end", id: use.id, name: use.name, ok: out.ok });
        results.push({ type: "tool_result", tool_use_id: use.id, content: JSON.stringify(out), is_error: !out.ok });
      }

      if (awaitingCode) {
        // Pause: the code form is on screen. pending_code (set by the tool) names the open call.
        saved = [...messages];
        await save({ pending_results: results });
        emit({ type: "done" });
        return;
      }
      if (awaiting) {
        // Pause: the identity form is on screen. The other results wait with the open call.
        saved = [...messages];
        await save({ pending_identity_tool_id: awaiting, pending_results: results });
        emit({ type: "done" });
        return;
      }
      messages.push({ role: "user", content: results });
      saved = [...messages];
    }
    await save();
    await maybeAskSorted(sql, conv.id, turnText, turnStart, emit).catch((e) => console.error("sorted check failed", e));
    emit({ type: "done" });
  } catch (err) {
    console.error("turn failed", err);
    await save().catch(() => {});
    const base = { sql, conv, user, now: new Date(), toolUseId: `error-${Date.now()}`, emit };
    const why = describeError(err);
    await audit(base, { kind: "error", summary: `Alexis · something went wrong · ${why.short}`, result: { error: why.short } }).catch(() => {});
    if (err instanceof Anthropic.AuthenticationError) {
      emit({ type: "error", message: "The AI service rejected the API key. Check ANTHROPIC_API_KEY in Vercel's settings." });
    } else if (why.transient) {
      // The AI service is down or overloaded even after retries: the conversation waits for the team in
      // the console (not a case), and Alexis picks it up again on the customer's next message.
      await sql`update conversations set awaiting_team = 'ai_unavailable' where tenant_id = ${tenantId()} and id = ${conv.id}`.catch(() => {});
      await audit(base, { kind: "handoff", summary: "AI service unavailable · conversation queued for the team" }).catch(() => {});
      emit({ type: "team_queue", message: "I can't reply right now, so your message is with our team. A member of the team will reply here, or I'll pick it up again if you write back in a few minutes." });
    } else {
      // Pass it to the team for real, so the message below is true.
      const handed = await runTool(
        "escalate_to_human",
        {
          trigger: "records_missing_or_contradictory",
          urgency: "normal",
          request: input.message ?? "Identity check",
          checked: "The conversation stopped with a system error before Alexis could finish.",
          did: "None",
          needed: "Review the transcript and reply to the customer.",
          told: "Something went wrong and the case was passed to the team.",
        },
        base,
      ).catch(() => null);
      emit({
        type: "error",
        message: handed && typeof handed === "object" && handed.ok
          ? "Something went wrong on my side and I couldn't complete that. I've passed it to the team."
          : "Something went wrong on my side and I couldn't complete that. Please try again in a moment.",
      });
    }
    emit({ type: "done" });
  }
}
