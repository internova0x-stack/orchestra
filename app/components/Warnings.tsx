"use client";

import type { EarlyWarning } from "@/lib/backoffice/warnings";

// Insights step 3, early warnings (docs/INSIGHTS.md), shared by the console's Insights and the back office's.
// `team` is the back office: each warning names its client.

const UP = "M3 11l4-4 3 3 5-5M11 5h4v4", DOWN = "M3 5l4 4 3-3 5 5M11 11h4V7";
const PATH: Record<EarlyWarning["kind"], string> = {
  topic_rising: UP, errors_rising: UP, connector_failures: UP, webhook_failures: UP, api_failures: UP,
  resolution_falling: DOWN, going_quiet: DOWN,
  deadlines: "M9 1.5a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM9 5v4l2.5 2",
  plan_limit: "M2 13a7 7 0 0 1 14 0M9 13l3.5-4.5",
};

function Icon({ kind }: { kind: EarlyWarning["kind"] }) {
  return (
    <span className="ew-icon" aria-hidden="true">
      <svg width="16" height="16" viewBox="0 0 18 17" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={PATH[kind]} /></svg>
    </span>
  );
}

export function WarningsSection({ warnings, team }: { warnings: EarlyWarning[]; team?: boolean }) {
  return (
    <>
      <h4 className="int-lbl ins-h" id="ins-warnings">Early warnings</h4>
      <div className="label ew-intro">
        Always the last 7 days against the 4 weeks before, whatever period is chosen above. Worked out from the figures, not guessed.{" "}
        <details className="ew-how">
          <summary>How sure is worked out</summary>
          <span>
            For a count (a topic, errors, failures, conversations), the chance that ordinary ups and downs alone would give a week this
            far from the usual level: under 1 in 100 is <b>Very likely</b> (two dots), under 1 in 20 is <b>Likely</b> (one), and anything more ordinary
            isn&apos;t shown. A count must also be at least 5 and double its usual level, or for a quiet week half of it or less. The
            resolution rate uses the same test on the share resolved, and must be 10 points down. Deadlines and the plan&apos;s
            included conversations are forecasts: the nearer they are, the surer. Cards are amber; a deadline, which needs someone now, is red. A {team ? "client" : "business"} needs 2 weeks of
            history before its trends are compared.
          </span>
        </details>
      </div>
      {warnings.length ? (
        <ul className="ew-list">
          {warnings.map((w, i) => (
            <li key={`${w.client}-${w.kind}-${w.title}-${i}`} className={w.kind === "deadlines" ? "is-stop" : "is-wait"}>
              <Icon kind={w.kind} />
              <div className="ew-body">
                <div className="ew-top">
                  <span className="ew-title">{team && w.client ? <><b>{w.client}</b> · </> : null}{w.title}</span>
                  <span className={`ew-sure${w.sure === "Very likely" ? " is-very" : ""}`} title="How sure: see How sure is worked out above"><i aria-hidden="true" /><i aria-hidden="true" className={w.sure === "Very likely" ? "" : "is-off"} />{w.sure}</span>
                </div>
                <p className="ew-figs">{w.figures}</p>
                {w.refs && w.refs.length > 0 && (
                  <p className="ew-refs">
                    {w.refs.slice(0, 6).map((r) => <a key={r} className="case-link" href={`/cases?case=${encodeURIComponent(r)}`}>{r}</a>)}
                    {w.refs.length > 6 && <span className="label">and {w.refs.length - 6} more</span>}
                  </p>
                )}
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="ew-none"><span className="cz-dot" aria-hidden="true" />Nothing unusual in the last 7 days.</p>
      )}
    </>
  );
}
