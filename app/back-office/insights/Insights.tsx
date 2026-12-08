"use client";

import { useEffect, useState } from "react";
import { CausesSection, Reason } from "../../components/Causes";
import { WarningsSection } from "@/app/components/Warnings";
import { SummarySection } from "@/app/components/Summary";
import type { EarlyWarning } from "@/lib/backoffice/warnings";
import type { Causes } from "@/lib/backoffice/insights";
import { LEVEL_CLASS, LevelLabel, Reasons, ScoreRing } from "../../components/HealthScore";

// Intelligent insights, step 1 (docs/INSIGHTS.md): business health per client, what customers contact clients about, and
// error patterns across clients. Figures only: no conversation, customer or record is ever shown here.

interface Figures {
  conversations: number; resolved: number; ended: number; handedOff: number; finished: number;
  resolutionRate: number | null; handoffRate: number | null; unconfirmedRate: number | null;
  errors: number; refusals: number; apiCalls: number; apiFailed: number;
}
type Level = "At risk" | "Watch" | "Healthy" | "No activity";
interface Health { id: string; name: string; status: string; useCase: string; useCaseName: string; now: Figures; before: Figures; score: number | null; level: Level; reasons: string[] }
interface Pattern { kind: "error" | "refusal" | "api"; what: string; reason: string; now: number; before: number; clients: string[]; lastSeen: string | null }
interface Topic { useCase: string; useCaseName: string; category: string; now: number; before: number; clients: number; rising: boolean }
interface View {
  days: number; from: string; to: string; useCase: string | null; useCases: { id: string; name: string }[];
  totals: { now: Figures; before: Figures; clients: number; atRisk: number; watch: number };
  health: Health[]; topics: Topic[]; patterns: Pattern[]; causes: Causes; warnings: EarlyWarning[]; notIncluded: { id: string; name: string }[];
}

const KIND_WORD: Record<Pattern["kind"], string> = { error: "Error", refusal: "Refused", api: "API call failed" };
const rate = (n: number | null) => (n === null ? "–" : `${n}%`);
const date = (s: string) => new Date(s).toLocaleDateString("en-GB", { day: "numeric", month: "short" });

/** The change from the period before, as a small figure: counts as +/−, rates in points. `good` says which way is better. */
export function Change({ now, before, points, good = "up" }: { now: number | null; before: number | null; points?: boolean; good?: "up" | "down" }) {
  if (now === null || before === null) return null;
  const d = now - before;
  if (d === 0) return <span className="ins-chg">no change</span>;
  const better = good === "up" ? d > 0 : d < 0;
  // Below 5 before, a percentage says more than the figures do (1 to 11 is "+1000%"): the plain difference instead.
  const sign = d > 0 ? "+" : "−";
  const text = points ? `${sign}${Math.abs(d)} pts` : before === 0 ? `+${d}, new` : before < 5 ? `${sign}${Math.abs(d)}` : `${sign}${Math.abs(Math.round((d / before) * 100))}%`;
  return <span className={`ins-chg ${better ? "is-good" : "is-bad"}`}>{text}</span>;
}

