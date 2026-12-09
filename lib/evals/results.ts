// Reading eval runs for the back office's Evals page (docs/EVALS.md). The Orkestra team's own tables, read across clients.

import type { Sql } from "../db.ts";
import { acrossClients } from "../tenant.ts";
import { CASES, INDUSTRIES, industryOf, passBar } from "./cases.ts";
import { costOf, summarise, type RunSummary, type Tokens } from "./runner.ts";

export interface RunRow {
  id: number;
  status: "running" | "done" | "stopped";
  started_by: string | null;
  started_at: string;
  finished_at: string | null;
  repeats: number;
  model: string;
  prompt_version: string;
  rules_version: string;
  code_version: string | null;
  summary: RunSummary | null;
}

export async function listRuns(sql: Sql, limit = 20): Promise<RunRow[]> {
  return acrossClients(async () => await sql<RunRow[]>`
    select id::int, status, started_by, started_at, finished_at, repeats, model, prompt_version, rules_version, code_version, summary
    from ops_eval_runs order by id desc limit ${limit}`);
}

/** A run with every play: its conversation, activity, checks and the judge's verdicts with their reasoning. */
export async function runDetail(sql: Sql, id: number) {
  return acrossClients(async () => {
    const [run] = await sql<RunRow[]>`
      select id::int, status, started_by, started_at, finished_at, repeats, model, prompt_version, rules_version, code_version, summary
      from ops_eval_runs where id = ${id}`;
    if (!run) return null;
    const plays = await sql`
      select id::int, case_id, attempt, status, passed, spec, transcript, activity, checks, verdicts, usage, error, started_at, finished_at
      from ops_eval_plays where run_id = ${id} order by id`;
    // Worked out again from the plays, so a run still going shows where it stands.
    const summary = summarise(plays as never, run.repeats);
    return {
      run: { ...run, summary },
      plays: plays.map((p) => ({
        id: p.id, case: p.case_id, attempt: p.attempt, status: p.status, passed: p.passed,
        title: p.spec.title, kind: p.spec.kind, industry: industryOf(p.spec), source: p.spec.source, user: p.spec.user,
        transcript: p.transcript, activity: p.activity, checks: p.checks, verdicts: p.verdicts, error: p.error,
        seconds: p.started_at && p.finished_at ? Math.round((new Date(p.finished_at).getTime() - new Date(p.started_at).getTime()) / 1000) : null,
        cost_usd: costOf((p.usage ?? []) as Tokens[]),
      })),
    };
  });
}

/** The cases as the page lists them before any run: what each checks and its pass bar. */
export function caseList(repeats: number) {
  return CASES.map((c) => ({
    id: c.id, title: c.title, kind: c.kind, industry: industryOf(c), source: c.source, needed: passBar(c.kind, repeats),
    checks: c.tools.must.length + c.tools.mustNot.length + c.state.length + (c.reply?.has?.length ?? 0) + (c.reply?.lacks?.length ?? 0),
    judged: c.judge.must.length + c.judge.mustNot.length,
  }));
}

/** The industries that have cases, for choosing what a run plays. */
export function industryList() {
  return INDUSTRIES.map((i) => ({ id: i.id, label: i.label, cases: CASES.filter((c) => industryOf(c) === i.id).length })).filter((i) => i.cases > 0);
}
