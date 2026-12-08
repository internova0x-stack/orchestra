"use client";

import { useEffect, useState } from "react";
import type { Fact, Summary } from "@/lib/backoffice/summary";

// Insights step 4, the written summary (docs/INSIGHTS.md), shared by the console's Insights and the back office's. Written by
// Alexis's model from the last 7 days' figures only, when someone asks; each point links to the figures it rests on, which
// sit in the sections below (their ids: ins-health, ins-warnings, ins-topics, ins-causes, ins-patterns).

const ago = (s: string) => {
  const m = Math.round((Date.now() - new Date(s).getTime()) / 60_000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} minute${m === 1 ? "" : "s"} ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} hour${h === 1 ? "" : "s"} ago`;
  const d = Math.round(h / 24);
  return `${d} day${d === 1 ? "" : "s"} ago`;
};
const SECTION_WORD: Record<Fact["section"], string> = { health: "Health", warnings: "Early warnings", topics: "Topics", causes: "Causes", patterns: "Issues" };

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
  const old = s ? Date.now() - new Date(s.writtenAt).getTime() > 86_400_000 : false;
  return (
    <section className="sm-card" aria-labelledby="sm-title">
      <div className="sm-head">
        <div>
          <h4 className="int-lbl sm-title" id="sm-title">What to look at this week</h4>
          <p className="label sm-sub">
            {s ? <>Written {ago(s.writtenAt)} by Alexis&apos;s model{s.writtenBy ? `, asked for by ${s.writtenBy}` : ""}, from the last 7 days&apos; figures only, never conversations.{old ? " The figures have moved since: write it again for this week." : ""}</>
              : <>A few lines on what stands out, written by Alexis&apos;s model from the last 7 days&apos; figures{team ? " across every client" : ""}, never from conversations. Each point links to its figure.</>}
          </p>
        </div>
        {s !== undefined && (
          <button type="button" className={`btn ${s ? "" : "btn-primary"}`} onClick={write} disabled={busy} aria-busy={busy}>
            {busy ? "Writing…" : s ? "Write again" : "Write this week's summary"}
          </button>
        )}
      </div>
      {err && <p className="err" role="alert">{err}</p>}
      {s && (
        <>
          <ol className="sm-points">
            {s.points.map((p, i) => (
              <li key={i}>
                <p>{p.text}</p>
                <p className="sm-from">
                  {p.figures.map((id) => {
                    const f = facts.get(id);
                    return f ? (
                      <a key={id} className="sm-chip" href={`#ins-${f.section}`} title={f.text}>
                        <span>{SECTION_WORD[f.section]}</span>{f.label}
                      </a>
                    ) : null;
                  })}
                </p>
              </li>
            ))}
          </ol>
          <details className="sm-facts">
            <summary>The figures these points rest on</summary>
            <ul>{s.facts.map((f) => <li key={f.id}><span className="sm-id">{f.id}</span>{f.text}</li>)}</ul>
          </details>
          <p className="label sm-note">Written by AI from the figures: check a point against its figure before acting on it.</p>
        </>
      )}
    </section>
  );
}
