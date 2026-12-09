import type { Sql } from "./db.ts";
import { consoleView, setConsoleView, tenantId } from "./tenant.ts";
import { exploringWithSampleData, simulatedRecords } from "./sample.ts";

// Sandbox and Live (Dec 9, Tomi: "Sandbox as a mode, not a section"). A signed-up company exploring with sample data
// (lib/sampleData.ts) has two sides to its console: Sandbox, the conversations its team plays with sample customers, and
// Live, its real customers. A switch at the top of the console picks the side; Dashboard, Messages, Cases, Insights and
// Plan and usage then show that side only, so the team learns the real screens without sample conversations ever being
// mixed with real ones. The choice is each person's own (a cookie on their device); it starts on Sandbox.
// A conversation is a sandbox one when it is with sample records (`conversations.sandbox`, set when it opens).
// The Demo bank and the other sample businesses have only one side (everything is sample), and so does a client without
// sample data (everything is real): for them nothing is left out.

export const VIEW_COOKIE = "console_view";
export type ConsoleView = "sandbox" | "live";

/** The side a person sees: null when the client has only one. */
export async function viewFor(sql: Sql, req: Request, tenant = tenantId()): Promise<ConsoleView | null> {
  if (!(await exploringWithSampleData(sql, tenant))) return null;
  const cookie = req.headers.get("cookie") ?? "";
  const m = cookie.match(new RegExp(`(?:^|;\\s*)${VIEW_COOKIE}=(sandbox|live)(?:;|$)`));
  return m?.[1] === "live" ? "live" : "sandbox";
}

/** Set the side for the rest of this request (requirePermission does, for every console route). */
export async function useConsoleView(sql: Sql, req: Request, tenant?: string | null): Promise<ConsoleView | null> {
  const v = await viewFor(sql, req, tenant ?? tenantId());
  setConsoleView(v);
  return v;
}

/** Whether a conversation opening now for the current client is a sandbox one: it is with sample records. */
export function opensInSandbox(sql: Sql): Promise<boolean> {
  return simulatedRecords(sql);
}

/** `and <alias>.sandbox = …` for the side being looked at; nothing when the client has only one side. */
export function sideOf(sql: Sql, alias = "c") {
  const v = consoleView();
  return v ? sql`and ${sql(alias)}.sandbox = ${v === "sandbox"}` : sql``;
}

/**
 * For records that point at a conversation (handoffs, audit rows, AI usage): keep those on the side being looked at.
 * A record with no conversation belongs to the client as a whole and is kept on both sides.
 */
export function sideOfConversation(sql: Sql, column: string) {
  const v = consoleView();
  if (!v) return sql``;
  return sql`and (${sql(column)} is null or exists (select 1 from conversations sv where sv.tenant_id = ${tenantId()} and sv.id = ${sql(column)} and sv.sandbox = ${v === "sandbox"}))`;
}
