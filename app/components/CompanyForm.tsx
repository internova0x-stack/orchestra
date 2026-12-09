"use client";

import { useCallback, useEffect, useRef, useState } from "react";

// Company checks (Dec 4, docs/EXPANSION.md Part B steps 2 and 3; lib/companyChecks.ts): the operations admin gives the
// company's registered details, directors and owners, regulator and licence, and uploads the documents its country and use
// case need, then sends them to Orkestra for review. The same form is the back office's (`reviewer`): an Owner or Admin can
// fill it in on the company's behalf and mark a document as seen elsewhere; the decision itself is in the back office.

interface Person { name: string; role: "director" | "owner" | "director_owner"; share: number | null }
interface Details { registeredName: string; registrationNumber: string; registeredAddress: string; regulator: string; licenceNumber: string; people: Person[] }
interface File { id: number; filename: string; size: number; uploaded_by: string; uploaded_at: string }
interface Seen { by: string; at: string; note: string }
export interface Checks {
  company: string; country: string | null; useCase: string | null; approval: string | null; status: "draft" | "submitted";
  details: Details; submittedAt: string | null; submittedBy: string | null; updatedAt: string | null; updatedBy: string | null;
  decision: "approved" | "rejected" | "more" | null; decisionNote: string | null; decidedBy: string | null; decidedAt: string | null;
  required: { id: string; name: string; files: File[]; seen: Seen | null }[]; missing: string[];
  progress: { items: { id: string; name: string; state: "given" | "missing" | "seen"; note: string | null }[]; given: number; total: number };
}

type Stage = "draft" | "more" | "review" | "approved" | "rejected" | "not_needed";
/** Where the company's registration stands, for the status line. */
export function stageOf(c: Pick<Checks, "approval" | "status" | "decision">): Stage {
  if (c.approval === null) return "not_needed";
  if (c.approval === "approved") return "approved";
  if (c.approval === "rejected") return "rejected";
  if (c.status === "submitted") return "review";
  return c.decision === "more" ? "more" : "draft";
}
const STAGE: Record<Stage, { label: string; tone: string; text: string }> = {
  draft: { label: "Not sent yet", tone: "wait", text: "Give the information below, then send it to Orkestra for review." },
  more: { label: "More needed", tone: "wait", text: "Orkestra asked for more. Make the changes below and send it again." },
  review: { label: "With Orkestra", tone: "brand", text: "Orkestra is reviewing it and will email your admins. It can't be changed meanwhile." },
  approved: { label: "Approved", tone: "ok", text: "Orkestra approved your company." },
  rejected: { label: "Not approved", tone: "stop", text: "Orkestra couldn't approve your company." },
  not_needed: { label: "Not needed", tone: "brand", text: "The Orkestra team set up your company, so it checked these itself." },
};
const ITEM: Record<"given" | "missing" | "seen", string> = { given: "Given", seen: "Seen by Orkestra", missing: "Missing" };

/** The progress card (Tomi, Dec 5; redrawn Dec 9, "Apple level design"): a count and a thin bar, the overall status as a
 *  soft capsule, then an inset grouped list, one row per piece of information: a check or an empty circle, its name
 *  with what's still needed underneath, its state and a chevron to that section. Styles: `.cp-*` in globals.css. */
