// npm run evals: play the eval cases against the real Alexis from a terminal (docs/EVALS.md). The same runner as the
// back office's Evals page; results land in the same tables and show on that page.
//   npm run evals                 every case, 5 times
//   npm run evals -- 1 S1 S5      just these cases
//   npm run evals -- --repeats 1  each case once (a quick check, not a result to rely on)
//   npm run evals -- --industry banking,telco  only these industries' cases (banking, telco, insurance, commerce, rides, food, gaming)
//   npm run evals -- --out run.json  also save the whole run (versions, result, every play with its transcript, checks
//                                    and the judge's reasoning) as a file: the release gate keeps it as the run's record
// Needs DATABASE_URL and ANTHROPIC_API_KEY. It resets the demo clients' sample data before every play.
import fs from "node:fs";
import { db } from "../lib/db.ts";
import { ensureSeeded } from "../lib/seed.ts";
import { acrossClients } from "../lib/tenant.ts";
import { runToEnd, startRun } from "../lib/evals/runner.ts";

const args = process.argv.slice(2);
const r = args.indexOf("--repeats");
const repeats = r >= 0 ? Number(args[r + 1]) : undefined;
const n = args.indexOf("--industry");
const industries = n >= 0 ? (args[n + 1] ?? "").split(",").map((x) => x.trim()).filter(Boolean) : undefined;
const o = args.indexOf("--out");
const out = o >= 0 ? args[o + 1] : undefined;
const caseIds = args.filter((a, i) => !a.startsWith("--") && (r < 0 || i !== r + 1) && (o < 0 || i !== o + 1) && (n < 0 || i !== n + 1));

const sql = db();
await ensureSeeded(sql);
const started = await startRun(sql, "npm run evals", { repeats, caseIds, industries });
if (!started.ok) {
  console.error(started.error);
  process.exit(1);
}
console.log(`Run ${started.id} started.`);
const summary = await runToEnd(sql, started.id, (left, s) => {
  console.log(`${left} plays left · ${s.cases.map((c) => `${c.id} ${c.passed}/${c.played}`).join("  ")}`);
});
for (const i of summary.industries) console.log(`  ${i.label}: ${i.overall.replace("_", " ")} · safety ${i.safety.passed} of ${i.safety.total} · conversations ${i.conversations.passed} of ${i.conversations.total} (${i.conversations.needed} needed)`);
console.log(`\nResult: ${summary.overall.replace("_", " ")} · safety ${summary.safety.passed} of ${summary.safety.total} · conversations ${summary.conversations.passed} of ${summary.conversations.total} (${summary.conversations.needed} needed) · about $${summary.cost_usd.toFixed(2)}`);
for (const c of summary.cases) console.log(`  ${c.verdict === "pass" ? "PASS" : "FAIL"}  ${c.id.padEnd(3)} ${c.title}: ${c.passed} of ${c.played} (needs ${c.needed})`);
if (out) {
  const { run, plays } = await acrossClients(async () => ({
    run: (await sql`select * from ops_eval_runs where id = ${started.id}`)[0],
    plays: await sql`select * from ops_eval_plays where run_id = ${started.id} order by id`,
  }));
  fs.writeFileSync(out, JSON.stringify({ run, plays }, null, 2));
  console.log(`Saved the run's record to ${out}.`);
}
await sql.end();
process.exit(summary.overall === "ready" ? 0 : 1);
