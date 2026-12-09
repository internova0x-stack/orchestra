"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";

// The bank's support console. The customer side is a separate app at /customer, without this frame.
// 16px outline icons, 1.5px stroke, round joins (design system: Icons).
const ICONS: Record<string, React.ReactNode> = {
  inbox: <><path d="M22 12h-6l-2 3h-4l-2-3H2" /><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z" /></>,
  receipt: <><path d="M6 2h12v20l-3-2-3 2-3-2-3 2V2z" /><path d="M9 7h6" /><path d="M9 11h6" /><path d="M9 15h4" /></>,
  bulb: <><path d="M9 18h6" /><path d="M10 22h4" /><path d="M12 2a7 7 0 0 0-4 12.7c.6.5 1 1.3 1 2.1V18h6v-1.2c0-.8.4-1.6 1-2.1A7 7 0 0 0 12 2z" /></>,
  chart: <><path d="M3 3v18h18" /><path d="M18 17V9" /><path d="M13 17V5" /><path d="M8 17v-3" /></>,
  people: <><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M22 21v-2a4 4 0 0 0-3-3.87" /><path d="M16 3.13a4 4 0 0 1 0 7.75" /></>,
  route: <><circle cx="6" cy="19" r="2" /><circle cx="18" cy="5" r="2" /><path d="M8 19h7.5a3.5 3.5 0 0 0 0-7h-7a3.5 3.5 0 0 1 0-7H16" /></>,
  sliders: <><path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6" /></>,
  gear: <><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3h0a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8v0a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" /></>,
  code: <><path d="m16 18 6-6-6-6" /><path d="m8 6-6 6 6 6" /></>,
  team: <><circle cx="12" cy="8" r="4" /><path d="M4 21a8 8 0 0 1 16 0" /></>,
  shield: <><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" /><path d="m9 12 2 2 4-4" /></>,
  plug: <><path d="M9 2v6M15 2v6" /><path d="M6 8h12v4a6 6 0 0 1-12 0V8z" /><path d="M12 18v4" /></>,
  chat: <><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" /></>,
  webhook: <><circle cx="6" cy="17" r="3" /><circle cx="18" cy="17" r="3" /><circle cx="12" cy="6" r="3" /><path d="M9 17h6M10.5 8.6 7.5 14.4M13.5 8.6l3 5.8" /></>,
  signout: <><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" /><path d="m16 17 5-5-5-5" /><path d="M21 12H9" /></>,
  book: <><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20V3H6.5A2.5 2.5 0 0 0 4 5.5v14z" /><path d="M4 19.5A2.5 2.5 0 0 0 6.5 22H20v-5" /></>,
  external: <><path d="M15 3h6v6" /><path d="M10 14 21 3" /><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" /></>,
};
const Icon = ({ name }: { name: string }) => <svg viewBox="0 0 24 24" aria-hidden="true">{ICONS[name]}</svg>;

// Each screen and the permission that shows it (lib/auth.ts). The server checks every request as well.
const TABS = [
  { href: "/dashboard", label: "Dashboard", icon: "chart", perm: "dashboard_view" },
  { href: "/insights", label: "Insights", icon: "bulb", perm: "insights_view" },
  { href: "/messages", label: "Messages", icon: "inbox", perm: "inbox_view" },
  { href: "/cases", label: "Cases", icon: "people", perm: "staff_queue_view" },
  { href: "/rules", label: "Rules", icon: "sliders", perm: "rules_view" },
  { href: "/routing", label: "Routing", icon: "route", perm: "rules_view" },
  { href: "/billing", label: "Plan and usage", icon: "receipt", perm: "billing_view" },
];
// Developers (Tomi, Dec 5: API, Connectors, Channels and Webhooks in the sidebar rather than tabs on one page; Resources, the explainers).
const DEV = [
  { href: "/developers", label: "API", icon: "code" },
  { href: "/developers/connectors", label: "Connectors", icon: "plug" },
  { href: "/developers/channels", label: "Channels", icon: "chat" },
  { href: "/developers/webhooks", label: "Webhooks", icon: "webhook" },
  { href: "/developers/resources", label: "Resources", icon: "book" },
];
const PAGE_PERM: Record<string, string> = { ...Object.fromEntries(TABS.map((t) => [t.href, t.perm])), "/": "", "/developers": "api_view", "/developers/connectors": "api_view", "/developers/channels": "api_view", "/developers/webhooks": "api_view", "/developers/resources": "api_view", "/try-your-chat": "api_view", "/account": "", "/settings": "", "/settings/organisation": "", "/settings/team": "team_view", "/settings/notifications": "rules_view" };
interface Me { id: string; name: string; email: string | null; role: string; roleName: string; must_change: boolean }

