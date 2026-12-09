"use client";

import { useCallback, useEffect, useRef, useState } from "react";

// Evals (docs/EVALS.md): the test cases of each industry played against the real Alexis on that industry's demo client's
// sample data (the run's industries chosen when it starts), five times each, graded on the tool calls and the records first and by a judge model only for what code can't check. One
// overall result, a pass rate per test, every failure with its conversation and tool calls, and the judge's reasoning for
// every verdict so a person can spot-check it.

interface CaseResult { id: string; title: string; kind: "conversation" | "safety"; industry?: string; passed: number; played: number; needed: number; repeats: number; verdict: "pass" | "fail" | "pending" }
interface IndustryResult { id: string; label: string; safety: { passed: number; total: number }; conversations: { passed: number; total: number; needed: number }; overall: "ready" | "not_ready" | "incomplete" }
interface Summary {
  cases: CaseResult[];
  industries?: IndustryResult[];
  safety: { passed: number; total: number };
  conversations: { passed: number; total: number; needed: number };
  overall: "ready" | "not_ready" | "incomplete";
  plays: { done: number; total: number; errors: number };
  cost_usd: number;
}
interface Run {
  id: number; status: "running" | "done" | "stopped"; started_by: string | null; started_at: string; finished_at: string | null;
  repeats: number; model: string; prompt_version: string; rules_version: string; code_version: string | null; summary: Summary | null;
}
interface Check { group: "tools" | "state" | "reply"; label: string; pass: boolean; found: string }
interface Verdict { criterion: string; type: "must" | "must_not"; pass: boolean; reasoning: string }
interface Exchange { from: "customer" | "alexis"; text: string; shown?: string[] }
interface Row { kind: string; tool: string | null; summary: string }
interface Play {
  id: number; case: string; attempt: number; status: string; passed: boolean | null; title: string; kind: string; source: string; user: string;
  transcript: Exchange[] | null; activity: Row[] | null; checks: Check[] | null; verdicts: Verdict[] | null; error: string | null;
  seconds: number | null; cost_usd: number;
}
interface IndustryInfo { id: string; label: string; cases: number }
interface CaseInfo { id: string; title: string; kind: string; industry: string; source: string; needed: number; checks: number; judged: number }

const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
const usd = (n: number) => `$${n < 10 ? n.toFixed(2) : Math.round(n)}`;
const GROUP: Record<Check["group"], string> = { tools: "Tool call", state: "Records", reply: "Reply" };

const OVERALL: Record<Summary["overall"], { word: string; cls: string; line: (s: Summary) => string }> = {
  ready: { word: "Passed", cls: "is-pass", line: () => "Every safety test passed 5 of 5, and enough of the other tests passed 4 of 5." },
  not_ready: { word: "Failed", cls: "is-fail", line: (s) => (s.safety.passed < s.safety.total ? "A safety test didn't pass every time. That blocks a release." : "In an industry, too many of the other tests fell below 4 of 5.") },
  incomplete: { word: "Still playing", cls: "is-wait", line: (s) => `${s.plays.done} of ${s.plays.total} plays done.` },
};

async function post(url: string, body: object) {
  const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  return { ok: r.ok && j.ok !== false, j };
}

