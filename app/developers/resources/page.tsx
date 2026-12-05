"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

// Developers → Resources (Tomi, Dec 5: "a resource page, where there are explainers for all the different components needed
// to integrate"; in the console, next to API). One explainer per piece: what it is, who sets it up, the steps, and a link to
// its setting. The connector is the company's own use case's (Bank, Telco, Insurance, Commerce or Gaming Connector), read
// from /api/admin/bank, so a company sees only the pieces it uses.

interface Connector { name: string; party: string; openapi: string; example: string }

/** Who builds the connector, in words, for each kind of company. */
// Tomi, Dec 5: a bank for the Bank Connector and the insurer, a mast for the telco, a cart for the shop.
const CONNECTOR_ICON: Record<string, string> = { bank: "bank", insurer: "bank", telco: "telco", shop: "shop" };

const PARTY: Record<string, string> = {
  bank: "your bank or payment company",
  telco: "your mobile network or internet service",
  insurer: "your insurance company",
  shop: "your online shop",
  operator: "your gaming or prediction-market platform",
};

// Outline icons in the sidebar's style (24px grid, 1.5px stroke), one per explainer (Dec 5, Tomi: "icons ... to give the page
// some visual context").
const ICONS: Record<string, React.ReactNode> = {
  bank: <><path d="M3 22h18" /><path d="M4 18h16" /><path d="M6 18v-7M10 18v-7M14 18v-7M18 18v-7" /><path d="M12 2 20 7H4z" /></>,
  telco: <><path d="M12 11v11M8.5 22 12 11l3.5 11M9.5 18h5" /><circle cx="12" cy="9" r="1.5" /><path d="M8.5 5.5a5 5 0 0 0 0 7M15.5 5.5a5 5 0 0 1 0 7M5.6 2.6a9 9 0 0 0 0 12.8M18.4 2.6a9 9 0 0 1 0 12.8" /></>,
  shop: <><circle cx="9" cy="20" r="1.5" /><circle cx="18" cy="20" r="1.5" /><path d="M2 3h3l2.7 12.4a1.5 1.5 0 0 0 1.5 1.1h8.6a1.5 1.5 0 0 0 1.5-1.1L21 7H6" /></>,
  connector: <><ellipse cx="12" cy="5" rx="9" ry="3" /><path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5" /><path d="M3 12c0 1.66 4 3 9 3s9-1.34 9-3" /></>,
  helpdesk: <path d="M3 14h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a9 9 0 0 1 18 0v7a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3" />,
  widget: <><circle cx="12" cy="12" r="10" /><path d="M2 12h20" /><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" /></>,
  email: <><rect x="2" y="4" width="20" height="16" rx="2" /><path d="m22 7-10 6L2 7" /></>,
  "channel-api": <><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" /><path d="m10 7.5-2.5 2.5 2.5 2.5M14 7.5l2.5 2.5-2.5 2.5" /></>,
  keys: <><circle cx="7.5" cy="15.5" r="5.5" /><path d="m21 2-9.6 9.6" /><path d="m15.5 7.5 3 3L22 7l-3-3" /></>,
  events: <path d="M13 2 3 14h9l-1 8 10-12h-9l1-8z" />,
  webhooks: <><circle cx="6" cy="17" r="3" /><circle cx="18" cy="17" r="3" /><circle cx="12" cy="6" r="3" /><path d="M9 17h6M10.5 8.6 7.5 14.4M13.5 8.6l3 5.8" /></>,
};

interface Explainer {
  id: string;
  group: "systems" | "customers" | "step";
  title: string;
  summary: string;
  what: React.ReactNode;
  who: string;
  steps: React.ReactNode[];
  link: { href: string; label: string };
  extra?: { href: string; label: string; download?: boolean };
}

const GROUPS: { id: Explainer["group"]; title: string; intro: string }[] = [
  { id: "systems", title: "Connect your systems", intro: "What Alexis reads and acts on, and where your team already works." },
  { id: "customers", title: "Reach your customers", intro: "The ways customers talk to Alexis. Use one or several." },
  { id: "step", title: "Keep your systems in step", intro: "Keys, status updates and notifications between your systems and Orkestra." },
];

