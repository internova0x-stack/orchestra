"use client";

// The health score's look, shared by the console's Insights card and the back office's health table (Dec 8, Tomi: "Use the
// same style for the back office"): a ring that fills to the score in the level's colour, the level as a dot and capitals,
// and each reason behind a small arrow. Colours come from `.hc` and its level class in globals.css.

export const LEVEL_CLASS: Record<string, string> = { Healthy: "is-ok", Watch: "is-wait", "At risk": "is-stop", "No activity": "is-none" };

export function ScoreRing({ score, small }: { score: number | null; small?: boolean }) {
  const R = 52, C = 2 * Math.PI * R, filled = score === null ? 0 : (score / 100) * C;
  return (
    <div className={`hc-ring${small ? " is-small" : ""}`} role="img" aria-label={score === null ? "No score" : `Health score ${score} out of 100`}>
      <svg viewBox="0 0 120 120" aria-hidden="true">
        <circle className="hc-track" cx="60" cy="60" r={R} />
        {filled > 0 && <circle className="hc-fill" cx="60" cy="60" r={R} strokeDasharray={`${filled} ${C}`} />}
      </svg>
      <div className="hc-score"><b>{score ?? "–"}</b>{score !== null && !small && <span>of 100</span>}</div>
    </div>
  );
}

export const LevelLabel = ({ level }: { level: string }) => <span className="hc-level"><i aria-hidden="true" />{level}</span>;

export function Reasons({ reasons }: { reasons: string[] }) {
  return (
    <ul className="hc-reasons">
      {reasons.map((r) => <li key={r}><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v10M4 9l4 4 4-4" /></svg>{r}</li>)}
    </ul>
  );
}