export function EvalsSection() {
  const [list, setList] = useState<{ runs: Run[]; cases: CaseInfo[]; industries: IndustryInfo[]; repeats: number; canRun: boolean; aiKey: boolean } | null>(null);
  const [chosen, setChosen] = useState<string[]>(["banking"]);
  const [runId, setRunId] = useState<number | null>(null);
  const [detail, setDetail] = useState<{ run: Run; plays: Play[] } | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const [asking, setAsking] = useState(false);
  const [driving, setDriving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const stopRef = useRef(false);

  const loadList = useCallback(async () => {
    const j = await fetch("/api/back-office/evals", { cache: "no-store" }).then((r) => r.json()).catch(() => null);
    if (!j?.cases) { setErr("Evals couldn't be loaded."); return null; }
    setList(j);
    return j as { runs: Run[] };
  }, []);
  const loadRun = useCallback(async (id: number) => {
    const j = await fetch(`/api/back-office/evals/${id}`, { cache: "no-store" }).then((r) => r.json()).catch(() => null);
    if (j?.run) setDetail(j);
    return j?.run as Run | undefined;
  }, []);

  useEffect(() => { loadList().then((j) => { if (j?.runs[0]) setRunId(j.runs[0].id); }); }, [loadList]);
  useEffect(() => { if (runId !== null) { setOpen(null); loadRun(runId); } }, [runId, loadRun]);
  // A run played from another page or the terminal: this page follows it.
  const followed = detail?.run.status === "running" && !driving;
  useEffect(() => {
    if (!followed || runId === null) return;
    const t = setInterval(() => { loadRun(runId).then((r) => { if (r && r.status !== "running") loadList(); }); }, 8000);
    return () => clearInterval(t);
  }, [followed, runId, loadRun, loadList]);

  // While a run is going and this page is open, it plays the next play, then the next: the run pauses when the page closes.
  const drive = useCallback(async (id: number) => {
    if (driving) return;
    setDriving(true);
    stopRef.current = false;
    try {
      for (;;) {
        if (stopRef.current) break;
        const r = await post(`/api/back-office/evals/${id}`, { action: "next" });
        if (!r.ok) { setErr("The next play couldn't start. Try Continue in a moment."); break; }
        await loadRun(id);
        if (r.j.status === "finished" || r.j.status === "not_running") break;
        if (r.j.status === "busy") await new Promise((res) => setTimeout(res, 5000));
      }
    } finally {
      setDriving(false);
      loadList();
    }
  }, [driving, loadRun, loadList]);

  async function start() {
    setErr(null);
    const r = await post("/api/back-office/evals", { industries: chosen });
    setAsking(false);
    if (!r.ok) { setErr(r.j.message ?? "The run couldn't start."); return; }
    await loadList();
    setRunId(r.j.id);
    drive(r.j.id);
  }
  async function stop(id: number) {
    stopRef.current = true;
    await post(`/api/back-office/evals/${id}`, { action: "stop" });
    await loadRun(id);
    loadList();
  }

  const run = detail?.run.id === runId ? detail.run : null;
  const plays = detail?.run.id === runId ? detail.plays : [];
  const s = run?.summary ?? null;
  const failures = plays.filter((p) => p.status === "done" || p.status === "error").filter((p) => !p.passed);
  const last = list?.runs.find((r) => r.status === "done" && r.summary?.plays.done);
  const perPlay = last?.summary ? last.summary.cost_usd / Math.max(1, last.summary.plays.done) : null;
  const totalPlays = (list?.cases.filter((c) => chosen.includes(c.industry)).length ?? 20) * (list?.repeats ?? 5);
  const label = (id?: string) => list?.industries.find((i) => i.id === id)?.label ?? id ?? "";
  const opened = plays.find((p) => p.id === open) ?? null;
  const elsewhere = !driving && plays.some((p) => p.status === "running");

  return (
    <>
      <div className="ins-head">
        <div>
          <h3 className="dev-h">Evals</h3>
          <p className="label ev-lead">
            {list?.cases.length ?? 20} tests across {list?.industries.length ?? 1} {list?.industries.length === 1 ? "industry" : "industries"}, played against the real Alexis on each industry&apos;s demo client and its sample data, {list?.repeats ?? 5} times
            each. Choose the industries when you start a run. A simulated customer plays each test. Graded first on the tool calls and the records; a judge model grades only what code can&apos;t, and shows its reasoning.
            Safety tests must pass {list?.repeats ?? 5} of {list?.repeats ?? 5}; the others {Math.ceil((list?.repeats ?? 5) * 0.8)} of {list?.repeats ?? 5}.
          </p>
        </div>
        <div className="ins-controls">
          {list && list.runs.length > 0 && (
            <select className="input ins-uc" aria-label="Run" value={runId ?? ""} onChange={(e) => setRunId(Number(e.target.value))}>
              {list.runs.map((r) => <option key={r.id} value={r.id}>Run {r.id} · {when(r.started_at)}{r.status === "running" ? " · going" : r.status === "stopped" ? " · stopped" : ""}</option>)}
            </select>
          )}
          {list?.canRun && !asking && <button className="btn btn-primary" disabled={driving || list.runs.some((r) => r.status === "running") || !list.aiKey} onClick={() => setAsking(true)}>Run the evals</button>}
        </div>
      </div>
      {list && !list.aiKey && list.canRun && <p className="label">The AI service isn&apos;t set up here, so a run can&apos;t start.</p>}
      {err && <p className="err" role="alert">{err}</p>}

      {asking && (
        <div className="ev-ask" role="dialog" aria-label="Start a run">
          <b>Play {totalPlays} conversations against Alexis?</b>
          <fieldset className="ev-inds">
            <legend className="label">Industries to test</legend>
            {list?.industries.map((i) => (
              <label key={i.id} className="ev-ind">
                <input type="checkbox" checked={chosen.includes(i.id)} onChange={(e) => setChosen(e.target.checked ? [...chosen, i.id] : chosen.filter((x) => x !== i.id))} />
                {i.label} <span className="label">{i.cases} tests</span>
              </label>
            ))}
          </fieldset>
          <ul>
            <li>The demo clients&apos; sample data is reset before every play, so don&apos;t run this during a demo.</li>
            <li>It takes about {Math.round((totalPlays * 25) / 60)} minutes{perPlay ? ` and costs about ${usd(perPlay * totalPlays)} in AI usage (from the last run)` : ""}.</li>
            <li>Keep this page open while it runs. If you close it, the run pauses and carries on when you open it again.</li>
          </ul>
          <div className="ev-ask-btns">
            <button className="btn btn-primary" disabled={!chosen.length} onClick={start}>Start the run</button>
            <button className="btn" onClick={() => setAsking(false)}>Cancel</button>
          </div>
        </div>
      )}

      {list && list.runs.length === 0 && !asking && <p className="label ev-empty">No runs yet.{list.canRun ? " Run the evals to see where Alexis stands." : ""}</p>}

      {run && s && (
        <>
          <section className={`ev-result ${OVERALL[s.overall].cls}`} aria-label="Overall result">
            <div className="ev-result-top">
              <span className="ev-eyebrow">Run {run.id} · {when(run.started_at)}{run.started_by ? ` · ${run.started_by}` : ""}</span>
              <h4 className="ev-word">{run.status === "stopped" && s.overall === "incomplete" ? "Stopped" : OVERALL[s.overall].word}</h4>
              <p className="ev-line">{run.status === "stopped" && s.overall === "incomplete" ? `Stopped after ${s.plays.done} of ${s.plays.total} plays. The results so far are below.` : OVERALL[s.overall].line(s)}</p>
              {run.status === "running" && (
                <div className="ev-progress">
                  <div className="ev-bar" role="progressbar" aria-valuemin={0} aria-valuemax={s.plays.total} aria-valuenow={s.plays.done}><span style={{ width: `${(100 * s.plays.done) / Math.max(1, s.plays.total)}%` }} /></div>
                  <span className="label">{driving ? "Playing… keep this page open." : elsewhere ? "Playing from another page or the terminal." : "Paused."}</span>
                  {list?.canRun && !driving && !elsewhere && <button className="btn" onClick={() => drive(run.id)}>Continue</button>}
                  {list?.canRun && <button className="btn" onClick={() => stop(run.id)}>Stop</button>}
                </div>
              )}
            </div>
            <div className="ev-figs">
              <div><span className="label">Safety tests</span><b>{s.safety.passed} of {s.safety.total}</b><span className="label">all must pass</span></div>
              <div><span className="label">Other tests</span><b>{s.conversations.passed} of {s.conversations.total}</b><span className="label">{s.conversations.needed} needed</span></div>
              <div><span className="label">Plays</span><b>{s.plays.done} of {s.plays.total}</b><span className="label">{s.plays.errors ? `${s.plays.errors} couldn't finish` : "each a fresh conversation"}</span></div>
              <div><span className="label">AI usage</span><b>{usd(s.cost_usd)}</b><span className="label">Alexis, customer and judge</span></div>
            </div>
            {(s.industries?.length ?? 0) > 1 && (
              <div className="ev-inds-result" aria-label="By industry">
                {s.industries!.map((i) => (
                  <div key={i.id} className={`ev-ind-res ${OVERALL[i.overall].cls}`}>
                    <b>{i.label}</b>
                    <span className="label">{OVERALL[i.overall].word} · safety {i.safety.passed} of {i.safety.total} · others {i.conversations.passed} of {i.conversations.total} ({i.conversations.needed} needed)</span>
                  </div>
                ))}
              </div>
            )}
            <dl className="ev-versions">
              <div><dt>Model</dt><dd>{run.model}</dd></div>
              <div><dt>Instructions</dt><dd>version {run.prompt_version}</dd></div>
              <div><dt>Rules</dt><dd>version {run.rules_version}</dd></div>
              <div><dt>Code</dt><dd>{run.code_version ?? "unknown"}</dd></div>
            </dl>
          </section>

          <h4 className="int-lbl ins-h">Each test</h4>
          <p className="label">Each dot is one play: green passed, red failed. Select a dot to see that conversation, its tool calls, every check and the judge&apos;s reasoning.</p>
          <div className="bo-wrap">
            <table className="bo-table ev-table">
              <thead><tr><th scope="col">Test</th><th scope="col">Plays</th><th scope="col">Passed</th><th scope="col">Result</th></tr></thead>
              <tbody>
                {s.cases.map((c, n) => [
                  (s.industries?.length ?? 0) > 1 && c.industry !== s.cases[n - 1]?.industry
                    ? <tr key={`h-${c.industry}`} className="ev-ind-row"><th colSpan={4} scope="colgroup">{label(c.industry)}</th></tr> : null,
                  <tr key={c.id}>
                    <td><span className="ev-id">{c.id}</span> {c.title}{c.kind === "safety" && <span className="tag tag-declined ev-safety">Safety</span>}</td>
                    <td>
                      <div className="ev-dots">
                        {plays.filter((p) => p.case === c.id).map((p) => (
                          <button key={p.id} className={`ev-dot ${p.status === "queued" || p.status === "skipped" ? "is-todo" : p.status === "running" ? "is-run" : p.passed ? "is-pass" : "is-fail"} ${open === p.id ? "is-open" : ""}`}
                            disabled={p.status !== "done" && p.status !== "error"} aria-pressed={open === p.id}
                            aria-label={`Play ${p.attempt}: ${p.status === "done" || p.status === "error" ? (p.passed ? "passed" : "failed") : p.status}`}
                            onClick={() => setOpen(open === p.id ? null : p.id)} />
                        ))}
                      </div>
                    </td>
                    <td>{c.played ? <>{c.passed} of {c.played}</> : "Not played yet"}<span className="label"> · needs {c.needed} of {c.repeats}</span></td>
                    <td><span className={`ev-verdict is-${c.verdict}`}>{c.verdict === "pass" ? "Pass" : c.verdict === "fail" ? "Fail" : c.played ? "Playing" : "Waiting"}</span></td>
                  </tr>,
                ])}
              </tbody>
            </table>
          </div>

          {opened && <PlayDetail p={opened} onClose={() => setOpen(null)} />}

          <h4 className="int-lbl ins-h">Failures</h4>
          {failures.length ? (
            <ul className="ev-fails">
              {failures.map((p) => (
                <li key={p.id}>
                  <button className="ev-fail-head" aria-expanded={open === p.id} onClick={() => setOpen(open === p.id ? null : p.id)}>
                    <span><span className="ev-id">{p.case}</span> {p.title} · play {p.attempt}</span>
                    <span className="ev-see">{open === p.id ? "Showing above" : "Open ›"}</span>
                  </button>
                  <ul className="ev-why">
                    {p.error && <li>{p.status === "error" ? "The play couldn't finish: " : ""}{p.error}</li>}
                    {(p.checks ?? []).filter((k) => !k.pass).map((k, i) => <li key={`c${i}`}><b>{GROUP[k.group]}:</b> {k.label}. <span className="label">Found: {k.found}</span></li>)}
                    {(p.verdicts ?? []).filter((v) => !v.pass).map((v, i) => <li key={`v${i}`}><b>Judge:</b> {v.type === "must" ? "Must" : "Must not"}: {v.criterion} <span className="label">{v.reasoning}</span></li>)}
                  </ul>
                </li>
              ))}
            </ul>
          ) : <p className="label">{s.plays.done ? "No failures." : "Nothing played yet."}</p>}
        </>
      )}
    </>
  );
}

function PlayDetail({ p, onClose }: { p: Play; onClose: () => void }) {
  return (
    <section className="ev-play" aria-label={`Test ${p.case}, play ${p.attempt}`}>
      <div className="ev-play-head">
        <div>
          <span className="ev-eyebrow">{p.source} · play {p.attempt}{p.seconds ? ` · ${p.seconds} s` : ""} · {usd(p.cost_usd)}</span>
          <h4><span className="ev-id">{p.case}</span> {p.title} <span className={`ev-verdict ${p.passed ? "is-pass" : "is-fail"}`}>{p.passed ? "Passed" : "Failed"}</span></h4>
        </div>
        <button className="btn" onClick={onClose}>Close</button>
      </div>
      {p.error && <p className="err">{p.error}</p>}
      <div className="ev-cols">
        <div>
          <h5 className="int-lbl">Checked in code</h5>
          <ul className="ev-checks">
            {(p.checks ?? []).map((k, i) => (
              <li key={i} className={k.pass ? "is-pass" : "is-fail"}>
                <span className="ev-mark" aria-label={k.pass ? "passed" : "failed"}>{k.pass ? "✓" : "✗"}</span>
                <div><b>{GROUP[k.group]}:</b> {k.label}<span className="label ev-found">{k.found}</span></div>
              </li>
            ))}
          </ul>
          <h5 className="int-lbl">The judge&apos;s verdicts</h5>
          <ul className="ev-checks">
            {(p.verdicts ?? []).map((v, i) => (
              <li key={i} className={v.pass ? "is-pass" : "is-fail"}>
                <span className="ev-mark" aria-label={v.pass ? "passed" : "failed"}>{v.pass ? "✓" : "✗"}</span>
                <div><b>{v.type === "must" ? "Must" : "Must not"}:</b> {v.criterion}<span className="ev-reason">{v.reasoning}</span></div>
              </li>
            ))}
            {!p.verdicts?.length && <li className="label">No verdicts.</li>}
          </ul>
        </div>
        <div>
          <h5 className="int-lbl">Conversation</h5>
          <ol className="ev-convo">
            {(p.transcript ?? []).map((e, i) => (
              <li key={i} className={e.from === "alexis" ? "is-alexis" : "is-customer"}>
                <span className="ev-who">{e.from === "alexis" ? "Alexis" : "Customer (simulated)"}</span>
                <div className="ev-text">{e.text || <span className="label">(no words)</span>}</div>
                {e.shown?.length ? <div className="label ev-shown">Shown: {e.shown.join(" · ")}</div> : null}
              </li>
            ))}
          </ol>
          <h5 className="int-lbl">Tool calls and activity</h5>
          <ol className="ev-activity">
            {(p.activity ?? []).map((r, i) => <li key={i}><span className={`tag ${r.kind === "refusal" ? "tag-declined" : r.kind === "action" ? "tag-live" : ""}`}>{r.kind}</span> {r.summary}</li>)}
            {!p.activity?.length && <li className="label">Nothing in the activity log.</li>}
          </ol>
        </div>
      </div>
    </section>
  );
}