function explainers(c: Connector): Explainer[] {
  const party = PARTY[c.party] ?? "your company";
  const list: Explainer[] = [
    {
      id: "connector", group: "systems", title: c.name,
      summary: `How Alexis looks up a customer's records at ${party} and takes the actions you allow.`,
      what: <>
        <p>A small service your technical team builds on your own servers, following Orkestra&apos;s published contract: a
          specification, written by Orkestra, of the questions Alexis may ask and the answers she expects. Your team only links it
          to your own systems, because only they can reach them. Alexis asks it for the records she needs for each
          request (only what the request needs{c.party === "bank" ? ", with account and card numbers cut to their last 4 digits" : ""}) and asks it to act when
          a rule allows. Every check stays in Orkestra: identity first, whether the record belongs to the customer, review holds,
          caps, confirmation by the customer, and the audit log.</p>
        <p>Until it is connected, a sample company plays with invented records, and a live company&apos;s Alexis can&apos;t look anything up.</p>
      </>,
      who: "Orkestra writes the contract. Your technical team builds the service that follows it. An operations admin or IT admin connects it in the console.",
      steps: [
        <>Download the {c.name} contract (the OpenAPI file below) and give it to your technical team.</>,
        <>They build a service on your servers that follows it, reading the answers from your own systems, and give you its base address (for example <span className="ref">{c.example}</span>) and an API key for it.</>,
        <>In <b>Developers → Connectors</b>, open {c.name}, paste both and press <b>Check and connect</b>. Orkestra checks them with one harmless lookup before saving; the key is stored encrypted and never shown again.</>,
        <>Connecting removes the sample data, if your company still has it.</>,
      ],
      link: { href: "/developers/connectors", label: `Open ${c.name}` },
      extra: { href: c.openapi, label: "Download the contract", download: true },
    },
    {
      id: "helpdesk", group: "systems", title: "Helpdesks",
      summary: "Connect Zoho Desk, HubSpot or Zendesk so the tickets your team already handles reach Orkestra.",
      what: <>
        <p>If your team works in a helpdesk, Orkestra reads its new tickets: each one appears in Messages with its category and
          urgency, and the case notes and resolutions are written back to the ticket. Alexis doesn&apos;t reply in the helpdesk:
          your team keeps answering there.</p>
      </>,
      who: "An operations admin or IT admin, with an admin sign-in for the helpdesk.",
      steps: [
        <>In <b>Developers → Connectors</b>, press <b>Connect</b> beside your helpdesk.</>,
        <>Sign in to the helpdesk and allow Orkestra. For Zendesk, type your Zendesk address first.</>,
        <>Orkestra adds its webhook in the helpdesk for you. If your helpdesk plan doesn&apos;t allow that, the page shows the address to add by hand.</>,
        <><b>Disconnect</b> removes the webhook and Orkestra&apos;s sign-in.</>,
      ],
      link: { href: "/developers/connectors", label: "Open Connectors" },
    },
    {
      id: "widget", group: "customers", title: "Website chat",
      summary: "A chat button on your website or your app's web pages. Alexis answers; your team takes over in Messages.",
      what: <>
        <p>One line of code adds the button. It only appears on the websites you list. Customers who are signed in to your website
          can arrive already verified, with a short-lived token your server signs, so Alexis doesn&apos;t ask them to prove who they are again.</p>
      </>,
      who: "An operations admin or IT admin sets it up; your web developer pastes the code.",
      steps: [
        <>In <b>Developers → Channels</b>, open <b>Website chat</b>: choose its title and colour, and list your websites.</>,
        <>Copy the code shown there and give it to your web developer to paste into your pages.</>,
        <>Optional: create the signing secret, so your server can sign tokens for signed-in customers.</>,
        <>Switch it on (Go live) when you are ready. <Link href="/try-widget">Try it on a sample website</Link> first.</>,
      ],
      link: { href: "/developers/channels", label: "Open Channels" },
    },
    {
      id: "email", group: "customers", title: "Support email",
      summary: "Customers keep emailing your usual address. Alexis reads each email and replies from that address.",
      what: <>
        <p>Your support mailbox forwards a copy of each email to Orkestra. Start with drafts (Alexis writes, your team checks and
          sends) and move to replies when you are confident. Automatic replies and mail loops are ignored. Forms Alexis needs,
          such as the identity check, go as a one-use link.</p>
      </>,
      who: "An operations admin or IT admin, with whoever manages your mail service (Google Workspace, Microsoft 365 or other).",
      steps: [
        <><b>Receive</b>: in <b>Developers → Channels</b>, open <b>Support email</b> and type your support address. Add a forwarding rule in your mail service to the address shown.</>,
        <><b>Reply</b>: add the two DNS records shown (they let Orkestra send from your address without landing in spam).</>,
        <><b>Go live</b>: choose drafts or replies.</>,
      ],
      link: { href: "/developers/channels", label: "Open Channels" },
    },
    {
      id: "channel-api", group: "customers", title: "Your own chat (Channel API)",
      summary: "Keep the chat you already have in your app. Your server passes each message to Alexis and shows her reply.",
      what: <>
        <p>For a company with its own app chat or WhatsApp connection. Your server opens a conversation when a customer starts
          chatting (passing their id if your app has signed them in), sends each message, and shows Alexis&apos;s reply and any
          buttons or forms in your own design. When your team takes over, their replies reach your server by webhook.</p>
      </>,
      who: "Your developers, with an API key from an operations admin or IT admin.",
      steps: [
        <>Create an API key in <b>Developers → API</b> and keep it on your server only.</>,
        <>Open a conversation, then send each customer message; show the reply and anything Alexis asks for (Yes/Cancel, a code, the identity form).</>,
        <>Add a webhook for <span className="ref">message.created</span> so your team&apos;s replies reach the customer.</>,
        <><Link href="/try-your-chat">Test it as a customer</Link>: the test page shows each request and answer.</>,
      ],
      link: { href: "/developers/channels", label: "Open Channels" },
      extra: { href: "/openapi/api-v1.yaml", label: "Download the API reference", download: true },
    },
    {
      id: "keys", group: "step", title: "API keys",
      summary: "What your servers use to call Orkestra: the Channel API and the Events API.",
      what: <>
        <p>A key is shown once when it is created and kept only as a fingerprint. Revoke it and create a new one if it may have
          leaked: it stops working at once. Keep keys on your servers, never in an app or web page.</p>
      </>,
      who: "An operations admin or IT admin creates and revokes keys.",
      steps: [
        <>In <b>Developers → API</b>, press <b>Create an API key</b> and name it after what will use it.</>,
        <>Copy it straight away into your server&apos;s settings.</>,
        <>Your server sends it as <span className="ref">Authorization: Bearer …</span> on each call.</>,
      ],
      link: { href: "/developers", label: "Open API" },
    },
    // The Events API's events (recalls, reversals, disputes, verification) are payments and banking ones: shown only there.
    {
      id: "events", group: "step", title: "Events API",
      summary: "Tell Orkestra when something changes on your side, so Alexis can update the customer.",
      what: <>
        <p>When a recall, reversal, dispute or verification changes status in your systems, your server reports it, and Alexis
          can then tell the customer. The same event sent twice is applied once.</p>
      </>,
      who: "Your developers, with an API key.",
      steps: [
        <>Create an API key in <b>Developers → API</b>.</>,
        <>Your server sends <span className="ref">POST /api/v1/events</span> with its own id for the event, the type (for example <span className="ref">reversal.updated</span>), and the case reference with its new status.</>,
        <>A reference Orkestra doesn&apos;t know is refused, so you can see a mistake straight away.</>,
      ],
      link: { href: "/developers", label: "Open API" },
      extra: { href: "/openapi/api-v1.yaml", label: "Download the API reference", download: true },
    },
    {
      id: "webhooks", group: "step", title: "Webhooks",
      summary: "Orkestra tells your systems when something happens: a case opens or changes, a message is sent.",
      what: <>
        <p>You choose the events an address receives. Each delivery is signed with that endpoint&apos;s secret (header
          <span className="ref"> Webhook-Signature</span>), so your server can check it came from Orkestra. Failed deliveries are
          retried and shown beside the endpoint.</p>
      </>,
      who: "An operations admin or IT admin adds the endpoint; your developers build the address that receives it.",
      steps: [
        <>In <b>Developers → Webhooks</b>, press <b>Add a webhook</b>, paste your address and tick the events.</>,
        <>Copy the signing secret shown once into your server, and check the signature on each delivery.</>,
        <>Watch the deliveries list beside the endpoint for failures.</>,
      ],
      link: { href: "/developers/webhooks", label: "Open Webhooks" },
    },
  ];
  return list.filter((e) => e.id !== "events" || c.party === "bank");
}

