"use client";

import { useEffect, useState } from "react";
import type { Fact, Summary, SummaryPoint, Urgency } from "@/lib/backoffice/summary";

// Insights step 4, the written summary (docs/INSIGHTS.md), shared by the console's Insights and the back office's. Written by
// Alexis's model from the last 7 days' figures only, when someone asks. Layout (Tomi, Dec 8, option B): the most urgent point
// large on top, the rest in two columns; each point a short title and one sentence, with one link that opens the figures it
// rests on (each linking to its section below: ins-health, ins-warnings, ins-topics, ins-causes, ins-patterns).

const ago = (s: string) => {
  const m = Math.round((Date.now() - new Date(s).getTime()) / 60_000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} minute${m === 1 ? "" : "s"} ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} hour${h === 1 ? "" : "s"} ago`;
  const d = Math.round(h / 24);
  return `${d} day${d === 1 ? "" : "s"} ago`;
};
const day = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
/** "1 to 8 Dec", or "28 Nov to 5 Dec" across months. */
const span = (a: Date, b: Date) => (a.getMonth() === b.getMonth() ? `${a.getDate()} to ${day(b)}` : `${day(a)} to ${day(b)}`);
const URGENCY: Record<Urgency, string> = { now: "Act now", week: "This week", watch: "Keep an eye on" };
const SECTION: Record<Fact["section"], string> = { health: "Health", warnings: "Early warnings", topics: "Topics", causes: "Causes", patterns: "Issues" };

/** A summary kept before points had titles reads the same: its first sentence is the title. */
const full = (p: SummaryPoint): SummaryPoint => ({
  ...p, urgency: p.urgency ?? "week",
  title: p.title || p.text.split(/(?<=\.)\s/)[0].replace(/\.$/, ""),
  text: p.title ? p.text : p.text.split(/(?<=\.)\s/).slice(1).join(" "),
});

function Point({ p, facts, lead }: { p: SummaryPoint; facts: Map<string, Fact>; lead?: boolean }) {
  const [open, setOpen] = useState(false);
  const cited = p.figures.map((id) => facts.get(id)).filter((f): f is Fact => !!f);
  const id = `sm-figs-${p.figures.join("-")}`;
  return (
    <div className={lead ? "sm-lead" : "sm-item"}>
      <div className="sm-main">
        <span className={`sm-urg is-${p.urgency}`}><i aria-hidden="true" />{URGENCY[p.urgency]}</span>
        <b className="sm-ttl">{p.title}</b>
        {p.text && <p className="sm-txt">{p.text}</p>}
      </div>
      {cited.length > 0 && (
        <button type="button" className="sm-see" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
          {open ? "Hide the figures" : cited.length === 1 ? "See the figure" : `See ${cited.length} figures`} <span aria-hidden="true">{open ? "‹" : "›"}</span>
        </button>
      )}
      {open && (
        <ul className="sm-figs" id={id}>
          {cited.map((f) => (
            <li key={f.id}><span>{f.text}</span><a href={`#ins-${f.section}`}>{SECTION[f.section]} ›</a></li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function SummarySection({ endpoint, team }: { endpoint: string; team?: boolean }) {
  const [s, setS] = useState<Summary | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    setS(undefined); setErr(null);
    fetch(endpoint, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((j) => setS(j.summary ?? null))
      .catch(() => setS(null));
  }, [endpoint]);

  const write = async () => {
    setBusy(true); setErr(null);
    try {
      const r = await fetch(endpoint, { method: "POST" });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.summary) setErr(j.message ?? "The summary couldn't be written just now.");
      else setS(j.summary);
    } catch {
      setErr("The summary couldn't be written just now.");
    } finally {
      setBusy(false);
    }
  };

  const facts = new Map((s?.facts ?? []).map((f) => [f.id, f]));
  const points = (s?.points ?? []).map(full);
  const [lead, ...rest] = points;
  const end = s ? new Date(s.writtenAt) : new Date();
  const old = s ? Date.now() - end.getTime() > 86_400_000 : false;
  const button = s !== undefined && (
    <button type="button" className={`btn ${s ? "" : "btn-primary"}`} onClick={write} disabled={busy} aria-busy={busy}>
      {busy ? "Writing…" : s ? "Write again" : "Write this week's summary"}
    </button>
  );
  return (
    <section className="sm-card" aria-labelledby="sm-title">
      <div className="sm-body">
        <div className="sm-head">
          <div>
            <p className="sm-eyebrow" id="sm-title">
              {s ? `This week · ${span(new Date(end.getTime() - 7 * 86_400_000), end)}` : "What to look at this week"}
            </p>
            {!s && (
              <p className="sm-intro">
                A few lines on what stands out{team ? " across every client" : ""}, written by Alexis&apos;s model from the last 7 days&apos; figures,
                never from conversations. Each point shows the figures it rests on.
              </p>
            )}
            {old && <p className="sm-intro">Written {ago(s!.writtenAt)}: the figures have moved since. Write it again for this week.</p>}
          </div>
          {button}
        </div>
        {err && <p className="err" role="alert">{err}</p>}
        {lead && <Point p={lead} facts={facts} lead />}
        {rest.length > 0 && <div className="sm-grid">{rest.map((p, i) => <Point key={i} p={p} facts={facts} />)}</div>}
      </div>
      {s && (
        <div className="sm-foot">
          <span>Written by Alexis&apos;s model {ago(s.writtenAt)}, from the last 7 days&apos; figures only. Check a point against its figures before acting.</span>
          {s.writtenBy && <span>Asked for by {s.writtenBy}</span>}
        </div>
      )}
    </section>
  );
}
