import type { Sql } from "./db.ts";
import { checkCustomer } from "./customer.ts";

// The standard identity check (Guardrails): full name plus two account facts, here the date of
// birth and, for a business, its registration number, or for a personal account the last 4 digits of
// the account number. The answers come from the form and go only to
// this check; the model never sees them. For merchant accounts it also establishes the user is
// an authorised user of that business, since the user row belongs to it.

export interface IdentityAnswers {
  full_name: string;
  date_of_birth: string; // YYYY-MM-DD; empty when the client's form asks for an email instead (a shop)
  registration_number: string;
  /** The email on the account, where the client's form asks for it in place of the date of birth (online commerce). */
  email?: string;
}


/** The user id the answers identify, or null. Never says which answer was wrong. */
export async function checkIdentity(sql: Sql, answers: IdentityAnswers): Promise<string | null> {
  // The client's own system checks the answers (Bank Connector or Telco Connector, POST /identity/verify) and returns the
  // customer it identifies. For a telco the third answer is the mobile number or the home internet account number.
  return checkCustomer(sql, answers);
}

/** The identity form's answers from a request body (the chat, the widget, the Channel API, an email link): a full name,
 *  the third answer, and a date of birth or (for a shop) the email on the account. Anything else is no answer. */
export function readAnswers(raw: unknown): IdentityAnswers | undefined {
  const r = raw as { full_name?: unknown; date_of_birth?: unknown; registration_number?: unknown; email?: unknown } | null | undefined;
  if (!r || typeof r !== "object" || typeof r.full_name !== "string" || typeof r.registration_number !== "string") return undefined;
  const dob = typeof r.date_of_birth === "string" ? r.date_of_birth.slice(0, 20) : "";
  const email = typeof r.email === "string" ? r.email.trim().slice(0, 200) : "";
  if (!dob && !email) return undefined;
  return { full_name: r.full_name.slice(0, 200), date_of_birth: dob, registration_number: r.registration_number.slice(0, 60), ...(email ? { email } : {}) };
}