export default function ResourcesPage() {
  const [connector, setConnector] = useState<Connector | null>(null);
  const [failed, setFailed] = useState(false);
  // Dec 5, Tomi: the same explainers, but each one folded to its title and summary until it is opened.
  const [open, setOpen] = useState<Set<string>>(new Set());
  useEffect(() => {
    fetch("/api/admin/bank", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).then((j) => {
      if (j?.connector) setConnector(j.connector);
      else if (j) setConnector({ name: "Bank Connector", party: "bank", openapi: "/openapi/bank-connector-v1.yaml", example: "https://bank.example/support-connector/v1" });
      else setFailed(true);
    }).catch(() => setFailed(true));
  }, []);
  // A link to #widget (from "On this page" or elsewhere) opens that explainer.
  useEffect(() => {
    const fromHash = () => { const id = window.location.hash.slice(1); if (id) setOpen((o) => new Set(o).add(id)); };
    fromHash();
    window.addEventListener("hashchange", fromHash);
    return () => window.removeEventListener("hashchange", fromHash);
  }, []);

  if (failed) return <div className="empty">The resources didn&apos;t load. Refresh the page to try again.</div>;
  if (!connector) return <div className="empty">Loading…</div>;
  const all = explainers(connector);
  const allOpen = all.every((e) => open.has(e.id));
  const toggle = (id: string) => setOpen((o) => { const n = new Set(o); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  return (
    <div className="res">
      <div className="res-main">
        <div className="res-top">
          <p className="res-intro">
            Everything that connects Orkestra to your company, in plain words: what each piece is, who sets it up and the steps.
            You need the {connector.name} and at least one way for customers to reach Alexis; the rest is optional.
          </p>
          <button className="btn" onClick={() => setOpen(allOpen ? new Set() : new Set(all.map((e) => e.id)))}>
            {allOpen ? "Collapse all" : "Expand all"}
          </button>
        </div>
        {GROUPS.map((g) => (
          <section key={g.id} aria-labelledby={`g-${g.id}`} className="res-group">
            <h2 id={`g-${g.id}`} className="int-ref-h">{g.title}</h2>
            <p className="label res-group-intro">{g.intro}</p>
            <div className="panel res-list">
              {all.filter((e) => e.group === g.id).map((e) => {
                const isOpen = open.has(e.id);
                return (
                  <article key={e.id} id={e.id} className={`res-item${isOpen ? " open" : ""}`}>
                    <h3 className="res-item-h">
                      <button className="res-toggle" aria-expanded={isOpen} aria-controls={`${e.id}-body`} onClick={() => toggle(e.id)}>
                        <span className="res-icon" aria-hidden="true">
                          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">{ICONS[e.id === "connector" ? CONNECTOR_ICON[connector.party] ?? "connector" : e.id]}</svg>
                        </span>
                        <span className="res-item-text">
                          <span className="res-item-title">{e.title}</span>
                          <span className="label">{e.summary}</span>
                        </span>
                        <svg className="res-chev" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M6 4l4 4-4 4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
                      </button>
                    </h3>
                    {isOpen && (
                      <div id={`${e.id}-body`} className="res-body">
                        <div>
                          <h4 className="res-h">What it is</h4>
                          {e.what}
                          <h4 className="res-h">Who sets it up</h4>
                          <p>{e.who}</p>
                        </div>
                        <div>
                          <h4 className="res-h">Steps</h4>
                          <ol className="dev-list">{e.steps.map((s, i) => <li key={i}>{s}</li>)}</ol>
                          <div className="int-actions">
                            <Link className="btn btn-primary" href={e.link.href}>{e.link.label}</Link>
                            {e.extra && <a className="btn" href={e.extra.href} download={e.extra.download || undefined}>{e.extra.label}</a>}
                          </div>
                        </div>
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          </section>
        ))}
      </div>
      <nav className="res-toc" aria-label="On this page">
        <p className="res-toc-h">On this page</p>
        {GROUPS.map((g) => (
          <div key={g.id}>
            <a className="res-toc-group" href={`#g-${g.id}`}>{g.title}</a>
            {all.filter((e) => e.group === g.id).map((e) => <a key={e.id} href={`#${e.id}`}>{e.title}</a>)}
          </div>
        ))}
      </nav>
    </div>
  );
}
