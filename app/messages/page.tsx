"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import DraftButton from "../components/DraftButton";
import StaffActions from "../components/StaffActions";
import { StatusChip, UrgencyChip } from "../components/Chat";
import { PLAY_EVENT, PLAY_KEY, RESET_EVENT, setPlay } from "../components/events";
import { plainText } from "@/lib/plainText";

// Still going: the same list as lib/cases.ts OPEN (Listening tickets aren't Alexis's to finish).
const OPEN_STATUSES = ["In progress", "Taken over", "Waiting for the team", "Waiting on customer", "Handed off", "Needs approval"];

// The console's Inbox: every customer conversation as it comes in. Alexis answers each one; the team
// watches the chat and her activity live, takes a conversation over to reply in person, and hands it back.

interface CaseRow {
  id: string; customer: string | null; business: string | null; verified: boolean;
  category: string; status: string; urgency: string | null; references: string[]; takenOverBy: string | null;
  channel: "app" | "web" | "whatsapp" | "email" | "helpdesk"; subject: string | null;
  language: string; review: { rating: "good" | "needs_work"; note: string | null; by: string } | null;
  started: string; lastActivity: string; messages: number; firstMessage: string | null; startedBy?: "alexis" | null;
  listen?: { source: string; externalId: string; team: string | null; urgency: string | null } | null;
}
interface Counts { total: number; open: number; resolvedByAlexis: number; endedUnconfirmed: number; handedOff: number; urgentOpen: number; withoutPerson: number | null; finished: number }
interface ListenDetail {
  source: string; externalId: string;
  match: { user_id: string; name: string; holder: string; how: string } | null;
  analysis: { category: string; urgency: string; team: string; summary: string; wants: string; sentiment: string; fraud_signal: boolean; references: string[]; findings: string[]; draft: string | null; by: string } | null;
}
interface Detail {
  listen?: ListenDetail | null;
  transcript: { who: string; text: string; staff?: string }[];
  activity: { id: number; kind: string; summary: string; staff: string | null; created_at: string }[];
  handoffs: { reference: string; urgency: string; status: string; trigger: string; created_at: string }[];
  takenOverBy: string | null;
  awaitingTeam: string | null;
  language: string;
  review: { rating: "good" | "needs_work"; note: string | null; by: string } | null;
}
interface Staff { id: string; name: string; role: string }

const ALL = "all";
const LANGUAGE_NAME: Record<string, string> = { en: "English", fr: "French", pcm: "Pidgin" };
const CHANNEL_NAME = { app: "App chat", web: "Website chat", whatsapp: "WhatsApp", email: "Email", helpdesk: "Helpdesk" } as const;
const SOURCE_NAME: Record<string, string> = { zoho: "Zoho Desk", zendesk: "Zendesk", freshdesk: "Freshdesk", salesforce: "Salesforce", hubspot: "HubSpot", email: "Support mailbox", other: "Helpdesk" };

/** Where the customer wrote from, as a small labelled chip. */
function ChannelChip({ channel }: { channel: keyof typeof CHANNEL_NAME }) {
  return <span className={`chip chip-channel chip-${channel}`}>{CHANNEL_NAME[channel]}</span>;
}
const STATUS_ORDER = ["In progress", "Taken over", "Waiting on customer", "Handed off", "Needs approval", "Resolved by Alexis", "Ended, not confirmed", "Resolved by staff"];