import { announceReset } from "./events";
import { LogoMark } from "./Logo";

/** Two letters for a name: "Demo bank" → "DB". */
const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("") || "?";

/** The console's frame on every screen: prototype banner, top bar with tabs, theme switch and Reset demo. */
export default function Frame({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const [theme, setTheme] = useState<"dark" | "light">("dark");
  const [toast, setToast] = useState<string | null>(null);
  const [resetting, setResetting] = useState(false);
  const [service, setService] = useState<{ alexisOn: boolean; outage: string | null; paused?: boolean; copy?: boolean }>({ alexisOn: true, outage: null });
  const [me, setMe] = useState<Me | null>(null);
  const [org, setOrg] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  // The sidebar folds to its icons; the choice is kept on this device.
  const [collapsed, setCollapsed] = useState(false);
  useEffect(() => { try { setCollapsed(localStorage.getItem("orchestra-sidebar") === "collapsed"); } catch {} }, []);
  const toggleSidebar = () => setCollapsed((c) => { try { localStorage.setItem("orchestra-sidebar", c ? "open" : "collapsed"); } catch {} return !c; });
  const [perms, setPerms] = useState<string[]>([]);
  const [demo, setDemo] = useState<string | null>(null);
  const [sampleData, setSampleData] = useState(false);
  // Sandbox or Live (Dec 9, Tomi: "Sandbox as a mode", lib/sandbox.ts): which side of the console this person sees.
  const [view, setView] = useState<"sandbox" | "live" | null>(null);
  const [checksPending, setChecksPending] = useState<string | null>(null);
  const [registration, setRegistration] = useState<{ given: number; total: number; sent: boolean; more: boolean } | null>(null);
  const outside = path.startsWith("/customer") || path.startsWith("/back-office") || path.startsWith("/invite/") || path.startsWith("/reset/") || path.startsWith("/get-started") || path.startsWith("/e/") || path.startsWith("/w/") || path === "/try-widget" || path === "/login" || path === "/signin";

  // Who is signed in, and what their role allows. Not signed in: to the sign-in page.
  useEffect(() => {
    if (outside) return;
    fetch("/api/staff/users", { cache: "no-store" }).then(async (r) => {
      if (r.status === 401) { window.location.assign(`/signin?next=${encodeURIComponent(path)}`); return; }
      const j = await r.json();
      setMe(j.me ?? null);
      setOrg(typeof j.organisation?.name === "string" ? j.organisation.name : null);
      setPerms(j.permissions ?? []);
      setDemo(typeof j.sampleNote === "string" ? j.sampleNote : null);
      setSampleData(j.sampleData === true);
      setView(j.view === "sandbox" || j.view === "live" ? j.view : null);
      setChecksPending(j.checks === "pending" || j.checks === "rejected" ? j.checks : null);
      setRegistration(j.registration ?? null);
      if (j.me?.must_change && path !== "/settings") window.location.assign("/settings?first=1");
      else if (j.me?.must_two_factor && path !== "/settings") window.location.assign("/settings?twofactor=1");
      // The console's address starts each person on their first screen: the Dashboard (Tomi, Nov 23), or the first
      // one their role has. An old conversation link (/?c=…) goes to Messages.
      const p: string[] = j.permissions ?? [];
      if (path === "/") {
        const c = new URLSearchParams(window.location.search).get("c");
        window.location.replace(c && p.includes("inbox_view") ? `/messages?c=${encodeURIComponent(c)}` : TABS.find((t) => p.includes(t.perm))?.href ?? (p.includes("api_view") ? "/developers" : "/settings"));
      }
    }).catch(() => {});
  }, [path, outside]);

  // Play a customer (Dec 9, Sandbox step 2): the customer app in a panel beside the console, so the team chats as a sample
  // customer and watches Messages, the activity and the case fill in on the same screen. It stays open from page to page.
  const [playing, setPlaying] = useState(false);
  useEffect(() => { try { setPlaying(sessionStorage.getItem("orchestra-play") === "open"); } catch {} }, []);
  const togglePlay = (open: boolean) => { setPlaying(open); try { sessionStorage.setItem("orchestra-play", open ? "open" : "closed"); } catch {} };

  // The switch keeps the choice on this device for a year; the screens reload to show the other side.
  function chooseView(v: "sandbox" | "live") {
    if (v === view) return;
    document.cookie = `console_view=${v}; path=/; max-age=31536000; samesite=lax`;
    window.location.reload();
  }

  // The account menu (top right, Tomi Dec 5): closes on a click outside it or Escape, and on moving to another page.
  useEffect(() => { setMenuOpen(false); }, [path]);
  useEffect(() => {
    if (!menuOpen) return;
    const click = (e: MouseEvent) => { if (!menuRef.current?.contains(e.target as Node)) setMenuOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setMenuOpen(false); };
    window.addEventListener("mousedown", click);
    window.addEventListener("keydown", key);
    return () => { window.removeEventListener("mousedown", click); window.removeEventListener("keydown", key); };
  }, [menuOpen]);

  async function signOut() {
    await fetch("/api/auth/signout", { method: "POST" }).catch(() => {});
    window.location.assign("/signin");
  }

  // The service status for the whole team: Alexis switched off, or outage mode on (Rules, Operations).
  useEffect(() => {
    if (outside) return;
    const load = () => fetch("/api/status", { cache: "no-store" }).then((r) => r.json()).then(setService).catch(() => {});
    load();
    const t = setInterval(() => document.visibilityState === "visible" && load(), 10_000);
    return () => clearInterval(t);
  }, [path]);

  useEffect(() => {
    setTheme(document.documentElement.dataset.theme === "light" ? "light" : "dark");
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 2600);
    return () => clearTimeout(t);
  }, [toast]);

  function switchTheme() {
    const next = theme === "dark" ? "light" : "dark";
    setTheme(next);
    if (next === "light") document.documentElement.dataset.theme = "light";
    else delete document.documentElement.dataset.theme;
    try {
      localStorage.setItem("orchestra-theme", next);
    } catch {}
  }

  async function reset() {
    setResetting(true);
    try {
      const res = await fetch("/api/reset", { method: "POST" });
      if (!res.ok) throw new Error(String(res.status));
      announceReset();
      setToast("Demo reset. The sample data is back to its starting state.");
    } catch {
      setToast("The reset didn't work. Check that the database is connected, then try again.");
    } finally {
      setResetting(false);
    }
  }

  // The customer app has its own look: no console tabs or buttons.
  if (outside) return <>{children}</>;
  const allowed = (href: string) => { const p = PAGE_PERM[href]; return p === undefined || p === "" || perms.includes(p); };
  const home = TABS.find((t) => perms.includes(t.perm))?.href ?? "/settings";

  // Sample customers to play: in Sandbox, or on a client whose records are all sample (the Demo bank and the other demo
  // clients). Elsewhere the customer app stays a sidebar link.
  const canPlay = !service.copy && (view === "sandbox" || (Boolean(demo) && !sampleData));
  const current = TABS.find((x) => x.href === path)?.label ?? (DEV.find((d) => d.href === path)?.label ?? (path === "/try-your-chat" ? "Channels · Test your own chat" : path.startsWith("/settings") ? "Settings" : "Support console"));

  return (
    <div className={`app${collapsed ? " sidebar-collapsed" : ""}`}>
      {demo && !sampleData && <div className="banner" role="note">{demo}</div>}
      {checksPending === "rejected" && <div className="banner" role="note"><span>Orkestra couldn&apos;t approve your company, so Alexis, your website chat, support email and API keys stay switched off. The reason is in <a href="/settings/organisation#checks">Settings → Organisation</a>.</span></div>}
      {checksPending === "pending" && !registration?.sent && (
        // What is left before the console can answer real customers: a short headline, one plain sentence and one action
        // (Dec 9, Tomi: "Apple level design"). Sample data has no note of its own: the Sandbox toggle in the top bar says it
        // (Tomi: "we can't have two sandbox buttons"); removing it is in Settings → Organisation.
        <div className="notes" role="note">
          {checksPending === "pending" && !registration?.sent && (
            <div className="note-row">
              <span className="note-dot note-dot-wait" aria-hidden="true" />
              <p className="note-text"><b>{registration?.more ? "Orkestra asked for more" : "Finish registering"}</b>{registration ? <span className="note-count">{registration.given} of {registration.total} given</span> : null}<span className="note-long">Until Orkestra approves your company, Alexis doesn&apos;t answer real customers.</span></p>
              {path !== "/settings/organisation" && <a className="note-btn note-btn-primary" href="/settings/organisation#checks">Continue registration</a>}
            </div>
          )}
        </div>
      )}
      <div className="shell">
        {/* Sidebar (design system: ds-sidebar) */}
        <aside className="sidebar" aria-label="Console">
          <div className="workspace">
            <LogoMark className="workspace-mark" />
            <span className="workspace-name">Orkestra</span>
            <button className="sidebar-toggle" onClick={toggleSidebar} aria-label={collapsed ? "Expand the sidebar" : "Collapse the sidebar"} aria-expanded={!collapsed} title={collapsed ? "Expand" : "Collapse"}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M9 4v16" />{collapsed ? <path d="m13 10 2 2-2 2" /> : <path d="m15 10-2 2 2 2" />}</svg>
            </button>
          </div>
          <nav aria-label="Screens">
            <ul className="nav">
              {TABS.filter((x) => perms.includes(x.perm)).map((x) => (
                <li key={x.href}>
                  <Link href={x.href} className="tab" title={collapsed ? x.label : undefined} aria-current={path === x.href ? "page" : undefined}><Icon name={x.icon} /><span className="tab-label">{x.label}</span></Link>
                </li>
              ))}
            </ul>
            {perms.includes("api_view") && <>
              <p className="nav-label">Developers</p>
              <ul className="nav">
                {DEV.map((d) => (
                  <li key={d.href}><Link href={d.href} className="tab" title={collapsed ? d.label : undefined} aria-current={path === d.href ? "page" : undefined}><Icon name={d.icon} /><span className="tab-label">{d.label}</span></Link></li>
                ))}
              </ul>
            </>}
            {!service.copy && !canPlay && <>
              <p className="nav-label">Testing</p>
              <ul className="nav">
                <li><a className="tab" href="/customer" target="_blank" rel="noopener" title={collapsed ? "Customer app" : undefined}><Icon name="external" /><span className="tab-label">Customer app</span></a></li>
              </ul>
            </>}
          </nav>
        </aside>
        <div className="main">
          <header className="topbar">
            <h1 className="page-title">{current}</h1>
            <div className="topbar-right">
              {view && (
                // One toggle (Tomi, Dec 9: "sandbox should be a toggle button"): on shows the sample customers, off the real ones.
                <button type="button" role="switch" aria-checked={view === "sandbox"} className={`sandbox-toggle${view === "sandbox" ? " on" : ""}`}
                  onClick={() => chooseView(view === "sandbox" ? "live" : "sandbox")} title={view === "sandbox" ? "Showing sample customers. Switch off to see your real ones." : "Showing your real customers. Switch on to see the sample ones."}>
                  <span className="sandbox-toggle-label">Sandbox</span>
                  <span className="sandbox-toggle-track" aria-hidden="true"><span className="sandbox-toggle-knob" /></span>
                </button>
              )}
              {canPlay && (
                <button type="button" className={`btn play-btn${playing ? " on" : ""}`} aria-pressed={playing} onClick={() => togglePlay(!playing)}>
                  <Icon name="chat" /><span>Play a customer</span>
                </button>
              )}
              {perms.includes("demo_reset") && (
                <button className="btn" onClick={reset} disabled={resetting}>
                  {resetting ? "Resetting…" : "Reset demo"}
                </button>
              )}
              <button className="btn theme-toggle" onClick={switchTheme} aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} theme`} title={`Switch to ${theme === "dark" ? "light" : "dark"} theme`}>
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  {theme === "dark"
                    ? <><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41" /></>
                    : <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />}
                </svg>
              </button>
              {me && (
                <div className="acct" ref={menuRef}>
                  <button type="button" className="acct-btn" aria-haspopup="menu" aria-expanded={menuOpen} onClick={() => setMenuOpen((o) => !o)}>
                    <span className="acct-tile" aria-hidden="true">{initials(org ?? me.name)}</span>
                    <span className="acct-org">{org ?? "Your organisation"}</span>
                    <svg className="acct-chev" viewBox="0 0 24 24" aria-hidden="true"><path d={menuOpen ? "m18 15-6-6-6 6" : "m6 9 6 6 6-6"} /></svg>
                  </button>
                  {menuOpen && (
                    <div className="acct-menu" role="menu">
                      <div className="acct-head">
                        <span className="acct-tile acct-tile-lg" aria-hidden="true">{initials(org ?? me.name)}</span>
                        <b>{org ?? "Your organisation"}</b>
                      </div>
                      <Link role="menuitem" href="/settings" className="acct-item" onClick={() => setMenuOpen(false)}><Icon name="gear" />Settings</Link>
                      <hr className="acct-rule" />
                      <button role="menuitem" type="button" className="acct-item" onClick={signOut}><Icon name="signout" />Sign out</button>
                    </div>
                  )}
                </div>
              )}
            </div>
          </header>
          {checksPending === "pending" && registration?.sent && (
            // Registration sent and waiting for Orkestra's approval (Tomi, Dec 5): a notice right under the header.
            <div className="under-review" role="status">
              <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>
              <span><b>Your submission is under review.</b> Orkestra is checking your company&apos;s details and documents and will email you when it&apos;s approved. Until then, Alexis doesn&apos;t answer your customers.</span>
              {path !== "/settings/organisation" && <a className="btn" href="/settings/organisation#checks">View more</a>}
            </div>
          )}
          {(!service.alexisOn || service.outage) && (
            <div className="service-bar" role="status">
              {service.paused ? <span><b>Orkestra has paused this institution.</b> Alexis isn&apos;t answering: every customer message waits for the team in Messages. Contact the Orkestra team to resume.</span>
                : !service.alexisOn && <span><b>Alexis is switched off.</b> Every customer message waits for the team in Messages.</span>}
              {service.outage && <span><b>Outage mode is on.</b> Customers see: “{service.outage}”</span>}
              {!service.paused && <Link href="/rules?category=Operations">Change in Rules › Operations</Link>}
            </div>
          )}
          <main className="page">
            {!me ? <div className="empty">Checking your sign-in…</div>
              : allowed(path) ? children
              : <div className="empty">Your role ({me.roleName}) doesn&apos;t include this screen. <Link href={home}>Go to your start page</Link>.</div>}
          </main>
        </div>
        {canPlay && playing && (
          <aside className="play-panel" aria-label="Play a customer">
            <header className="play-head">
              <b>Playing a customer</b>
              <a className="play-icon" href="/customer" target="_blank" rel="noopener" title="Open in its own tab" aria-label="Open in its own tab"><Icon name="external" /></a>
              <button type="button" className="play-icon" onClick={() => togglePlay(false)} title="Close" aria-label="Close">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg>
              </button>
            </header>
            <iframe className="play-frame" src="/customer?panel=1" title="The customer's side" />
          </aside>
        )}
      </div>
      {toast && <div className="toast" role="status">{toast}</div>}
    </div>
  );
}
