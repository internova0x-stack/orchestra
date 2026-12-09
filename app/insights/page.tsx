"use client";

import { useEffect, useRef, useState } from "react";
import { Change } from "../back-office/insights/Insights";
import { CausesSection, Reason } from "../components/Causes";
import { WarningsSection } from "@/app/components/Warnings";
import { SummarySection } from "@/app/components/Summary";
import { LEVEL_CLASS, LevelLabel, Reasons, ScoreRing } from "../components/HealthScore";
import type { ClientInsights } from "@/lib/backoffice/insights";

// Insights in the client's own console (Dec 8, Tomi: "insights for clients as well, so they learn about their business's
// performance and issues through customer support"): their own figures only, the same as the back office works out for them.

const rate = (n: number | null) => (n === null ? "–" : `${n}%`);
const date = (s: string) => new Date(s).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
const words = (t: string) => (t.startsWith("/") ? t : (t.charAt(0).toUpperCase() + t.slice(1)).replace(/_/g, " "));
const LEVEL_WORDS: Record<string, { title: string; sub: string }> = {
  Healthy: { title: "Support is running well", sub: "Nothing is pulling the score down this period." },
  "Healthy, minor": { title: "Support is running well", sub: "A small thing to keep an eye on." },
  Watch: { title: "A few things are slipping", sub: "Worth a look before they become problems." },
  "At risk": { title: "Customers need more help than they're getting", sub: "These need attention now." },
  "No activity": { title: "No conversations yet", sub: "Nothing in this period or the one before." },
};
const HOW = "The score starts at 100 and loses points for a low or falling resolution rate, many conversations going to a person, customers not confirming they were sorted, errors, failed API calls, or conversations dropping sharply. 80 and above is Healthy, 60 to 79 Watch, below 60 At risk.";

/** The health score as a ring, the level in words, and each reason it lost points. */
function HealthCard({ level, score, reasons }: { level: string; score: number | null; reasons: string[] }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc); };
  }, [open]);
  const words = LEVEL_WORDS[level === "Healthy" && reasons.length ? "Healthy, minor" : level];
  return (
    <section className={`hc ${LEVEL_CLASS[level]}`} ref={box} aria-label="Support health" id="ins-health">
      <ScoreRing score={score} />
      <div className="hc-body">
        <LevelLabel level={level} />
        <h2 className="hc-title">{words.title}</h2>
        <p className="hc-sub">{words.sub}</p>
        {reasons.length > 0 && <Reasons reasons={reasons} />}
      </div>
      <button type="button" className="stat-info-btn" aria-label="How the health score works" aria-expanded={open} aria-controls="hc-how" onClick={() => setOpen(!open)}>i</button>
      {open && <div className="stat-info" id="hc-how" role="note">{HOW}</div>}
    </section>
  );
}
const KIND_WORD = { error: "Error", refusal: "Stopped by a rule or check", api: "API call failed" } as const;

export default function InsightsPage() {
  const [days, setDays] = useState(30);
  const [v, setV] = useState<ClientInsights | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    fetch(`/api/insights?days=${days}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((j) => { setV(j); setProblem(null); })
      .catch(() => setProblem("Insights couldn't be loaded."));
  }, [days]);

  if (problem) return <div className="empty">{problem}</div>;
  if (!v) return <div className="empty">Loading insights…</div>;
  const n = v.now, b = v.before;
  return (
    <div className="dash">
      <div className="ins-head">
        <div>
          <p className="label">The last {days} days ({date(v.from)} to {date(v.to)}) against the {days} days before, from your customers&apos; conversations with Alexis and your team.</p>
        </div>
        <div className="int-seg" role="group" aria-label="Period">
          {[7, 30, 90].map((d) => <button key={d} className={d === days ? "on" : ""} aria-pressed={d === days} onClick={() => setDays(d)}>{d} days</button>)}
        </div>
      </div>

      <SummarySection endpoint="/api/insights/summary" />

      <HealthCard level={v.level} score={v.score} reasons={v.reasons} />

      <div className="bo-stats">
        <div><span className="label">Conversations</span><b>{n.conversations}</b><span className="label">{b.conversations} before <Change now={n.conversations} before={b.conversations} /></span></div>
        <div><span className="label">Resolved by Alexis</span><b>{rate(n.resolutionRate)}</b><span className="label">{rate(b.resolutionRate)} before <Change now={n.resolutionRate} before={b.resolutionRate} points /></span></div>
        <div><span className="label">Handed to a person</span><b>{rate(n.handoffRate)}</b><span className="label">{n.handedOff} conversations <Change now={n.handoffRate} before={b.handoffRate} points good="down" /></span></div>
        <div><span className="label">Ended, not confirmed</span><b>{rate(n.unconfirmedRate)}</b><span className="label">{n.ended} conversations <Change now={n.unconfirmedRate} before={b.unconfirmedRate} points good="down" /></span></div>
        <div><span className="label">Errors</span><b>{n.errors}</b><span className="label">{n.refusals} stopped by a rule <Change now={n.errors} before={b.errors} good="down" /></span></div>
      </div>

      <WarningsSection warnings={v.warnings} />

      <h4 className="int-lbl ins-h" id="ins-topics">What your customers contact you about</h4>
      <p className="label">Topics this period against the one before. Rising means at least 3 and half as many again as before: often the first sign of a problem in your service.</p>
      {v.topics.length ? (
        <div className="bo-wrap">
          <table className="bo-table ins-table">
            <thead><tr><th scope="col">Topic</th><th scope="col">This period</th><th scope="col">Before</th><th scope="col">Share</th></tr></thead>
            <tbody>
              {v.topics.map((t) => (
                <tr key={t.category}>
                  <td>{t.category}{t.rising && <span className="tag tag-pending ins-rise">Rising</span>}</td>
                  <td>{t.now} <Change now={t.now} before={t.before} good="down" /></td>
                  <td>{t.before}</td>
                  <td>{n.conversations ? `${Math.round((t.now / n.conversations) * 100)}%` : "–"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <p className="label">No conversations in this period or the one before.</p>}

      <CausesSection c={v.causes} />

      <h4 className="int-lbl ins-h" id="ins-patterns">Issues</h4>
      <p className="label">Errors and failed calls to the Orkestra API, grouped by what happened and why. Amounts and references are taken out so the same issue groups together.</p>
      {v.patterns.length ? (
        <ul className="ins-patterns">
          {v.patterns.slice(0, 20).map((p) => (
            <li key={`${p.kind}|${p.what}|${p.reason}`}>
              <div className="ins-pat-top">
                <span className={`tag ${p.kind === "refusal" ? "" : "tag-declined"}`}>{KIND_WORD[p.kind]}</span>
                <b>{words(p.what)}</b>
                <span className="ins-pat-n">{p.now} <Change now={p.now} before={p.before} good="down" /></span>
              </div>
              <div className="ins-pat-reason"><Reason text={p.reason} /></div>
              <div className="label">{p.before} the period before{p.lastSeen ? ` · last seen ${date(p.lastSeen)}` : ""}</div>
            </li>
          ))}
        </ul>
      ) : <p className="label">No errors or failed API calls in this period or the one before.</p>}
    </div>
  );
}
