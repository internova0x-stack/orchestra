"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { RESET_EVENT } from "../components/events";
import type { Dashboard } from "@/lib/dashboard";

const hours = (m: number) => (m < 60 ? `${m} min` : `${(m / 60).toFixed(m % 60 ? 1 : 0)} h`);
const money = (n: number, unit: string) => `${unit}${n.toLocaleString("en-GB", { maximumFractionDigits: 2 })}`;
const dayName = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });

/** Hours saved: the team's handling time Alexis takes on, from real conversations and sample handling times. */
export default function DashboardPage() {
  const [d, setD] = useState<Dashboard | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/dashboard", { cache: "no-store" });
      if (!res.ok) { setProblem("The database isn't connected yet."); return; }
      setProblem(null);
      setD(await res.json());
    } catch {
      setProblem("Couldn't reach the app's server.");
    }
  }, []);

  useEffect(() => {
    load();
    const t = setInterval(() => document.visibilityState === "visible" && load(), 10_000);
    window.addEventListener(RESET_EVENT, load);
    return () => { clearInterval(t); window.removeEventListener(RESET_EVENT, load); };
  }, [load]);

  if (problem) return <div className="empty">{problem}</div>;
  if (!d) return <div className="empty">Loading the dashboard…</div>;
  const t = d.totals;
  const finished = t.resolvedByAlexis + t.endedUnconfirmed + t.handedOff;

  return (
    <div className="dash">
      <div className="stat-row stat-row-5" aria-label="Time saved">
        <Stat value={hours(t.minutesSaved)} label="Staff time saved" info={`An estimate of the handling time Alexis took off your team. A conversation the customer confirmed Alexis sorted counts its category's whole handling time; one handed to a person counts ${d.assumptions.handoffMinutes} minutes, because they start from Alexis's summary instead of from scratch. One that ended without the customer confirming counts nothing. The handling times are on the Rules screen, under Time saved.`} />
        <Stat value={money(t.costSaved, t.costUnit)} label="Staff cost saved" info={`Staff time saved, multiplied by the cost of a staff hour (${money(d.assumptions.costPerHour, d.assumptions.costUnit)}), set on the Rules screen under Time saved.`} />
        {/* Tomi, Dec 5: one tile, not two ("Resolved without a person" was the same figure as a share). */}
        <Stat value={t.resolutionRate == null ? "–" : `${t.resolutionRate}%`} label="Resolved by Alexis"
          note={finished ? `${t.resolvedByAlexis} of ${finished} finished conversations` : "No finished conversations yet"}
          info="Of the conversations that have finished, the share where the customer said Alexis sorted it: with the “Yes, that's sorted” button, or in their own words. Finished means confirmed by the customer, ended without the customer confirming, or handed to a person. Conversations still going aren't counted." />
        <Stat value={t.handedOff} label="Handed to a person" info="Conversations where Alexis passed the request to your team as a case, whether the case is still open or already resolved." />
        <Stat value={t.conversations} label="Conversations" info="Every customer conversation so far, including helpdesk tickets Orkestra only listens to." />
      </div>

      <div className="stat-row" aria-label="Reviews and the team">
        <Stat value={d.reviews.reviewed} label="Conversations reviewed" info="Finished conversations a supervisor has reviewed in Messages, marking each one good or needs work." />
        <Stat value={d.reviews.reviewed ? `${Math.round((d.reviews.good / d.reviews.reviewed) * 100)}%` : "–"} label="Reviewed as good" info="Of the conversations a supervisor reviewed, the share they marked good." />
        <Stat value={d.reviews.needsWork} label="Need work" info="Reviewed conversations a supervisor marked as needing work: worth reading to improve Alexis's rules or answers." />
        <Stat value={d.reviews.waitingForTeam} label="Waiting for the team" info="Conversations where the customer's message is waiting for a person, because Alexis is switched off or the AI service was unavailable." />
        <Stat value={t.open} label="Open now" info="Conversations still going: in progress, waiting on the customer, taken over by your team, waiting for the team, or handed off with the case still open. Helpdesk tickets Orkestra only listens to aren't counted, the same as on Messages." />
        <Stat value={d.categories.length} label="Categories in use" info="How many different topics the conversations fall into, such as payouts, cards or verification. The By category table below lists them." />
      </div>

      <p className="dash-note label" role="note">
        Sample handling times, not measured ones. A conversation the customer confirms Alexis sorted saves its category&apos;s
        handling time; one handed to a person saves {d.assumptions.handoffMinutes} minutes (the summary means nobody starts
        from scratch); a staff hour costs {money(d.assumptions.costPerHour, d.assumptions.costUnit)}. Change them
        on the <Link href="/rules?category=Time%20saved">Rules screen, Time saved</Link>.
      </p>

      <div className="dash-grid">
        <section className="panel" aria-label="By category">
          <div className="panel-head"><span className="panel-title">By category</span></div>
          {d.categories.length === 0 ? (
            <div className="empty">No conversations yet. Time saved appears here as customers write in.</div>
          ) : (
            <div className="table-wrap">
              <table className="dash-table">
                <thead><tr><th scope="col">Category</th><th scope="col">Conversations</th><th scope="col">Resolved by Alexis</th><th scope="col">Handed off</th><th scope="col">Handling time</th><th scope="col">Time saved</th></tr></thead>
                <tbody>
                  {d.categories.map((c) => (
                    <tr key={c.category}>
                      <th scope="row">{c.category}</th>
                      <td>{c.conversations}</td><td>{c.resolvedByAlexis}</td><td>{c.handedOff}</td>
                      <td>{c.minutesEach} min</td><td><b>{hours(c.minutesSaved)}</b></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="panel" aria-label="Last 7 days">
          <div className="panel-head"><span className="panel-title">Last 7 days</span></div>
          <div className="table-wrap">
            <table className="dash-table">
              <thead><tr><th scope="col">Day</th><th scope="col">Conversations</th><th scope="col">Time saved</th></tr></thead>
              <tbody>
                {d.days.slice().reverse().map((x) => (
                  <tr key={x.day}><th scope="row">{dayName(x.day)}</th><td>{x.conversations}</td><td>{hours(x.minutesSaved)}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
}

/** A figure with an "i" button that shows what it means (Tomi, Dec 5: "an information button on each card"). */
function Stat({ value, label, note, info }: { value: number | string; label: string; note?: string; info?: string }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc); };
  }, [open]);
  const id = `info-${label.toLowerCase().replace(/[^a-z]+/g, "-")}`;
  return (
    <div className="stat" ref={box}>
      <span className="stat-value">{value}</span>
      <span className="label">{label}</span>
      {note && <span className="stat-note">{note}</span>}
      {info && (
        <>
          <button type="button" className="stat-info-btn" aria-label={`What "${label}" means`} aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>i</button>
          {open && <div className="stat-info" id={id} role="note">{info}</div>}
        </>
      )}
    </div>
  );
}
