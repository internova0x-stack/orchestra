"use client";

import { useCallback, useEffect, useState } from "react";
import type { ApiActivity as Activity } from "@/lib/api/requestLog";

// API page → Recent API calls (Tomi, Dec 5): the client's own calls to the Orkestra API, so its developers see what
// went wrong without asking anyone. Never the request's contents or the key; a refused key shows why.

const when = (at: string) => {
  const d = new Date(at);
  const today = d.toDateString() === new Date().toDateString();
  return today ? d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" })
    : d.toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
};

export default function ApiActivity() {
  const [errorsOnly, setErrorsOnly] = useState(false);
  const [a, setA] = useState<Activity | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    try {
      const r = await fetch(`/api/admin/requests${errorsOnly ? "?errors=1" : ""}`, { cache: "no-store" });
      if (r.status === 403 || r.status === 401) { setFailed(true); return; }
      setA(await r.json());
      setFailed(false);
    } catch { setFailed(true); }
  }, [errorsOnly]);

  useEffect(() => {
    load();
    const t = setInterval(() => document.visibilityState === "visible" && load(), 15_000);
    return () => clearInterval(t);
  }, [load]);

  if (failed && !a) return null;
  return (
    <section className="panel" aria-labelledby="api-activity-title">
      <div className="panel-head">
        <span className="panel-title" id="api-activity-title">Recent API calls</span>
        <div className="int-seg api-act-seg" role="radiogroup" aria-label="Which calls">
          <button type="button" role="radio" aria-checked={!errorsOnly} className={errorsOnly ? "" : "on"} onClick={() => setErrorsOnly(false)}>All</button>
          <button type="button" role="radio" aria-checked={errorsOnly} className={errorsOnly ? "on" : ""} onClick={() => setErrorsOnly(true)}>Errors</button>
        </div>
      </div>
      <div className="dev-body api-act">
        <p className="label">
          Every call your systems made to the Orkestra API with one of your keys, kept for 30 days: when, which address, whether
          it worked and, if not, why. What was sent is never kept. A call with a key Orkestra doesn&apos;t recognise at all can&apos;t be
          linked to you, so it isn&apos;t listed.
        </p>
        {a && (
          <p className="api-act-sum">
            Last 24 hours: <b>{a.last24.calls.toLocaleString("en-GB")}</b> call{a.last24.calls === 1 ? "" : "s"},{" "}
            <b className={a.last24.refused ? "api-act-bad" : undefined}>{a.last24.refused.toLocaleString("en-GB")}</b> refused
          </p>
        )}
        {!a ? <div className="empty">Loading…</div> : a.rows.length === 0 ? (
          <div className="empty">{errorsOnly ? "No refused calls in the last 30 days." : "No calls yet. Once your systems call the Orkestra API, each call appears here."}</div>
        ) : (
          <div className="table-wrap">
            <table className="dash-table dev-table api-act-table">
              <thead><tr><th scope="col">When</th><th scope="col">Call</th><th scope="col">Result</th><th scope="col">What happened</th><th scope="col">Key</th><th scope="col">Time</th></tr></thead>
              <tbody>
                {a.rows.map((r, i) => (
                  <tr key={i}>
                    <td className="api-act-when">{when(r.at)}</td>
                    <td><code>{r.method} {r.endpoint}</code></td>
                    <td><span className={`api-act-status ${r.status >= 400 ? "bad" : "good"}`}>{r.status}</span></td>
                    <td className="dev-desc">{r.status < 400 ? "Worked" : [r.error, r.message].filter(Boolean).join(": ") || "Refused"}</td>
                    <td>{r.key_name ?? "–"}</td>
                    <td>{r.ms} ms</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}