function ago(iso: string) {
  const mins = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const h = Math.floor(mins / 60);
  return h < 24 ? `${h} h ago` : `${Math.floor(h / 24)} d ago`;
}
const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export default function InboxPage() {
  const [cases, setCases] = useState<CaseRow[] | null>(null);
  const [counts, setCounts] = useState<Counts | null>(null);
  const [allCategories, setAllCategories] = useState<string[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const [status, setStatus] = useState(ALL);
  const [category, setCategory] = useState(ALL);
  const [urgency, setUrgency] = useState(ALL);
  const [channel, setChannel] = useState(ALL);
  const [reviewed, setReviewed] = useState(ALL);
  const [translation, setTranslation] = useState<{ who: string; text: string; staff?: string }[] | null>(null);
  const [reviewNote, setReviewNote] = useState("");
  // Space for the conversation (Tomi, Nov 23): filters fold away, the review bar opens on demand, the activity can hide.
  const [showFilters, setShowFilters] = useState(false);
  const [showReview, setShowReview] = useState(false);
  const [showActivity, setShowActivity] = useState(true);
  useEffect(() => { try { setShowActivity(localStorage.getItem("orchestra-activity") !== "hidden"); } catch {} }, []);
  const toggleActivity = () => setShowActivity((v) => { try { localStorage.setItem("orchestra-activity", v ? "hidden" : "shown"); } catch {} return !v; });
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [staffList, setStaffList] = useState<Staff[]>([]);
  const [staffId, setStaffId] = useState("");
  const [reply, setReply] = useState("");
  const [acting, setActing] = useState(false);
  const [actError, setActError] = useState<string | null>(null);
  const picked = useRef(false);
  const chatRef = useRef<HTMLDivElement>(null);
  const staff = staffList.find((s) => s.id === staffId) ?? null;
  // Read-only roles (compliance, operations) see everything but can't act on conversations or cases (lib/auth.ts).
  const canAct = Boolean(staff && (staff.role === "support_agent" || staff.role === "supervisor"));
  // Deleting a customer's data on their request (Nov 27, lib/privacy.ts): operations admins only, after a preview.
  const [canErase, setCanErase] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [erase, setErase] = useState<{ conversations: number; verifiedCustomer: boolean; openCases: number } | { error: string } | null>(null);
  const [erasing, setErasing] = useState(false);
  async function eraseCall(action: "preview" | "erase") {
    if (!selected) return;
    setErasing(true);
    try {
      const r = await fetch("/api/privacy", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, conversation_id: selected }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.ok) { setErase({ error: j.error ?? "That didn't go through." }); return; }
      if (action === "preview") setErase(j);
      else { setErase(null); setSelected(null); setNotice(`Deleted ${j.conversations} conversation${j.conversations === 1 ? "" : "s"} and their details. The activity log keeps that each step happened, without the details.`); load(); }
    } finally {
      setErasing(false);
    }
  }

  // Play a customer (Dec 9, Tomi: "Put the chat in the middle and the activity log on the right side"): the customer app
  // sits between the list and the conversation, and the conversation side follows the chat being played, showing the
  // team's side only (no second transcript). Choosing another conversation stops following; the next message resumes it.
  const [playing, setPlaying] = useState(false);
  const [following, setFollowing] = useState<string | null>(null);
  const [followLive, setFollowLive] = useState(true);
  const playingRef = useRef(false);
  playingRef.current = playing;
  useEffect(() => {
    try { setPlaying(sessionStorage.getItem(PLAY_KEY) === "open"); } catch {}
    const onPlay = (e: Event) => setPlaying(Boolean((e as CustomEvent<boolean>).detail));
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== window.location.origin) return;
      const d = e.data as { type?: string; conversationId?: unknown };
      if (d?.type !== "orkestra:playing" || typeof d.conversationId !== "string") return;
      setFollowing(d.conversationId);
      setFollowLive(true);
    };
    window.addEventListener(PLAY_EVENT, onPlay);
    window.addEventListener("message", onMessage);
    return () => { window.removeEventListener(PLAY_EVENT, onPlay); window.removeEventListener("message", onMessage); };
  }, []);

  // A link from the Rules screen or a CRM note (/messages?c=<conversation>) opens that conversation.
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("c");
    if (id && /^[0-9a-f-]{36}$/i.test(id)) { picked.current = true; setSelected(id); }
  }, []);

  useEffect(() => {
    fetch("/api/staff/users", { cache: "no-store" }).then((r) => r.json()).then((j) => { setStaffList(j.staff ?? []); setStaffId(j.staff?.[0]?.id ?? ""); setCanErase((j.permissions ?? []).includes("data_erase")); }).catch(() => {});
  }, []);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/cases", { cache: "no-store" });
      const json = await res.json();
      if (!res.ok) { setProblem(json.message ?? "The database isn't connected yet."); setCases([]); return; }
      setProblem(null);
      setCases(json.cases);
      setCounts(json.counts);
      if (json.categories) setAllCategories(json.categories);
      // Open the newest conversation on arrival, so a message sent from the customer app shows at once.
      if (!picked.current && !playingRef.current && json.cases.length) { picked.current = true; setSelected(json.cases[0].id); }
    } catch {
      setProblem("Couldn't reach the app's server.");
      setCases([]);
    }
  }, []);

  const loadDetail = useCallback(async (id: string) => {
    const res = await fetch(`/api/cases/${id}`, { cache: "no-store" }).catch(() => null);
    if (res?.ok) {
      const d = (await res.json()) as Detail;
      setDetail((cur) => (selectedRef.current === id ? d : cur));
    }
  }, []);
  const selectedRef = useRef<string | null>(null);
  selectedRef.current = selected;

  useEffect(() => {
    load();
    const t = setInterval(() => document.visibilityState === "visible" && load(), 3000);
    const onReset = () => { setSelected(null); setDetail(null); picked.current = false; load(); };
    window.addEventListener(RESET_EVENT, onReset);
    return () => { clearInterval(t); window.removeEventListener(RESET_EVENT, onReset); };
  }, [load]);

  useEffect(() => {
    setDetail(null);
    setActError(null);
    setTranslation(null);
    setReviewNote("");
    if (!selected) return;
    loadDetail(selected);
    const t = setInterval(() => document.visibilityState === "visible" && loadDetail(selected), 2000);
    return () => clearInterval(t);
  }, [selected, loadDetail]);

  // Follow the conversation as it grows.
  const lines = detail?.transcript.length ?? 0;
  useEffect(() => { chatRef.current?.scrollTo({ top: chatRef.current.scrollHeight, behavior: "smooth" }); }, [lines, selected]);

  // Every category, not only those the current conversations have, with how many are in each.
  const categories = useMemo(() => [...new Set([...allCategories, ...(cases ?? []).map((c) => c.category)])].sort(), [cases, allCategories]);
  const inCategory = useMemo(() => {
    const n = new Map<string, number>();
    for (const c of cases ?? []) n.set(c.category, (n.get(c.category) ?? 0) + 1);
    return n;
  }, [cases]);
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (cases ?? []).filter((c) =>
      (status === ALL || (status === "open" ? OPEN_STATUSES.includes(c.status) : c.status === status)) &&
      (category === ALL || c.category === category) &&
      (urgency === ALL || (urgency === "none" ? !c.urgency : c.urgency === urgency)) &&
      (channel === ALL || c.channel === channel) &&
      (reviewed === ALL || (reviewed === "none" ? !c.review : c.review?.rating === reviewed)) &&
      (!q || [c.customer, c.business, c.firstMessage, c.subject, ...c.references].some((v) => v?.toLowerCase().includes(q))));
  }, [cases, status, category, urgency, channel, reviewed, search]);

  // Follow the played conversation once it reaches the list.
  const followedArrived = Boolean(following && cases?.some((x) => x.id === following));
  useEffect(() => {
    if (playing && followLive && following && followedArrived && selected !== following) { picked.current = true; setSelected(following); }
  }, [playing, followLive, following, followedArrived, selected]);
  // While playing, the three columns fill the window to its bottom edge, whatever sits above them.
  const gridRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = gridRef.current;
    if (!el) return;
    if (!playing) { el.style.removeProperty("--grid-top"); return; }
    const fit = () => el.style.setProperty("--grid-top", `${Math.round(el.getBoundingClientRect().top + (el.closest(".page")?.scrollTop ?? 0))}px`);
    fit();
    window.addEventListener("resize", fit);
    const t = setTimeout(fit, 500);
    return () => { window.removeEventListener("resize", fit); clearTimeout(t); };
  }, [playing, counts === null]);
  const followMode = playing && followLive;
  const waitingForPlay = followMode && !followedArrived;
  const followed = followMode && followedArrived && selected === following;
  const c = cases?.find((x) => x.id === selected) ?? null;
  const takenBy = detail?.takenOverBy ?? null;
  const mine = Boolean(staff && takenBy === staff.name);
  const last = detail?.transcript[detail.transcript.length - 1];
  const waiting = detail?.awaitingTeam ?? null;
  const alexisWorking = Boolean(c && c.channel !== "helpdesk" && !takenBy && !waiting && last?.who === "Customer" && Date.now() - new Date(c.lastActivity).getTime() < 90_000);

  async function act(action: "take_over" | "hand_back" | "reply" | "review" | "translate", text?: string, rating?: "good" | "needs_work") {
    if (!selected) return;
    setActing(true);
    setActError(null);
    try {
      const res = await fetch(`/api/cases/${selected}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, staffId, text, rating, note: action === "review" ? reviewNote : undefined }) });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) setActError((json as { message?: string }).message ?? "That didn't go through. Try again.");
      else if (action === "reply") setReply("");
      else if (action === "translate") setTranslation((json as { translation: { who: string; text: string }[] }).translation);
      await Promise.all([loadDetail(selected), load()]);
    } catch {
      setActError("Couldn't reach the app's server. Try again.");
    } finally {
      setActing(false);
    }
  }

  const activeFilters = [status, category, urgency, channel, reviewed].filter((v) => v !== ALL).length;
  // The conversation's toolbar, on the right: review, translate, and showing or hiding the activity.
  const toolbarExtras = (
    <span className="toolbar-extras">
      {detail?.review && <span className={`tag tag-${detail.review.rating === "good" ? "live" : "pending"}`}>{detail.review.rating === "good" ? "Good" : "Needs work"} · {detail.review.by}</span>}
      {canAct && <button className={`btn${showReview ? " on" : ""}`} aria-expanded={showReview} onClick={() => setShowReview((v) => !v)}>Review</button>}
      {detail && detail.language !== "en" && (
        translation
          ? <button className="btn" onClick={() => setTranslation(null)}>Original ({LANGUAGE_NAME[detail.language] ?? detail.language})</button>
          : <button className="btn" disabled={!canAct || acting} onClick={() => act("translate")}>Translate</button>
      )}
      {canErase && detail && <button className="btn" aria-expanded={Boolean(erase)} onClick={() => (erase ? setErase(null) : eraseCall("preview"))} disabled={erasing}>Delete data</button>}
      <button className={`btn${showActivity ? " on" : ""}`} aria-pressed={showActivity} onClick={toggleActivity} title={showActivity ? "Hide what Alexis is doing" : "Show what Alexis is doing"}>Activity</button>
    </span>
  );

  return (
    <div className="cases-page">
      {counts && (
        <div className="stat-strip" aria-label="Message numbers">
          <MiniStat value={counts.total} label="conversations" />
          <MiniStat value={counts.open} label="open now" />
          {/* Tomi, Dec 5: one figure, not two ("resolved without a person" was the same as a share). */}
          <MiniStat value={counts.withoutPerson == null ? "–" : `${counts.withoutPerson}%`} label="resolved by Alexis"
            note={counts.finished ? `${counts.resolvedByAlexis} of ${counts.finished}` : undefined} />
          <MiniStat value={counts.handedOff} label="handed to a person" />
          <MiniStat value={counts.urgentOpen} label="urgent and open" tone={counts.urgentOpen ? "stop" : undefined} />
        </div>
      )}

      <div ref={gridRef} className={`cases-grid${playing ? " playing" : ""}`}>
        <section className="panel" aria-label="Conversations">
          <div className="filters">
            <label className="sr-only" htmlFor="case-search">Search</label>
            <div className="search-row">
              <input id="case-search" className="filter-input" placeholder="Search name or reference" value={search} onChange={(e) => setSearch(e.target.value)} />
              <button className={`btn filters-toggle${activeFilters ? " on" : ""}`} aria-expanded={showFilters} onClick={() => setShowFilters((v) => !v)}>
                Filters{activeFilters ? ` · ${activeFilters}` : ""}
                <svg className={`chevron${showFilters ? " up" : ""}`} viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
              </button>
            </div>
            {showFilters && <div className="filter-row">
              <Filter label="Status" value={status} onChange={setStatus} options={[[ALL, "Status"], ["open", "All open"], ...STATUS_ORDER.map((s) => [s, s] as [string, string])]} />
              <Filter label="Category" value={category} onChange={setCategory} options={[[ALL, "Category"], ...categories.map((s) => [s, `${s} (${inCategory.get(s) ?? 0})`] as [string, string])]} />
              <Filter label="Urgency" value={urgency} onChange={setUrgency} options={[[ALL, "Urgency"], ["urgent", "Urgent"], ["high", "High"], ["normal", "Normal"], ["none", "Not handed off"]]} />
              <Filter label="Channel" value={channel} onChange={setChannel} options={[[ALL, "Channel"], ["app", "App chat"], ["web", "Website chat"], ["whatsapp", "WhatsApp"], ["email", "Email"], ["helpdesk", "Helpdesk (listening)"]]} />
              <Filter label="Review" value={reviewed} onChange={setReviewed} options={[[ALL, "Review"], ["none", "Not reviewed"], ["good", "Good"], ["needs_work", "Needs work"]]} />
              {activeFilters > 0 && <button className="btn btn-link" onClick={() => { setStatus(ALL); setCategory(ALL); setUrgency(ALL); setChannel(ALL); setReviewed(ALL); }}>Clear filters</button>}
              {canAct && <SampleTicket onSent={load} />}
            </div>}
            <span className="label">{shown.length} of {cases?.length ?? 0} conversations · updates live</span>
          </div>
          {notice && <div className="int-note ok" role="status">{notice} <button className="copy" onClick={() => setNotice(null)}>Dismiss</button></div>}
          <div className="case-list">
            {problem && <div className="empty">{problem}</div>}
            {cases === null && <div className="empty">Loading conversations…</div>}
            {cases && cases.length === 0 && !problem && (
              <div className="empty">{typeof document !== "undefined" && /(?:^|;\s*)console_view=live(?:;|$)/.test(document.cookie)
                ? "No real customers yet. Their conversations arrive here once Alexis is answering them."
                : "No conversations yet. Choose Play a customer (top right), send a message as the customer, and it arrives here."}</div>
            )}
            {cases && cases.length > 0 && shown.length === 0 && <div className="empty">No conversations match these filters.</div>}
            {shown.map((k) => (
              <button key={k.id} className="case-row" aria-current={selected === k.id ? "true" : undefined} onClick={() => { picked.current = true; setSelected(k.id); if (k.id !== following) setFollowLive(false); }}>
                <span className="case-top">
                  <StatusChip status={k.status} />
                  {k.urgency && <UrgencyChip urgency={k.urgency} />}
                  <ChannelChip channel={k.channel} />
                  {k.startedBy === "alexis" && <span className="chip chip-info" title="Alexis messaged the customer about a failed payment">Started by Alexis</span>}
                  {k.listen && <span className="chip chip-info" title="A ticket in the bank's own helpdesk that Orkestra is listening to">{SOURCE_NAME[k.listen.source] ?? "Helpdesk"} · {k.listen.externalId}</span>}
                  <span className="label case-ago" style={{ marginLeft: "auto" }}>{ago(k.lastActivity)}</span>
                </span>
                <span className="case-business">{k.business ?? "Customer not identified"}{k.customer ? ` · ${k.customer}` : ""}</span>
                <span className="label">{k.category}{k.listen?.team ? ` · ${k.listen.team}` : ""}{k.verified || k.listen ? "" : " · identity not verified"}{k.takenOverBy ? ` · ${k.takenOverBy} is handling it` : ""}</span>
                {k.subject && <span className="case-snippet"><b>{k.subject}</b></span>}
                {k.firstMessage && <span className="case-snippet">“{k.firstMessage}”</span>}
              </button>
            ))}
          </div>
        </section>

        {playing && (
          <section className="panel play-col" aria-label="Play a customer">
            <header className="play-head">
              <b>Playing a customer</b>
              <a className="play-icon" href="/customer" target="_blank" rel="noopener" title="Open in its own tab" aria-label="Open in its own tab">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" /></svg>
              </a>
              <button type="button" className="play-icon" onClick={() => setPlay(false)} title="Close" aria-label="Close">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg>
              </button>
            </header>
            <iframe className="play-frame" src="/customer?panel=1" title="The customer's side" />
          </section>
        )}

        <section className="panel" aria-label="Conversation">
          {waitingForPlay ? (
            <div className="empty follow-wait">
              <b>Send a message as the customer</b>
              <span>The conversation appears here as it arrives: its status, the team&apos;s buttons and what Alexis is doing.</span>
            </div>
          ) : !c ? (
            <div className="empty">Choose a conversation to watch it live.</div>
          ) : (
            <>
              <div className="panel-head inbox-head">
                <div>
                  <div className="panel-title">{c.business ?? "Customer not identified"}{c.customer ? ` · ${c.customer}` : ""}</div>
                  <div className="label">{c.language !== "en" ? `${LANGUAGE_NAME[c.language] ?? c.language} · ` : ""}{CHANNEL_NAME[c.channel]}{c.subject ? ` · “${c.subject}”` : ""} · {c.category} · started {when(c.started)} · identity {c.verified ? "verified" : "not verified"}</div>
                </div>
                <span className="inbox-chips">
                  {followed && <span className="chip chip-follow">Following your chat</span>}
                  {playing && !followed && following && followedArrived && <button type="button" className="btn btn-link follow-back" onClick={() => setFollowLive(true)}>Back to your chat</button>}
                  <StatusChip status={c.status} />
                  {c.urgency && <UrgencyChip urgency={c.urgency} />}
                  {detail?.handoffs.map((h) => (
                    <a key={h.reference} className="ref case-link" href={`/cases?case=${h.reference}`} title={h.trigger.replace(/_/g, " ")}>{h.reference} ↗</a>
                  ))}
                </span>
              </div>

              {c.listen && detail?.listen ? <ListenPanel l={detail.listen} /> : (
              <div className="takeover-bar">
                <span className="takeover-state">
                  {takenBy ? <><b>{takenBy}</b> is handling this conversation. Alexis is paused.</>
                    : waiting ? <><b>Waiting for the team.</b> {waiting === "switched_off" ? "Alexis is switched off, so the customer's messages come to you." : waiting === "email_drafts" ? "Support email is set to drafts first: take over, use Draft with Alexis, edit, and send. It goes out by email from your support address." : "The AI service was down, so this came to you. Alexis answers again on the customer's next message."} Take over to reply.</>
                    : <>Alexis is handling this conversation.</>}
                </span>
                {!takenBy && canAct && <button className="btn btn-primary" disabled={!canAct || acting || !detail} onClick={() => act("take_over")} title={staff ? "" : "Sign in first"}>Take over</button>}
                {mine && <button className="btn" disabled={acting} onClick={() => act("hand_back")}>Hand back to Alexis</button>}
                {toolbarExtras}
              </div>
              )}
              {c.listen && detail?.listen && <div className="takeover-bar"><span className="takeover-state" />{toolbarExtras}</div>}
              {erase && <div className="takeover-bar erase-bar" role="alert">
                {"error" in erase ? <span>{erase.error}</span> : erase.openCases > 0
                  ? <span><b>Can&apos;t delete yet:</b> {erase.openCases} of their case{erase.openCases === 1 ? " is" : "s are"} still open. Resolve {erase.openCases === 1 ? "it" : "them"} in Cases first.</span>
                  : <>
                    <span><b>Delete this customer&apos;s data?</b> {erase.verifiedCustomer ? `All ${erase.conversations} of their conversation${erase.conversations === 1 ? "" : "s"}` : "This conversation (they were never verified, so only this one)"}, with cases, proofs and drafts, will be deleted for good. The activity log keeps that each step happened, without the details. The bank&apos;s own records aren&apos;t changed.</span>
                    <button className="btn int-danger" disabled={erasing} onClick={() => eraseCall("erase")}>Delete for good</button>
                  </>}
                <button className="btn" onClick={() => setErase(null)}>Cancel</button>
              </div>}
              {showReview && <div className="takeover-bar review-bar">
                <span className="label">Review</span>
                {detail?.review && <span className={`tag tag-${detail.review.rating === "good" ? "live" : "pending"}`}>{detail.review.rating === "good" ? "Good" : "Needs work"} · {detail.review.by}{detail.review.note ? `: ${detail.review.note}` : ""}</span>}
                <label className="sr-only" htmlFor="review-note">Review note</label>
                <input id="review-note" className="filter-input review-note" placeholder="Note (optional)" value={reviewNote} onChange={(e) => setReviewNote(e.target.value)} maxLength={1000} />
                <button className="btn" disabled={!canAct || acting || !detail} onClick={() => act("review", undefined, "good")} title={staff ? "" : "Sign in first"}>Good</button>
                <button className="btn" disabled={!canAct || acting || !detail} onClick={() => act("review", undefined, "needs_work")} title={staff ? "" : "Sign in first"}>Needs work</button>
              </div>}
              {actError && <div className="case-error takeover-error" role="alert">{actError}</div>}

              {!detail ? (
                <div className="empty">Loading…</div>
              ) : (
                <div className={`watch-grid${followed ? " following" : showActivity ? "" : " no-activity"}`}>
                  <div className="watch-chat">
                    {!followed && <div className="history" ref={chatRef} aria-live="polite">
                      {translation && <div className="chat-notice">English translation for the team. The customer sees the original.</div>}
                      {(translation ?? detail.transcript).map((m, i) => (
                        <div key={i} className={`msg ${m.who === "Customer" ? "msg-in" : "msg-out"}${m.staff ? " msg-staff" : ""}`}>
                          <div className="msg-meta">{m.who === "Customer" ? (c.customer ?? "Customer") : m.staff ? `${m.staff} · support team` : "Alexis · AI"}</div>
                          {plainText(m.text)}
                        </div>
                      ))}
                      {alexisWorking && (
                        <div className="msg msg-out"><div className="msg-meta">Alexis · AI</div><span className="dots" aria-label="Alexis is replying"><span /><span /><span /></span></div>
                      )}
                    </div>}
                    {mine && selected && (
                      <details className="actions-drawer">
                        <summary>Account actions</summary>
                        <StaffActions conversationId={selected} staffId={staffId} onChange={() => { loadDetail(selected); load(); }} />
                      </details>
                    )}
                    {mine ? (
                      <form className="composer" onSubmit={(e) => { e.preventDefault(); if (reply.trim()) act("reply", reply); }}>
                        <label className="sr-only" htmlFor="staff-reply">Reply to the customer</label>
                        <textarea id="staff-reply" rows={reply.length > 90 || reply.includes("\n") ? 5 : 1} value={reply} placeholder={`Reply as ${staff!.name}`} onChange={(e) => setReply(e.target.value)}
                          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); if (reply.trim()) act("reply", reply); } }} />
                        <DraftButton conversationId={selected} staffId={staffId} onDraft={setReply} disabled={acting} />
                        <button className="btn btn-primary" type="submit" disabled={acting || !reply.trim()}>Send</button>
                      </form>
                    ) : (
                      <div className="watch-note label">
                        {c.listen ? `Reply in ${SOURCE_NAME[c.listen.source] ?? "the helpdesk"}: the draft above is ready to copy.` : takenBy ? `Only ${takenBy} can reply while they're handling it.` : canAct ? "Take over to reply to the customer yourself." : "Your role can watch conversations but not reply."}
                      </div>
                    )}
                  </div>
                  {(showActivity || followed) && <div className="watch-activity">
                    <div className="watch-title">What Alexis is doing</div>
                    <div className="activity-list">
                      {detail.activity.length === 0 && <div className="empty">Nothing looked up or done yet.</div>}
                      {detail.activity.map((r) => (
                        <div key={r.id} className={`row k-${r.kind}`}>
                          <div className="row-line">
                            <span className="row-time">{new Date(r.created_at).toLocaleTimeString("en-GB")}</span>
                            <span className="row-text">{r.summary}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>}
                </div>
              )}
            </>
          )}
        </section>
      </div>
    </div>
  );
}

