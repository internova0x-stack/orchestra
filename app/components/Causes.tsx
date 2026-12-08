"use client";

import { Change } from "../back-office/insights/Insights";
import type { Causes, Cause, NeedHelp, Connection } from "@/lib/backoffice/insights";

// Insights step 2, causes (docs/INSIGHTS.md), shared by the console's Insights and the back office's (Dec 8, Tomi: "Go ahead"):
// why conversations go to a person, what stops Alexis, where customers still need help, and how the connections stand.
// `team` is the back office: each row also names the clients it touched.

/** A grouped reason with its taken-out amounts, references and numbers shown as quiet placeholders. */
export function Reason({ text }: { text: string }) {
  const parts = text.split(/(\{amount\}|\{ref\}|\{id\}|#)/);
  const word: Record<string, string> = { "{amount}": "amount", "{ref}": "reference", "{id}": "id", "#": "number" };
  return <>{parts.map((p, i) => (word[p] ? <span key={i} className="ph">{word[p]}</span> : p))}</>;
}

function Bars({ rows, team, empty, share }: { rows: Cause[]; team?: boolean; empty: string; share?: (c: Cause) => string | null }) {
  if (!rows.length) return <p className="label cz-empty">{empty}</p>;
  const top = Math.max(1, ...rows.map((r) => r.now));
  return (
    <ul className="cz-bars">
      {rows.slice(0, 8).map((r) => (
        <li key={r.key}>
          <div className="cz-row">
            <span className="cz-label"><Reason text={r.label} /></span>
            <span className="cz-n"><b>{r.now}</b>{share?.(r) && <span className="cz-share">{share(r)}</span>}<Change now={r.now} before={r.before} good="down" /></span>
          </div>
          <span className="cz-track" aria-hidden="true"><span style={{ width: `${Math.max(r.now ? 2 : 0, Math.round((r.now / top) * 100))}%` }} /></span>
          {team && r.clients.length > 0 && <span className="label cz-who">{r.clients.length === 1 ? r.clients[0] : `${r.clients.length} clients: ${r.clients.join(", ")}`}</span>}
        </li>
      ))}
    </ul>
  );
}

const STATE: Record<Connection["state"], { word: string; cls: string }> = {
  ok: { word: "Working", cls: "is-ok" }, failing: { word: "Failing", cls: "is-stop" }, sample: { word: "Sample", cls: "is-none" }, not_connected: { word: "Not connected", cls: "is-wait" },
};

function Connections({ c, team }: { c: Causes; team?: boolean }) {
  const counts = [
    { what: "Lookups and actions that failed", now: c.toolFailures.now, before: c.toolFailures.before, hint: "A connector that couldn't be reached or answered wrongly while Alexis was helping a customer." },
    { what: "Webhook deliveries that failed", now: c.webhookFailures.now, before: c.webhookFailures.before, hint: "Events Orkestra couldn't deliver to the endpoints on the Webhooks page." },
  ];
  return (
    <ul className="cz-conn">
      {c.connections.map((x, i) => (
        <li key={`${x.client}-${x.what}-${i}`} className={STATE[x.state].cls}>
          <span className="cz-dot" aria-hidden="true" />
          <span className="cz-label">{team && x.client ? <><b>{x.client}</b> · </> : null}{x.what}{x.detail && <span className="label cz-detail">{x.detail}</span>}</span>
          <span className="cz-state">{STATE[x.state].word}</span>
        </li>
      ))}
      {team && !c.connections.length && <li className="is-ok"><span className="cz-dot" aria-hidden="true" /><span className="cz-label">Every client&apos;s connector and helpdesks are working</span><span className="cz-state">Working</span></li>}
      {counts.map((k) => (
        <li key={k.what} className={k.now ? "is-stop" : "is-ok"}>
          <span className="cz-dot" aria-hidden="true" />
          <span className="cz-label">{k.what}<span className="label cz-detail">{k.hint}</span></span>
          <span className="cz-state"><b>{k.now}</b><Change now={k.now} before={k.before} good="down" /></span>
        </li>
      ))}
    </ul>
  );
}

export function CausesSection({ c, team }: { c: Causes; team?: boolean }) {
  const needShare = (r: Cause) => { const of = (r as NeedHelp).of; return of ? `of ${of}` : null; };
  return (
    <>
      <h4 className="int-lbl ins-h">Causes</h4>
      <p className="label">Why things happen, this period against the one before.</p>
      <div className="cz-grid">
        <section className="cz-card">
          <h5>Why conversations go to a person</h5>
          <p className="label">The reason Alexis handed each conversation to {team ? "the client's" : "your"} team.</p>
          <Bars rows={c.handoffs} team={team} empty="No conversations went to a person." />
        </section>
        <section className="cz-card">
          <h5>What stops Alexis</h5>
          <p className="label">Requests stopped by a rule or check. One that stops many may be worth a look on {team ? "the client's" : "your"} Rules screen.</p>
          <Bars rows={c.stops} team={team} empty="Nothing was stopped by a rule or check." />
        </section>
        <section className="cz-card">
          <h5>Where customers still need help</h5>
          <p className="label">Topics where the customer answered &ldquo;I still need help&rdquo; after Alexis&apos;s answer, out of that topic&apos;s conversations.</p>
          <Bars rows={c.needHelp} team={team} empty="No customer said they still needed help." share={needShare} />
        </section>
        <section className="cz-card">
          <h5>Connections</h5>
          <p className="label">{team ? "Connectors and helpdesks failing or missing at any client, and failures this period." : "Your connector and helpdesks as they stand now, and failures this period."}</p>
          <Connections c={c} team={team} />
        </section>
      </div>
    </>
  );
}
