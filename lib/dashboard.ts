import type { Sql } from "./db.ts";
import { listCases, OPEN, type CaseRow } from "./cases.ts";
import { Rules } from "./rules.ts";

// The hours-saved dashboard: how much handling time Alexis takes off the team, from the conversations
// themselves and the handling times on the Rules screen ("Time saved", sample values until the bank
// supplies its own). A conversation Alexis resolved saves the category's whole handling time; one handed
// to a person saves only what the handoff summary saves. One that ended without the customer saying it was sorted (Dec 5)
// saves nothing: nobody can tell it was dealt with.

// The handling-time rule's id comes from the category's name without any bracketed note ("Verification (KYC)").
export const timeRuleId = (category: string) => `time_${category.replace(/\s*\(.*\)\s*$/, "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "")}`;

export interface Dashboard {
  totals: { conversations: number; resolvedByAlexis: number; endedUnconfirmed: number; handedOff: number; open: number; minutesSaved: number; resolutionRate: number | null };
  reviews: { reviewed: number; good: number; needsWork: number; waitingForTeam: number };
  categories: { category: string; conversations: number; resolvedByAlexis: number; handedOff: number; minutesEach: number; minutesSaved: number }[];
  days: { day: string; conversations: number; minutesSaved: number }[];
  assumptions: { handoffMinutes: number };
}

export function buildDashboard(rows: CaseRow[], rules: Rules, now = new Date()): Dashboard {
  const handoff = rules.num("time_handoff_summary", 5);
  const minutesFor = (category: string) => rules.num(timeRuleId(category), rules.num("time_general_question", 6));
  // A conversation about two issues (Dec 7) counts in each issue's row; resolved, it saves each issue's handling time.
  const issues = (r: CaseRow) => [r.category, ...(r.also ?? [])];
  // Its cases count where each was routed (a case from before Dec 7 has no category: the main one).
  const caseCats = (r: CaseRow) => [...new Set((r.caseCategories?.length ? r.caseCategories : r.references.map(() => null)).map((c) => c ?? r.category))];
  const saved = (r: CaseRow) => {
    if (r.status === "Resolved by Alexis") return issues(r).reduce((n, c) => n + minutesFor(c), 0);
    return r.references.length > 0 ? handoff : 0;
  };
  const byCat = new Map<string, Dashboard["categories"][number]>();
  const row = (category: string) => {
    const c = byCat.get(category) ?? { category, conversations: 0, resolvedByAlexis: 0, handedOff: 0, minutesEach: minutesFor(category), minutesSaved: 0 };
    byCat.set(category, c);
    return c;
  };
  for (const r of rows) {
    const resolved = r.status === "Resolved by Alexis";
    for (const cat of issues(r)) {
      const c = row(cat);
      c.conversations++;
      if (resolved) { c.resolvedByAlexis++; c.minutesSaved += minutesFor(cat); }
    }
    const handed = r.references.length ? caseCats(r) : [];
    for (const cat of handed) row(cat).handedOff++;
    // The handoff's saving once per conversation, as in the totals, under its first case's category.
    if (!resolved && handed.length) row(handed[0]).minutesSaved += handoff;
  }
  const days: Dashboard["days"] = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(now.getTime() - i * 86_400_000).toISOString().slice(0, 10);
    const today = rows.filter((r) => r.started.slice(0, 10) === d);
    days.push({ day: d, conversations: today.length, minutesSaved: today.reduce((n, r) => n + saved(r), 0) });
  }
  const minutesSaved = rows.reduce((n, r) => n + saved(r), 0);
  const resolvedByAlexis = rows.filter((r) => r.status === "Resolved by Alexis").length;
  const endedUnconfirmed = rows.filter((r) => r.status === "Ended, not confirmed").length;
  const handedOff = rows.filter((r) => r.references.length > 0).length;
  const finished = resolvedByAlexis + endedUnconfirmed + handedOff;
  return {
    totals: {
      conversations: rows.length, resolvedByAlexis, endedUnconfirmed, handedOff,
      // The same "open" as Messages: helpdesk tickets Orkestra only listens to aren't Alexis's to finish.
      open: rows.filter((r) => OPEN.includes(r.status)).length,
      minutesSaved,
      resolutionRate: finished ? Math.round((resolvedByAlexis / finished) * 100) : null,
    },
    reviews: {
      reviewed: rows.filter((r) => r.review).length,
      good: rows.filter((r) => r.review?.rating === "good").length,
      needsWork: rows.filter((r) => r.review?.rating === "needs_work").length,
      waitingForTeam: rows.filter((r) => r.status === "Waiting for the team").length,
    },
    categories: [...byCat.values()].sort((a, b) => b.minutesSaved - a.minutesSaved || b.conversations - a.conversations),
    days,
    assumptions: { handoffMinutes: handoff },
  };
}

export async function dashboard(sql: Sql): Promise<Dashboard> {
  const [rows, rules] = await Promise.all([listCases(sql), Rules.load(sql)]);
  return buildDashboard(rows, rules);
}