function MiniStat({ value, label, tone, note }: { value: number | string; label: string; tone?: "stop"; note?: string }) {
  return <span className={`mini-stat${tone ? ` mini-${tone}` : ""}`}><b>{value}</b> {label}{note && <span className="mini-note"> · {note}</span>}</span>;
}


function Filter({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: [string, string][] }) {
  return (
    <label className="filter">
      <span className="sr-only">{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)} aria-label={label}>
        {options.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
      </select>
    </label>
  );
}

/** Listen mode: what Orkestra made of a ticket in the bank's own helpdesk. The team works it there. */
function ListenPanel({ l }: { l: ListenDetail }) {
  const a = l.analysis;
  const [copied, setCopied] = useState(false);
  return (
    <div className="listen-panel">
      <div className="label">Listening to {SOURCE_NAME[l.source] ?? "the helpdesk"} ticket <span className="ref">{l.externalId}</span>. The team works it in the helpdesk; Orkestra never replies or acts on a listened ticket.</div>
      {!a ? <div className="label">Waiting for the customer&apos;s message to analyse.</div> : (
        <>
          <dl className="summary listen-summary">
            <div><dt>Summary</dt><dd>{a.summary}</dd></div>
            <div><dt>Wants</dt><dd>{a.wants}</dd></div>
            <div><dt>Routed to</dt><dd><b>{a.team}</b> · {a.category} · {a.urgency}{a.fraud_signal ? " · fraud signal" : ""} · {a.sentiment}</dd></div>
            <div><dt>Customer</dt><dd>{l.match ? `${l.match.name}, ${l.match.holder} (matched by ${l.match.how.replace("_", " ")}; not verified)` : "Not matched to a customer"}</dd></div>
            {a.findings.length > 0 && <div><dt>In the records</dt><dd><ul className="claim-list">{a.findings.map((f) => <li key={f}>{f}</li>)}</ul></dd></div>}
          </dl>
          {a.draft && (
            <div className="listen-draft">
              <div className="dev-row"><b>Draft reply for the agent</b><button className="copy" onClick={() => navigator.clipboard?.writeText(a.draft!).then(() => setCopied(true)).catch(() => {})}>{copied ? "Copied" : "Copy"}</button></div>
              <p>{a.draft}</p>
            </div>
          )}
          {a.by === "rules" && <div className="label">Categorised by keywords (the AI service wasn&apos;t available).</div>}
        </>
      )}
    </div>
  );
}

/** Testing: play the bank's helpdesk sending Orkestra a ticket. */
function SampleTicket({ onSent }: { onSent: () => void }) {
  const [samples, setSamples] = useState<{ index: number; label: string }[]>([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => { fetch("/api/listen/sample", { cache: "no-store" }).then((r) => r.json()).then((j) => setSamples(j.samples ?? [])).catch(() => {}); }, []);
  if (!samples.length) return null;
  return (
    <label className="picker">
      <span className="label">{busy ? "Analysing…" : "Listen mode test"}</span>
      <select value="" disabled={busy} aria-label="Send a sample helpdesk ticket" onChange={async (e) => {
        const index = Number(e.target.value);
        if (Number.isNaN(index) || e.target.value === "") return;
        setBusy(true);
        await fetch("/api/listen/sample", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ index }) }).catch(() => {});
        setBusy(false);
        onSent();
      }}>
        <option value="">Send a sample helpdesk ticket…</option>
        {samples.map((x) => <option key={x.index} value={x.index}>{x.label}</option>)}
      </select>
    </label>
  );
}