export function CheckProgress({ c, compact = false }: { c: Checks; compact?: boolean }) {
  const stage = stageOf(c);
  const pct = c.progress.total ? Math.round((c.progress.given / c.progress.total) * 100) : 0;
  return (
    <section className="cp" aria-label="Registration progress">
      <div className="cp-top">
        <div className="cp-count"><b>{c.progress.given}</b> of {c.progress.total} given</div>
        <span className={`cp-status ${STAGE[stage].tone}`}>{STAGE[stage].label}</span>
      </div>
      <div className="cp-bar" role="progressbar" aria-valuemin={0} aria-valuemax={c.progress.total} aria-valuenow={c.progress.given} aria-label="Information given">
        <span style={{ width: `${pct}%` }} />
      </div>
      <p className="cp-text">{STAGE[stage].text}</p>
      {!compact && (
        <ul className="cp-list">
          {c.progress.items.map((i) => {
            const done = i.state !== "missing";
            return (
              <li key={i.id}>
                <a href={`#${i.id}`} className={done ? "cp-row done" : "cp-row"}>
                  <span className="cp-dot" aria-hidden="true">
                    {done && <svg viewBox="0 0 20 20" width="22" height="22"><circle cx="10" cy="10" r="10" fill="currentColor" /><path d="M6 10.3 8.7 13 14 7.5" fill="none" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>}
                  </span>
                  <span className="cp-main">
                    <span className="cp-name">{i.name}</span>
                    {i.note && <span className="cp-note">{i.note}</span>}
                  </span>
                  <span className="cp-state">{stage === "review" && done ? "Sent" : ITEM[i.state]}</span>
                  <svg className="cp-chev" viewBox="0 0 8 14" width="7" height="12" aria-hidden="true"><path d="M1 1l6 6-6 6" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
                </a>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "");
const kb = (n: number) => (n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.ceil(n / 1024)} KB`);
const ROLE: Record<Person["role"], string> = { director: "Director", owner: "Owner", director_owner: "Director and owner" };

/** `api` serves the checks (GET, PUT details, POST actions) and `${api}/documents` the files. */
export function CompanyForm({ api, reviewer = false, registration = false, embedded = false, onLoaded, onSent }: { api: string; reviewer?: boolean; registration?: boolean; embedded?: boolean; onLoaded?: (c: Checks) => void; onSent?: () => void }) {
  const [c, setC] = useState<Checks | null>(null);
  const [d, setD] = useState<Details | null>(null);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const loaded = useRef(onLoaded);
  loaded.current = onLoaded;
  const load = useCallback(async () => {
    const r = await fetch(api, { cache: "no-store" }).catch(() => null);
    if (!r || !r.ok) { setErr(reviewer ? "Couldn't open them." : "Only operations admins can see the company checks."); return; }
    const j = (await r.json()) as Checks;
    setC(j);
    setD((cur) => (cur && dirty ? cur : j.details));
    loaded.current?.(j);
  }, [dirty, api, reviewer]);
  useEffect(() => { load(); }, [load]);

  const edit = (patch: Partial<Details>) => { setD({ ...(d as Details), ...patch }); setDirty(true); };
  const editPerson = (i: number, patch: Partial<Person>) => edit({ people: d!.people.map((p, j) => (j === i ? { ...p, ...patch } : p)) });

  async function save(quiet = false) {
    setErr(null);
    if (!quiet) setMsg(null);
    const r = await fetch(api, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(d) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.ok === false) { setErr(j.error ?? "That didn't save."); return false; }
    setDirty(false);
    if (!quiet) setMsg("Saved.");
    await load();
    return true;
  }

  async function upload(docType: string, file: globalThis.File) {
    setErr(null);
    setMsg(null);
    setBusy(docType);
    const fd = new FormData();
    fd.set("docType", docType);
    fd.set("file", file);
    const r = await fetch(`${api}/documents`, { method: "POST", body: fd }).catch(() => null);
    const j = r ? await r.json().catch(() => ({})) : {};
    setBusy(null);
    if (!r || !r.ok || j.ok === false) { setErr(j.error ?? "That didn't upload."); return; }
    setMsg(`${file.name} uploaded.`);
    await load();
  }

  async function remove(f: File) {
    if (!window.confirm(`Remove ${f.filename}?`)) return;
    const r = await fetch(`${api}/documents/${f.id}`, { method: "DELETE" });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.ok === false) { setErr(j.error ?? "That didn't go through."); return; }
    await load();
  }

  async function submit() {
    if (dirty && !(await save(true))) return;
    if (!window.confirm("Send your company checks to Orkestra for review? You can't change them while they're being reviewed.")) return;
    setErr(null);
    const r = await fetch(api, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "submit" }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.ok === false) { setErr(j.error ?? "That didn't go through."); return; }
    setMsg("Sent for review. Orkestra will be in touch.");
    await load();
    onSent?.();
  }

  async function seen(docType: string, name: string, undo = false) {
    const note = undo ? "" : window.prompt(`Where was the ${name} seen? (for example, the registry's website on today's date)`);
    if (!undo && !note) return;
    setErr(null);
    const r = await fetch(api, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: undo ? "unseen" : "seen", docType, note }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.ok === false) { setErr(j.error ?? "That didn't go through."); return; }
    await load();
  }

  if (!c || !d) return <div className="dev-body">{err ? <div className="case-error" role="alert">{err}</div> : <div className="empty">Loading…</div>}</div>;
  const locked = c.status === "submitted";
  const licensed = c.required.some((r) => r.id === "licence");
  return (
    <div className={reviewer ? undefined : embedded ? "checks-embedded" : "dev-body"}>
      {!reviewer && <CheckProgress c={c} />}
      {!reviewer && c.decision === "more" && c.status === "draft" && <div className="int-note wait" role="note"><b>Orkestra asked for more</b> ({when(c.decidedAt)}): {c.decisionNote} Make the changes below and send them again.</div>}
      {!reviewer && c.approval === "rejected" && <div className="case-error" role="alert">Orkestra couldn&apos;t approve your company{c.decisionNote ? `: ${c.decisionNote}` : "."} Alexis, your website chat, support email and API keys stay switched off. Reply to Orkestra&apos;s email if you have questions.</div>}
      {!reviewer && locked && <p className="label">Sent for review {when(c.submittedAt)} by {c.submittedBy}.</p>}
      {!reviewer && !locked && c.approval === "pending" && <p className="label">Orkestra checks every company before Alexis answers its customers: that it is registered, who runs and owns it, and its licence where one is needed.</p>}
      {reviewer && <p className="label">{locked ? `Sent for review ${when(c.submittedAt)} by ${c.submittedBy}: locked. Ask for more to open it again for them.` : "A draft: you can fill it in on the company's behalf (it shows your name, from Orkestra)."}{c.missing.length ? ` Still missing: ${c.missing.join("; ")}.` : " Nothing missing."}</p>}
      {!reviewer && <p className="label">Only your operations admins and Orkestra&apos;s reviewers can see these. Every upload and every time a document is opened is recorded. The list of documents is a sample, to be confirmed by Orkestra&apos;s legal adviser.</p>}
      {err && <div className="case-error" role="alert">{err}</div>}
      {msg && <div className="label" role="status">{msg}</div>}

      {/* Company details and directors (Dec 9, Tomi: "Apple level design", with Claude's Playground as the reference for fields):
          the label above in regular weight, a softly filled field with no border, a placeholder saying what goes in it,
          quiet filled pills for secondary buttons. Styles: `.cf-*` in globals.css. */}
      <section className="cf-section">
        <h3 className="cf-h" id="details">Company details</h3>
        <div className="cf-fields">
          <label className="cf-field"><span className="cf-label">Registered name</span><input className="cf-input" disabled={locked} value={d.registeredName} onChange={(e) => edit({ registeredName: e.target.value })} placeholder={`As on your certificate of incorporation, e.g. ${c.company}`} /></label>
          <div className="cf-pair">
            <label className="cf-field"><span className="cf-label">Registration number</span><input className="cf-input" disabled={locked} value={d.registrationNumber} onChange={(e) => edit({ registrationNumber: e.target.value })} placeholder="The number on your certificate" /></label>
            <label className="cf-field"><span className="cf-label">Licence number</span><input className="cf-input" disabled={locked} value={d.licenceNumber} onChange={(e) => edit({ licenceNumber: e.target.value })} placeholder={licensed ? "From your licence" : "If you have one (optional)"} /></label>
          </div>
          <label className="cf-field"><span className="cf-label">Registered address</span><input className="cf-input" disabled={locked} value={d.registeredAddress} onChange={(e) => edit({ registeredAddress: e.target.value })} placeholder="Where the company is registered" /></label>
          <label className="cf-field"><span className="cf-label">Regulator</span><input className="cf-input" disabled={locked} value={d.regulator} onChange={(e) => edit({ regulator: e.target.value })} placeholder={licensed ? "Who licenses you, e.g. the central bank" : "If you're regulated (optional)"} /></label>
        </div>
      </section>

      <section className="cf-section">
        <h3 className="cf-h" id="people">Directors and owners</h3>
        <p className="cf-foot">Every director, and everyone who owns 10% or more, with their share.</p>
        <div className="cf-people">
          {d.people.map((p, i) => (
            <div className="cf-person" key={i}>
              <input className="cf-input cf-name" aria-label="Full name" placeholder="Full name, as on their ID" disabled={locked} value={p.name} onChange={(e) => editPerson(i, { name: e.target.value })} />
              <select className="cf-input cf-select" aria-label="Role" disabled={locked} value={p.role} onChange={(e) => editPerson(i, { role: e.target.value as Person["role"] })}>
                {(Object.keys(ROLE) as Person["role"][]).map((r) => <option key={r} value={r}>{ROLE[r]}</option>)}
              </select>
              {p.role !== "director" && (
                <span className="cf-input cf-share"><input aria-label="Share (%)" placeholder="0" inputMode="decimal" disabled={locked} value={p.share ?? ""} onChange={(e) => editPerson(i, { share: e.target.value === "" ? null : Number(e.target.value) })} />%</span>
              )}
              {!locked && (
                <button className="cf-icon" aria-label={`Remove ${p.name || "this person"}`} title="Remove" onClick={() => edit({ people: d.people.filter((_, j) => j !== i) })}>
                  <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><path d="M3.5 5.5h13M8 5.5V4a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v1.5M5.5 5.5l.7 10.1a1.5 1.5 0 0 0 1.5 1.4h4.6a1.5 1.5 0 0 0 1.5-1.4l.7-10.1" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
                </button>
              )}
            </div>
          ))}
          {locked && !d.people.length && <p className="cf-foot">No one added.</p>}
          {!locked && (
            <button className="cf-pill" onClick={() => edit({ people: [...d.people, { name: "", role: "director", share: null }] })}>
              <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M8 3v10M3 8h10" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>
              Add a person
            </button>
          )}
        </div>
      </section>
      {!locked && (
        <div className="cf-actions">
          <button className="cf-primary" disabled={!dirty} onClick={() => save()}>Save details</button>
          {c.updatedAt && <span className="cf-foot">Last saved {when(c.updatedAt)} by {c.updatedBy}</span>}
        </div>
      )}

      <section className="cf-section">
      <h3 className="cf-h" id="documents">Documents</h3>
      <p className="cf-foot">{c.country ? `What we need for your market and use case${c.useCase ? ` (${c.useCase.charAt(0).toLowerCase() + c.useCase.slice(1)})` : ""}. ` : ""}PDF, JPEG or PNG, up to 4 MB each.</p>
      {/* Documents (Dec 9, Tomi: "Apple level design"): an inset grouped list, one row per document: an icon, the name,
          a quiet line saying what is there, and a tinted pill to upload. Styles: `.docs-*` in globals.css. */}
      <ul className="docs-list">
        {c.required.map((r) => {
          const done = r.files.length > 0 || !!r.seen;
          return (
            <li key={r.id} id={`doc-${r.id}`} className={done ? "docs-row done" : "docs-row"}>
              <span className="docs-icon" aria-hidden="true">
                {done
                  ? <svg viewBox="0 0 20 20" width="18" height="18"><path d="M5 10.4 8.3 13.6 15 6.8" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
                  : <svg viewBox="0 0 20 20" width="18" height="18"><path d="M11.5 2.75H6A1.75 1.75 0 0 0 4.25 4.5v11A1.75 1.75 0 0 0 6 17.25h8a1.75 1.75 0 0 0 1.75-1.75V7l-4.25-4.25Z M11.5 2.75V7h4.25" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" /></svg>}
              </span>
              <div className="docs-text">
                <span className="docs-name">{r.name}</span>
                {!r.files.length && !r.seen && <span className="docs-sub">{busy === r.id ? "Uploading…" : "Not uploaded yet"}</span>}
                {r.files.map((f) => (
                  <span key={f.id} className="docs-sub">
                    <a href={`${api}/documents/${f.id}`} target="_blank" rel="noopener">{f.filename}</a> · {kb(f.size)} · {f.uploaded_by}, {when(f.uploaded_at)}
                    {!locked && <> · <button className="docs-quiet" onClick={() => remove(f)}>Remove</button></>}
                  </span>
                ))}
                {r.seen && <span className="docs-sub">Seen elsewhere by Orkestra ({r.seen.by}, {when(r.seen.at)}): {r.seen.note}{reviewer && <> · <button className="docs-quiet" onClick={() => seen(r.id, r.name, true)}>Undo</button></>}</span>}
                {reviewer && !done && <span className="docs-sub"><button className="docs-quiet" onClick={() => seen(r.id, r.name)}>Mark as seen elsewhere</button></span>}
              </div>
              {!locked && (
                <label className={r.files.length ? "docs-btn docs-btn-quiet" : "docs-btn"} aria-disabled={busy !== null}>
                  {!r.files.length && <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M8 11V3m0 0L4.75 6.25M8 3l3.25 3.25M3 13h10" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>}
                  {busy === r.id ? "Uploading…" : r.files.length ? "Add another" : "Upload"}
                  <input type="file" accept="application/pdf,image/jpeg,image/png" hidden disabled={busy !== null} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void upload(r.id, f); }} />
                </label>
              )}
            </li>
          );
        })}
      </ul>
      </section>

      {!reviewer && !locked && c.approval !== "approved" && (
        <>
          <section className="cf-section cf-send">
            <h3 className="cf-h">Send for review</h3>
            <p className="cf-foot">{c.missing.length ? `Still needed: ${c.missing.join("; ")}.` : "Everything is here. Once it's sent, it can't be changed while Orkestra reviews it."}</p>
            <button className="cf-primary cf-primary-wide" disabled={c.missing.length > 0 && !dirty} onClick={submit}>Send for review</button>
          </section>
        </>
      )}
    </div>
  );
}
