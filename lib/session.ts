import { opensInSandbox } from "./sandbox.ts";
import { customerById } from "./customer.ts";
import type { Sql } from "./db.ts";
import type { Role } from "./auth.ts";
import { SESSION_IDLE_MINUTES } from "./config.ts";
import { tenantId } from "./tenant.ts";

export interface Conversation {
  id: string;
  typing_user_id: string | null;
  messages: unknown[];
  verified_user_id: string | null;
  verified_at: Date | null;
  failed_attempts: number;
  pending_identity_tool_id: string | null;
  pending_results: unknown[];
  pending_action: PendingAction | null;
  stronger_verified_at: Date | null;
  /** Set when Alexis started the conversation (a proactive failure message, lib/proactive.ts). */
  origin?: string | null;
  proactive?: { type: string; ref: string; text: string; send_at: string; delivered: boolean } | null;
  pending_code: { tool_use_id: string; code: string; sent_at: string; attempts: number; staff?: string; sent_to?: string } | null;
  last_activity: Date;
  /** The member of the team who took the conversation over in the console; Alexis is paused meanwhile. */
  taken_over_by: string | null;
  /** Where the customer wrote from: the bank's app, WhatsApp or email (simulated). */
  channel: Channel;
  email_subject: string | null;
  /** Waiting for the team: Alexis switched off ('switched_off') or the AI service down ('ai_unavailable'). */
  awaiting_team: string | null;
  /** The language the customer chose in the app (en, fr, pcm). */
  language: string;
  /** A payer (not an account holder) matched to one checkout payment by their evidence: the only record they may see. */
  payer_payment_id?: string | null;
  /** The customer's country before the identity check: passed by the bank's app or website, or said by the customer. */
  stated_country?: string | null;
  /** The customer's own time zone as their browser or the client's app gave it (`America/Chicago`); used where the country has several. */
  time_zone?: string | null;
  /** In this turn only, not stored: the handoff trigger a refusal for review named (run 22: one capped return went out as out_of_scope). */
  review_trigger?: string | null;
  stated_country_source?: "app" | "customer" | null;
  /** When the app last asked whether the request is sorted (maybeAskSorted), and the customer's answer (null: none yet). */
  sorted_asked_at?: Date | null;
  customer_sorted?: boolean | null;
  sorted_at?: Date | null;
}

/** The languages the customer app offers; Alexis replies in the one chosen. */
export const LANGUAGES: Record<string, string> = { en: "English", fr: "French", pcm: "Nigerian Pidgin" };

/** "helpdesk": a ticket or mailbox thread Orkestra listens to (listen mode); never a channel Alexis answers on. */
export type Channel = "app" | "whatsapp" | "email" | "helpdesk";
export const CHANNELS: Channel[] = ["app", "whatsapp", "email"];

/** An action Alexis has asked the customer to confirm. Only the customer's own yes confirms it. */
export interface PendingAction {
  tool: string;
  /** The record the action applies to (a payout, card, transaction, fee…). */
  record: string;
  /** How to name it to Alexis and in the activity panel, e.g. "recall on PO-88213". */
  label: string;
  confirmed: boolean;
  asked_at: string;
  /** Set when a member of the team asked for it from the console (lib/staffActions.ts): the customer answers in their app. */
  staff?: { id: string; name: string; role: Role; approvedBy?: string | null };
  input?: unknown;
  action?: string;
  consequence?: string;
}

export interface VerifiedUser {
  id: string;
  full_name: string;
  first_name: string;
  role: "view_only" | "payment_rights";
  business_id: string;
  business_name: string;
  /** Personal (retail) account rather than a business. */
  personal: boolean;
  /** Passed the stronger check (one-time code) in this session. */
  stronger: boolean;
  /** The business's country, which picks the market's rule values. */
  country: string;
}

export async function loadConversation(sql: Sql, id: string): Promise<Conversation | null> {
  const rows = await sql<Conversation[]>`select * from conversations where tenant_id = ${tenantId()} and id = ${id}`;
  return rows[0] ?? null;
}

export async function createConversation(sql: Sql, id: string, typingUserId: string | null, channel: Channel = "app", subject: string | null = null): Promise<Conversation> {
  const rows = await sql<Conversation[]>`
    insert into conversations (tenant_id, id, typing_user_id, channel, email_subject, sandbox)
    values (${tenantId()}, ${id}, ${typingUserId}, ${channel}, ${channel === "email" ? subject : null}, ${await opensInSandbox(sql)}) returning *`;
  if (typingUserId) await rememberCustomer(sql, id, await customerById(sql, typingUserId).catch(() => null));
  return rows[0];
}

/**
 * Who a conversation is with, as the bank's connector named them (Dec 1): kept on the conversation so Messages, Cases and
 * payment confirmations never read the bank's records again. Set when the customer is identified (or picked in the test app).
 */
export async function rememberCustomer(sql: Sql, id: string, u: { full_name: string; holder_id: string; holder_name: string; country?: string } | null) {
  if (!u) return;
  await sql`update conversations set customer_name = ${u.full_name}, holder_id = ${u.holder_id}, holder_name = ${u.holder_name}, holder_country = ${u.country ?? null}
    where tenant_id = ${tenantId()} and id = ${id}`;
}

/** The verified user, or null if the session isn't verified or has been idle too long. */
export async function verifiedUser(sql: Sql, conv: Conversation, now: Date): Promise<VerifiedUser | null> {
  if (!conv.verified_user_id || !conv.verified_at) return null;
  const idle = now.getTime() - new Date(conv.last_activity).getTime();
  if (idle > SESSION_IDLE_MINUTES * 60_000) return null;
  // The customer's profile comes from the client's own system (Bank Connector GET /users/{id}, or Telco Connector).
  const b = await customerById(sql, conv.verified_user_id);
  if (!b) return null;
  const user: VerifiedUser = {
    id: b.id, full_name: b.full_name, first_name: b.first_name, role: b.role, business_id: b.holder_id,
    business_name: b.holder_name, personal: Boolean(b.personal), stronger: false, country: b.country,
  };
  user.stronger = Boolean(conv.stronger_verified_at);
  return user;
}

