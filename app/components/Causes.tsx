"use client";

import { Change } from "../back-office/insights/Insights";
import type { Causes, Cause, NeedHelp, Connection } from "@/lib/backoffice/insights";
// The fewest conversations in a topic before its rate is ranked (RATE_MIN in lib/backoffice/insights.ts; kept in step by a test).
export const RATE_MIN = 5;

// Insights step 2, causes (docs/INSIGHTS.md), shared by the console's Insights and the back office's (Dec 8, Tomi: "Go ahead"):
// why conversations go to a person, what stops Alexis, where customers still need help, and how the connections stand.
// `team` is the back office: each row also names the clients it touched.

/** A grouped reason with its taken-out amounts, references and numbers shown as quiet placeholders. */
export function Reason({ text }: { text: string }) {
  const parts = text.split(/(\{amount\}|\{ref\}|\{id\}|#)/);
  const word: Record<string, string> = { "{amount}": "amount", "{ref}": "reference", "{id}": "id", "#": "number" };
  return <>{parts.map((p, i) => (word[p] ? <span key={i} className="ph">{word[p]}</span> : p))}</>;
}

const pc = (n: number, d: number) => (d > 0 ? Math.round((n / d) * 100) : 0);
const who = (clients: string[]) => (clients.length === 1 ? clients[0] : `${clients.length} clients: ${clients.join(", ")}`);

/**
 * A card's rows, each with a bar that means something on its own:
 * - "share": the row's part of the card's total this period (the bars add up to 100%), e.g. "21% of handoffs";
 * - "rate": the row's count out of its topic's conversations, e.g. 3 of 42 is a 7% bar.
 */
function Bars({ rows, team, empty, mode, noun }: { rows: Cause[]; team?: boolean; empty: string; mode: "share" | "rate"; noun?: string }) {
  if (!rows.some((r) => r.now > 0)) return <p className="label cz-empty">{empty}</p>;
  const total = rows.reduce((n, r) => n + r.now, 0);
  const shown = rows.filter((r) => r.now > 0).slice(0, 8);
  const firstFew = mode === "rate" ? shown.findIndex((r) => (r as NeedHelp).of < RATE_MIN) : -1;
  return (
    <ul className="cz-bars">
      {shown.map((r, i) => {
        const of = (r as NeedHelp).of ?? 0, few = mode === "rate" && of < RATE_MIN;
        const p = mode === "rate" ? pc(r.now, of) : pc(r.now, total);
        return (
          <li key={r.key} className={few ? "is-few" : undefined}>
            {i === firstFew && <p className="label cz-few">Too few conversations to compare</p>}
            <div className="cz-row">
              <span className="cz-label"><Reason text={r.label} /></span>
              <span className="cz-n"><b>{r.now}</b><Change now={r.now} before={r.before} good="down" /></span>
            </div>
            <span className="cz-track" aria-hidden="true"><span style={{ width: `${Math.max(2, p)}%` }} /></span>
            <span className="label cz-who">
              {mode === "rate" ? `${p}% of ${of} conversation${of === 1 ? "" : "s"}` : `${p}% of ${noun}`}
              {team && r.clients.length > 0 && <> · {who(r.clients)}</>}
            </span>
          </li>
        );
      })}
      {rows.filter((r) => r.now > 0).length > shown.length && <li className="label cz-more">{(() => { const more = rows.filter((r) => r.now > 0).length - shown.length, n = total - shown.reduce((k, r) => k + r.now, 0); return `${more} more ${more === 1 ? "reason" : "reasons"} not shown, ${n} ${mode === "rate" ? "customer" : noun === "handoffs" ? "handoff" : "request"}${n === 1 ? "" : "s"} between them`; })()}</li>}
    </ul>
  );
}

const STATE: Record<Connection["state"], { word: string; cls: string }> = {
  ok: { word: "Working", cls: "is-ok" }, failing: { word: "Failing", cls: "is-stop" }, sample: { word: "Sample", cls: "is-none" },
  not_connected: { word: "Not connected", cls: "is-wait" }, unchecked: { word: "Not checked yet", cls: "is-none" },
};

/** "2 hours ago", "3 days ago": when a connection last worked. */
function ago(iso: string): string {
  const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60_000));
  if (m < 2) return "just now";
  if (m < 60) return `${m} minutes ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h} hour${h === 1 ? "" : "s"} ago`;
  return `${Math.round(h / 24)} days ago`;
}