export function InsightsSection() {
  const [days, setDays] = useState(30);
  const [useCase, setUseCase] = useState("");
  const [v, setV] = useState<View | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    const q = new URLSearchParams({ days: String(days), ...(useCase ? { useCase } : {}) });
    fetch(`/api/back-office/insights?${q}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((j) => { if (j.totals) { setV(j); setErr(null); } else setErr("Insights couldn't be loaded."); })
      .catch(() => setErr("Insights couldn't be loaded."));
  }, [days, useCase]);

  const t = v?.totals;
  const active = v?.health.filter((h) => h.level !== "No activity") ?? [];
  const quiet = v?.health.filter((h) => h.level === "No activity") ?? [];
  return (
    <>
      <div className="ins-head">
        <div>
          <h3 className="dev-h">Insights</h3>
          <p className="label">
            Every client{useCase && v ? ` in ${v.useCases.find((u) => u.id === useCase)?.name ?? "this use case"}` : ""}, the last {days} days
            {v ? ` (${date(v.from)} to ${date(v.to)})` : ""} against the {days} days before. Figures only: no conversation is shown here.
          </p>
        </div>
        <div className="ins-controls">
          <div className="int-seg" role="group" aria-label="Period">
            {[7, 30, 90].map((d) => <button key={d} className={d === days ? "on" : ""} aria-pressed={d === days} onClick={() => setDays(d)}>{d} days</button>)}
          </div>
          <select className="input ins-uc" aria-label="Use case" value={useCase} onChange={(e) => setUseCase(e.target.value)}>
            <option value="">All use cases</option>
            {(v?.useCases ?? []).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
        </div>
      </div>
      {err && <p className="err" role="alert">{err}</p>}
      {v && t && (
        <>
          <SummarySection endpoint={`/api/back-office/insights/summary${useCase ? `?useCase=${encodeURIComponent(useCase)}` : ""}`} team />

          <div className="bo-stats" id="ins-health">
            <div><span className="label">Conversations</span><b>{t.now.conversations}</b><span className="label">{t.before.conversations} before <Change now={t.now.conversations} before={t.before.conversations} /></span></div>
            <div><span className="label">Resolved by Alexis</span><b>{rate(t.now.resolutionRate)}</b><span className="label">{rate(t.before.resolutionRate)} before <Change now={t.now.resolutionRate} before={t.before.resolutionRate} points /></span></div>
            <div><span className="label">Handed to a person</span><b>{rate(t.now.handoffRate)}</b><span className="label">{t.now.handedOff} conversations <Change now={t.now.handoffRate} before={t.before.handoffRate} points good="down" /></span></div>
            <div><span className="label">Errors</span><b>{t.now.errors}</b><span className="label">{t.now.refusals} refusals <Change now={t.now.errors} before={t.before.errors} good="down" /></span></div>
            <div><span className="label">Clients needing a look</span><b>{t.atRisk + t.watch}</b><span className="label">{t.atRisk} at risk · {t.watch} to watch · of {t.clients}</span></div>
          </div>

          <WarningsSection warnings={v.warnings} team />

          <h4 className="int-lbl ins-h">Business health</h4>
          <p className="label">Worst first. Each client starts at 100 and loses points for a low or falling resolution rate, many handoffs, conversations ending without the customer confirming, errors, failed API calls, or going quiet. 80 and above is Healthy, 60 to 79 Watch, below 60 At risk.</p>
          <div className="bo-wrap">
            <table className="bo-table ins-table">
              <thead><tr><th scope="col">Client</th><th scope="col">Health</th><th scope="col">Conversations</th><th scope="col">Resolved by Alexis</th><th scope="col">To a person</th><th scope="col">Not confirmed</th><th scope="col">Errors</th><th scope="col">Why</th></tr></thead>
              <tbody>
                {active.map((h) => (
                  <tr key={h.id}>
                    <td><b>{h.name}</b><span className="label ins-sub">{h.useCaseName}{h.status !== "live" ? ` · ${h.status}` : ""}</span></td>
                    <td><div className={`hc hc-cell ${LEVEL_CLASS[h.level]}`}><ScoreRing score={h.score} small /><LevelLabel level={h.level} /></div></td>
                    <td>{h.now.conversations} <Change now={h.now.conversations} before={h.before.conversations} /></td>
                    <td>{rate(h.now.resolutionRate)} <Change now={h.now.resolutionRate} before={h.before.resolutionRate} points /></td>
                    <td>{rate(h.now.handoffRate)}</td>
                    <td>{rate(h.now.unconfirmedRate)}</td>
                    <td>{h.now.errors}</td>
                    <td className="ins-why">{h.reasons.length ? <div className={`hc hc-cell ${LEVEL_CLASS[h.level]}`}><Reasons reasons={h.reasons} /></div> : <span className="label">{h.level === "No activity" ? "Nothing in either period" : "Nothing stands out"}</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {quiet.length > 0 && <p className="label">No activity in either period: {quiet.map((h) => `${h.name}${h.status !== "live" ? ` (${h.status})` : ""}`).join(", ")}.</p>}

          <h4 className="int-lbl ins-h" id="ins-topics">What customers contact clients about</h4>
          {v.topics.length ? (
            <div className="bo-wrap">
              <table className="bo-table ins-table">
                <thead><tr><th scope="col">Topic</th><th scope="col">Use case</th><th scope="col">This period</th><th scope="col">Before</th><th scope="col">Clients</th></tr></thead>
                <tbody>
                  {v.topics.slice(0, 15).map((tp) => (
                    <tr key={`${tp.useCase}|${tp.category}`}>
                      <td>{tp.category}{tp.rising && <span className="tag tag-pending ins-rise">Rising</span>}</td>
                      <td>{tp.useCaseName}</td>
                      <td>{tp.now} <Change now={tp.now} before={tp.before} good="down" /></td>
                      <td>{tp.before}</td>
                      <td>{tp.clients}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <p className="label">No conversations in this period or the one before.</p>}

          <CausesSection c={v.causes} team />

          <h4 className="int-lbl ins-h" id="ins-patterns">Error patterns</h4>
          <p className="label">Errors and failed API calls, grouped by what failed and why. Amounts, references and numbers are taken out so the same problem groups together.</p>
          {v.patterns.length ? (
            <ul className="ins-patterns">
              {v.patterns.slice(0, 20).map((p) => (
                <li key={`${p.kind}|${p.what}|${p.reason}`}>
                  <div className="ins-pat-top">
                    <span className={`tag ${p.kind === "refusal" ? "" : "tag-declined"}`}>{KIND_WORD[p.kind]}</span>
                    <b>{p.what.startsWith("/") ? p.what : (p.what.charAt(0).toUpperCase() + p.what.slice(1)).replace(/_/g, " ")}</b>
                    <span className="ins-pat-n">{p.now} <Change now={p.now} before={p.before} good="down" /></span>
                  </div>
                  <div className="ins-pat-reason"><Reason text={p.reason || "No reason given"} /></div>
                  <div className="label">{p.clients.length === 1 ? p.clients[0] : `${p.clients.length} clients: ${p.clients.join(", ")}`}{p.lastSeen ? ` · last seen ${date(p.lastSeen)}` : ""} · {p.before} the period before</div>
                </li>
              ))}
            </ul>
          ) : <p className="label">No errors or failed API calls in this period or the one before.</p>}

          {v.notIncluded.length > 0 && (
            <p className="label ins-note">Not included: {v.notIncluded.map((c) => c.name).join(", ")}. A dedicated client&apos;s records stay in its own copy, and its reports don&apos;t carry these figures yet.</p>
          )}
        </>
      )}
    </>
  );
}
