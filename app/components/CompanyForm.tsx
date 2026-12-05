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
  draft: { label: "Not sent yet", tone: "tag-pending", text: "Give the information below, then send it to Orkestra for review." },
  more: { label: "More needed", tone: "tag-pending", text: "Orkestra asked for more. Make the changes below and send it again." },
  review: { label: "With Orkestra", tone: "tag-market", text: "Orkestra is reviewing it and will email your admins. It can't be changed meanwhile." },
  approved: { label: "Approved", tone: "tag-live", text: "Orkestra approved your company." },
  rejected: { label: "Not approved", tone: "tag-declined", text: "Orkestra couldn't approve your company." },
  not_needed: { label: "Not needed", tone: "tag-market", text: "The Orkestra team set up your company, so it checked these itself." },
};
const ITEM: Record<"given" | "missing" | "seen", { label: string; tone: string }> = {
  given: { label: "Given", tone: "tag-live" }, seen: { label: "Seen by Orkestra", tone: "tag-live" }, missing: { label: "Missing", tone: "tag-pending" },
};

/** The progress card (Tomi, Dec 5): a count and bar, each piece of information with its state, and the overall status. */
export function CheckProgress({ c, compact = false }: { c: Checks; compact?: boolean }) {
  const stage = stageOf(c);
  const pct = c.progress.total ? Math.round((c.progress.given / c.progress.total) * 100) : 0;
  return (
    <section className="panel cp" aria-label="Registration progress">
      <div className="cp-top">
        <div>
          <div className="cp-count"><b>{c.progress.given} of {c.progress.total}</b> given</div>
          <p className="label cp-text">{STAGE[stage].text}</p>
        </div>
        <span className={`tag ${STAGE[stage].tone}`}>{STAGE[stage].label}</span>
      </div>
      <div className="cp-bar" role="progressbar" aria-valuemin={0} aria-valuemax={c.progress.total} aria-valuenow={c.progress.given} aria-label="Information given">
        <span style={{ width: `${pct}%` }} />
      </div>
      {!compact && (
        <ul className="cp-list">
          {c.progress.items.map((i) => (
            <li key={i.id}>
              <span className={`cp-dot ${i.state}`} aria-hidden="true">{i.state === "missing" ? "" : "✓"}</span>
              <a href={`#${i.id}`} className="cp-name">{i.name}</a>
              <span className="label cp-note">{i.note ?? ""}</span>
              <span className={`tag ${ITEM[i.state].tone}`}>{stage === "review" && i.state !== "missing" ? "Sent" : ITEM[i.state].label}</span>
            </li>
          ))}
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

      <h3 className="dev-h" id="details">Company details</h3>
      <div className="int-form" style={{ maxWidth: 640 }}>
        <label><span className="label">Registered company name</span><input className="filter-input" disabled={locked} value={d.registeredName} onChange={(e) => edit({ registeredName: e.target.value })} placeholder={c.company} /></label>
        <label><span className="label">Registration number</span><input className="filter-input" disabled={locked} value={d.registrationNumber} onChange={(e) => edit({ registrationNumber: e.target.value })} /></label>
        <label><span className="label">Registered address</span><input className="filter-input" disabled={locked} value={d.registeredAddress} onChange={(e) => edit({ registeredAddress: e.target.value })} /></label>
        <label><span className="label">Regulator{licensed ? "" : " (if your company is regulated)"}</span><input className="filter-input" disabled={locked} value={d.regulator} onChange={(e) => edit({ regulator: e.target.value })} /></label>
        <label><span className="label">Licence number{licensed ? "" : " (if any)"}</span><input className="filter-input" disabled={locked} value={d.licenceNumber} onChange={(e) => edit({ licenceNumber: e.target.value })} /></label>
      </div>

      <h3 className="dev-h" id="people">Directors and owners</h3>
      <p className="label">Every director, and everyone who owns 10% or more (with their share).</p>
      <div className="int-form" style={{ maxWidth: 640 }}>
        {d.people.map((p, i) => (
          <div className="dev-row" key={i}>
            <input className="filter-input dev-input" aria-label="Full name" placeholder="Full name" disabled={locked} value={p.name} onChange={(e) => editPerson(i, { name: e.target.value })} />
            <select className="team-select" aria-label="Role" disabled={locked} value={p.role} onChange={(e) => editPerson(i, { role: e.target.value as Person["role"] })}>
              {(Object.keys(ROLE) as Person["role"][]).map((r) => <option key={r} value={r}>{ROLE[r]}</option>)}
            </select>
            {p.role !== "director" && <input className="filter-input" style={{ width: 90 }} aria-label="Share (%)" placeholder="Share %" inputMode="decimal" disabled={locked} value={p.share ?? ""} onChange={(e) => editPerson(i, { share: e.target.value === "" ? null : Number(e.target.value) })} />}
            {!locked && <button className="copy" onClick={() => edit({ people: d.people.filter((_, j) => j !== i) })}>Remove</button>}
          </div>
        ))}
        {!locked && <div className="dev-row"><button className="btn" onClick={() => edit({ people: [...d.people, { name: "", role: "director", share: null }] })}>Add a person</button></div>}
      </div>
      {!locked && <div className="dev-row"><button className="btn btn-primary" disabled={!dirty} onClick={() => save()}>Save details</button>{c.updatedAt && <span className="label">Last saved {when(c.updatedAt)} by {c.updatedBy}</span>}</div>}

      <h3 className="dev-h" id="documents">Documents</h3>
      <p className="label">{c.country ? `For your market and use case${c.useCase ? ` (${c.useCase})` : ""}.` : ""} PDF, JPEG or PNG, up to 4 MB each.</p>
      <ul className="bo-checklist">
        {c.required.map((r) => (
          <li key={r.id} id={`doc-${r.id}`} className={r.files.length || r.seen ? "done" : ""}>
            <span className="bo-tick" aria-hidden="true">{r.files.length || r.seen ? "✓" : ""}</span>
            <span>
              <b>{r.name}</b>
              {r.files.map((f) => (
                <span key={f.id} className="label bo-how">
                  <a href={`${api}/documents/${f.id}`} target="_blank" rel="noopener">{f.filename}</a> · {kb(f.size)} · {f.uploaded_by}, {when(f.uploaded_at)}
                  {!locked && <> · <button className="copy" onClick={() => remove(f)}>Remove</button></>}
                </span>
              ))}
              {r.seen && <span className="label bo-how">Seen elsewhere by Orkestra ({r.seen.by}, {when(r.seen.at)}): {r.seen.note}{reviewer && <> · <button className="copy" onClick={() => seen(r.id, r.name, true)}>Undo</button></>}</span>}
              {reviewer && !r.files.length && !r.seen && <span className="label bo-how"><button className="copy" onClick={() => seen(r.id, r.name)}>Mark as seen elsewhere</button></span>}
            </span>
            {!locked && (
              <label className="btn">
                {busy === r.id ? "Uploading…" : r.files.length ? "Add another" : "Upload"}
                <input type="file" accept="application/pdf,image/jpeg,image/png" hidden disabled={busy !== null} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void upload(r.id, f); }} />
              </label>
            )}
          </li>
        ))}
      </ul>

      {!reviewer && !locked && c.approval !== "approved" && (
        <>
          <h3 className="dev-h">Send for review</h3>
          {c.missing.length ? <p className="label">Still needed: {c.missing.join("; ")}.</p> : <p className="label">Everything is here.</p>}
          <div className="dev-row"><button className="btn btn-primary" disabled={c.missing.length > 0 && !dirty} onClick={submit}>Send for review</button></div>
        </>
      )}
    </div>
  );
}