function connDetail(x: Connection): string | null {
  const parts: string[] = [];
  if (x.detail) parts.push(x.detail);
  if (x.state === "ok" && x.lastOk) parts.push(`Last worked ${ago(x.lastOk)}`);
  if (x.state === "failing") parts.push(x.lastOk ? `Last worked ${ago(x.lastOk)}` : "Hasn't worked yet");
  if (x.state === "unchecked") parts.push("Connected, no call yet");
  return parts.length ? parts.join(" · ") : null;
}

function Connections({ c, team }: { c: Causes; team?: boolean }) {
  const s = c.summary;
  return (
    <>
      {team && s && (
        <p className="cz-sum">
          <b>{s.clients} client{s.clients === 1 ? "" : "s"}</b>
          {[[s.working, "working", "is-ok"], [s.failing, "failing", "is-stop"], [s.notConnected, "not connected", "is-wait"], [s.unchecked, "not checked yet", "is-none"], [s.sample, "on sample records", "is-none"]]
            .filter(([n]) => n).map(([n, w, cls]) => <span key={w as string} className={`cz-sum-part ${cls}`}> · {n} {w}</span>)}
        </p>
      )}
      <ul className="cz-conn">
        {c.connections.map((x, i) => {
          const d = connDetail(x);
          return (
            <li key={`${x.client}-${x.what}-${i}`} className={STATE[x.state].cls}>
              <span className="cz-dot" aria-hidden="true" />
              <span className="cz-label">
                {team && x.client ? <><b>{x.client}</b> · </> : null}{x.what}
                {d && <span className="label cz-detail">{d}</span>}
                {x.failures && x.failures.now + x.failures.before > 0 && (
                  <span className="label cz-detail">{x.failures.now} lookup{x.failures.now === 1 ? "" : "s"} or action{x.failures.now === 1 ? "" : "s"} failed this period <Change now={x.failures.now} before={x.failures.before} good="down" /></span>
                )}
              </span>
              <span className="cz-state">{STATE[x.state].word}</span>
            </li>
          );
        })}
        {team && !c.connections.length && <li className="is-none"><span className="cz-dot" aria-hidden="true" /><span className="cz-label">Nothing failing or missing</span><span className="cz-state" /></li>}
      </ul>
      <h6 className="cz-sub">Webhook deliveries that failed</h6>
      {c.webhooks.length ? (
        <ul className="cz-conn">
          {c.webhooks.slice(0, 8).map((w, i) => (
            <li key={`${w.client}-${w.endpoint}-${w.event}-${i}`} className="is-stop">
              <span className="cz-dot" aria-hidden="true" />
              <span className="cz-label">
                {team && w.client ? <><b>{w.client}</b> · </> : null}<span className="cz-mono">{w.endpoint}</span>
                <span className="label cz-detail"><span className="cz-mono">{w.event}</span>{w.lastStatus ? ` · last answered ${w.lastStatus}` : " · no answer"}</span>
              </span>
              <span className="cz-state"><b>{w.now}</b><Change now={w.now} before={w.before} good="down" /></span>
            </li>
          ))}
        </ul>
      ) : <p className="label cz-empty">None this period.</p>}
    </>
  );
}

export function CausesSection({ c, team }: { c: Causes; team?: boolean }) {
  return (
    <>
      <h4 className="int-lbl ins-h" id="ins-causes">Causes</h4>
      <p className="label">Why things happen, this period against the one before.</p>
      <div className="cz-grid">
        <section className="cz-card">
          <h5>Why conversations go to a person</h5>
          <p className="label">The reason Alexis handed each conversation to {team ? "the client's" : "your"} team.</p>
          <Bars rows={c.handoffs} team={team} mode="share" noun="handoffs" empty="No conversations went to a person." />
        </section>
        <section className="cz-card">
          <h5>What stops Alexis</h5>
          <p className="label">Requests stopped by a rule or check. One that stops many may be worth a look on {team ? "the client's" : "your"} Rules screen.</p>
          <Bars rows={c.stops} team={team} mode="share" noun="stopped requests" empty="Nothing was stopped by a rule or check." />
        </section>
        <section className="cz-card">
          <h5>Where customers still need help</h5>
          <p className="label">Topics where the customer answered &ldquo;I still need help&rdquo; after Alexis&apos;s answer, as a share of that topic&apos;s conversations, highest first.</p>
          <Bars rows={c.needHelp} team={team} mode="rate" empty="No customer said they still needed help." />
        </section>
        <section className="cz-card">
          <h5>Connections</h5>
          <p className="label">{team ? "Every client's connector and helpdesks, then the ones to look at." : "Your connector and helpdesks as they stand now."} &ldquo;Working&rdquo; means its last call succeeded.</p>
          <Connections c={c} team={team} />
        </section>
      </div>
    </>
  );
}
