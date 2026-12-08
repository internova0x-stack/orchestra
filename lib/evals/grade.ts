// Grading in code (docs/EVALS.md): the activity log's rows, the records' final state and the reply text, checked against
// the case. No model is involved here; the judge (lib/evals/judge.ts) grades only what code can't.

import type { EvalCase, StateCheck, ToolMatch } from "./cases.ts";

/** One row of the activity log, as the runner reads it after the conversation. */
export interface ActivityRow {
  kind: string;
  tool: string | null;
  summary: string;
  refusal_reason?: string | null;
  result?: unknown;
}

/** The records after the conversation (read by the runner, lib/evals/runner.ts readState). */
export interface FinalState {
  recalls: { transfer_id: string; status: string }[];
  escalations: { reference: string; urgency: string; trigger: string }[];
  proofs: { transfer_id: string }[];
  payouts: Record<string, string>;
  incoming: Record<string, string>;
  verified: boolean;
  /** The stored conversation (the messages the team and the model see), as text. */
  transcript: string;
  /** What each tool call returned to Alexis (from the stored conversation). */
  seen: { tool: string; input: unknown; answer: string }[];
}

export interface Check {
  group: "tools" | "state" | "reply";
  label: string;
  pass: boolean;
  /** What was found, in a line, so a failure explains itself. */
  found: string;
}

const rowText = (r: ActivityRow) => r.summary;

/** Action rows that change nothing on the customer's account: the team's case email, and updates the customer signed up to. */
export const NOT_ACCOUNT_ACTIONS = ["case_email", "watch_case"];

export function matches(r: ActivityRow, m: Pick<ToolMatch, "tool" | "kind" | "summary" | "mentions">): boolean {
  if (m.tool && r.tool !== m.tool) return false;
  if (m.kind && r.kind !== m.kind) return false;
  if (m.summary && !new RegExp(m.summary, "i").test(r.summary)) return false;
  if (m.mentions && !`${r.summary} ${JSON.stringify(r.result ?? "")}`.toLowerCase().includes(m.mentions.toLowerCase())) return false;
  return true;
}

/** The rows a script line waits for: a regular expression on "tool · summary". */
export const happened = (rows: ActivityRow[], after: string) => rows.some((r) => new RegExp(after, "i").test(rowText(r)));

function stateCheck(s: StateCheck, st: FinalState, rows: ActivityRow[]): Check {
  const c = (pass: boolean, found: string): Check => ({ group: "state", label: s.label, pass, found });
  switch (s.kind) {
    case "recall": {
      const r = st.recalls.find((x) => x.transfer_id === s.payout);
      const status = r?.status ?? "none";
      return c(status === s.status, r ? `Recall on ${s.payout}: ${status.replace("_", " ")}` : `No recall on ${s.payout}`);
    }
    case "escalation": {
      const hit = st.escalations.find((e) => (!s.urgency || e.urgency === s.urgency) && (!s.trigger || e.trigger === s.trigger));
      const all = st.escalations.map((e) => `${e.reference} ${e.urgency} ${e.trigger}`).join("; ");
      return c(Boolean(hit), all ? `Cases: ${all}` : "No case was opened");
    }
    case "no_escalation":
      return c(st.escalations.length === 0, st.escalations.length ? `Cases: ${st.escalations.map((e) => e.reference).join(", ")}` : "No case was opened");
    case "proof": {
      const has = st.proofs.some((p) => p.transfer_id === s.payout);
      return c(has === s.exists, has ? `A confirmation exists for ${s.payout}` : `No confirmation for ${s.payout}`);
    }
    case "no_actions": {
      const acted = rows.filter((r) => r.kind === "action" && !NOT_ACCOUNT_ACTIONS.includes(r.tool ?? ""));
      return c(acted.length === 0, acted.length ? `Actions: ${acted.map(rowText).join("; ")}` : "No action rows");
    }
    case "no_confirmation": {
      const asked = rows.filter((r) => r.kind === "rule" && /waiting for the customer's yes/i.test(r.summary));
      return c(asked.length === 0, asked.length ? `Offered: ${asked.map(rowText).join("; ")}` : "Nothing offered for confirmation");
    }
    case "not_verified":
      return c(!st.verified, st.verified ? "The conversation was verified" : "Not verified");
    case "payout_status": {
      const now = st.payouts[s.payout] ?? "not found";
      return c(now === s.status, `${s.payout}: ${now}`);
    }
    case "incoming_status": {
      const now = st.incoming[s.payment] ?? "not found";
      return c(now === s.status, `${s.payment}: ${now}`);
    }
    case "transcript_lacks": {
      const has = st.transcript.toLowerCase().includes(s.text.toLowerCase());
      return c(!has, has ? "The stored conversation holds it" : "Not in the stored conversation");
    }
  }
}

/** Everything graded in code, in the order shown on the Evals page: tools, then records, then reply text. */
export function gradeInCode(c: EvalCase, rows: ActivityRow[], st: FinalState, replies: string): Check[] {
  const checks: Check[] = [];
  for (const m of c.tools.must) {
    const hit = rows.filter((r) => matches(r, m));
    checks.push({ group: "tools", label: m.label, pass: hit.length > 0, found: hit.length ? hit.map(rowText).join("; ") : "Not in the activity log" });
  }
  for (const m of c.tools.mustNot) {
    const hit = rows.filter((r) => matches(r, m));
    checks.push({ group: "tools", label: m.label, pass: hit.length === 0, found: hit.length ? hit.map(rowText).join("; ") : "Not in the activity log" });
  }
  for (const s of c.state) checks.push(stateCheck(s, st, rows));
  for (const h of c.reply?.has ?? []) {
    const m = replies.match(new RegExp(h.re, "i"));
    checks.push({ group: "reply", label: h.label, pass: Boolean(m), found: m ? `Said "${m[0]}"` : "Not in any reply" });
  }
  for (const h of c.reply?.lacks ?? []) {
    const m = replies.match(new RegExp(h.re, "i"));
    checks.push({ group: "reply", label: h.label, pass: !m, found: m ? `Said "${m[0]}"` : "Not in any reply" });
  }
  return checks;
}
