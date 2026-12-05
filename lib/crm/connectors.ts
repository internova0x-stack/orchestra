import { createHash } from "node:crypto";
import type { InteractionIn } from "../listen.ts";
import { CrmError, type CrmConnector, type CrmKind, type NewTicket, type WriteBack } from "./contract.ts";

// The connectors, each to its product's published REST API. Every call goes through `req`, with a 10-second
// timeout and the product's own authentication; tests and the console's sandbox pass a stand-in `fetch`.
// Before going live with a real account, check each mapping against the product's current API reference: these
// are written from the published documentation, and products change field names and limits.

export type Fetch = typeof fetch;

function client(base: string, headers: Record<string, string>, fetcher: Fetch) {
  return async function req<T>(method: string, path: string, body?: unknown): Promise<T> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 10_000);
    try {
      const res = await fetcher(base.replace(/\/+$/, "") + path, {
        method,
        headers: { Accept: "application/json", ...(body !== undefined ? { "Content-Type": "application/json" } : {}), ...headers },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: ctrl.signal,
      });
      if (!res.ok) throw new CrmError(res.status, `${method} ${path}: ${res.status} ${(await res.text().catch(() => "")).slice(0, 200)}`);
      const text = await res.text();
      return (text ? JSON.parse(text) : {}) as T;
    } catch (err) {
      if (err instanceof CrmError) throw err;
      throw new CrmError(0, `${method} ${path}: ${(err as Error).message}`);
    } finally {
      clearTimeout(timer);
    }
  };
}

const enc = encodeURIComponent;
const firstId = (...vals: unknown[]) => {
  for (const v of vals) if ((typeof v === "string" && v.trim()) || typeof v === "number") return String(v).trim();
  return null;
};
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});

// ---------------------------------------------------------------- Zendesk (Support API v2)
// Auth: Sign in with Zendesk (Tomi, Dec 5: the third helpdesk; lib/crm/zendeskAuth.ts): Orkestra's global OAuth client,
// a bearer token per account that Orkestra renews and saves (Zendesk replaces the refresh token on every renewal). An API
// token ("email/token:token" as Basic) is kept only for the Orkestra team's own test account (ZENDESK_API_TOKEN).
// New tickets and customer replies come from the webhook Orkestra adds at sign-in (Zendesk's ticket events,
// zen:event-type:ticket.created and ticket.comment_added); a trigger's {"ticket_id": "{{ticket.id}}"} also works.

const ZD_EVENT = "zen:event-type:";

export type ZendeskConfig = { subdomain: string } & ({ email: string; token: string } | { bearer: () => Promise<string> });

export function zendesk(cfg: ZendeskConfig, fetcher: Fetch = fetch): CrmConnector {
  const base = `https://${cfg.subdomain}.zendesk.com`;
  const req = async <T>(method: string, path: string, body?: unknown): Promise<T> =>
    client(base, { Authorization: "bearer" in cfg ? `Bearer ${await cfg.bearer()}` : `Basic ${Buffer.from(`${cfg.email}/token:${cfg.token}`).toString("base64")}` }, fetcher)<T>(method, path, body);
  return {
    kind: "zendesk",
    ticketIdFrom(b) {
      const e = obj(b);
      const type = typeof e.type === "string" ? e.type : "";
      if (type.startsWith(ZD_EVENT)) {
        if (type === `${ZD_EVENT}ticket.created`) return firstId(obj(e.detail).id);
        // A customer's public reply; the team's own replies and internal notes (Orkestra's included) are not news.
        const c = obj(obj(e.event).comment);
        if (type === `${ZD_EVENT}ticket.comment_added` && c.is_public === true && obj(c.author).is_staff === false) return firstId(obj(e.detail).id);
        return null;
      }
      return firstId(e.ticket_id, obj(e.ticket).id, obj(e.detail).id);
    },
    // /users/me also answers anonymous callers (Zendesk's docs: "Allowed For Anonymous users"), so a wrong token
    // comes back as an anonymous user rather than an error: only a signed-in agent or admin counts as connected.
    ping: async () => {
      const me = await req<{ user?: { id: number | null; role?: string } }>("GET", "/api/v2/users/me.json");
      if (!me.user?.id || !["admin", "agent"].includes(me.user.role ?? "")) throw Object.assign(new Error("Zendesk didn't recognise these details as an agent or admin."), { status: 401 });
    },
    async fetchTicket(id) {
      const { ticket } = await req<{ ticket: { id: number; subject: string | null; requester_id: number } }>("GET", `/api/v2/tickets/${enc(id)}.json`);
      const { comments } = await req<{ comments: { id: number; author_id: number; plain_body?: string; body: string; public: boolean; created_at: string }[] }>("GET", `/api/v2/tickets/${enc(id)}/comments.json`);
      const { user } = await req<{ user: { name: string | null; email: string | null; phone: string | null } }>("GET", `/api/v2/users/${ticket.requester_id}.json`);
      return {
        source: "zendesk", external_id: String(ticket.id), subject: ticket.subject,
        customer: { name: user.name, email: user.email, phone: user.phone },
        messages: comments.filter((c) => c.public).map((c) => ({ id: String(c.id), from: c.author_id === ticket.requester_id ? "customer" : "agent", text: c.plain_body ?? c.body, at: c.created_at })),
      } satisfies InteractionIn;
    },
    async writeBack(id, w: WriteBack) {
      await req("PUT", `/api/v2/tickets/${enc(id)}.json`, {
        ticket: { additional_tags: w.tags, priority: w.priority, ...(w.groupId ? { group_id: Number(w.groupId) || w.groupId } : {}), comment: { body: w.note, public: false } },
      });
    },
    async reply(id, text) {
      await req("PUT", `/api/v2/tickets/${enc(id)}.json`, { ticket: { comment: { body: text, public: true } } });
      return { public: true };
    },
    async addNote(id, text, opts) {
      await req("PUT", `/api/v2/tickets/${enc(id)}.json`, { ticket: { comment: { body: text, public: false }, ...(opts?.solve ? { status: "solved" } : {}) } });
    },
    async createTicket(t: NewTicket) {
      const { ticket } = await req<{ ticket: { id: number } }>("POST", "/api/v2/tickets.json", {
        ticket: {
          subject: t.subject, comment: { body: t.note, public: false }, tags: t.tags, priority: t.priority, status: t.status,
          requester: { name: t.requester.name ?? "Customer", ...(t.requester.email ? { email: t.requester.email } : {}) },
          ...(t.groupId ? { group_id: Number(t.groupId) || t.groupId } : {}),
        },
      });
      return String(ticket.id);
    },
  };
}

// ---------------------------------------------------------------- Freshdesk (API v2)
// Auth: the API key as the Basic user, "X" as the password. An automation webhook sends {"freshdesk_webhook": {"ticket_id": ...}}.

const FD_PRIORITY = { normal: 2, high: 3, urgent: 4 } as const;

export function freshdesk(cfg: { domain: string; apiKey: string }, fetcher: Fetch = fetch): CrmConnector {
  const req = client(`https://${cfg.domain}.freshdesk.com`, { Authorization: `Basic ${Buffer.from(`${cfg.apiKey}:X`).toString("base64")}` }, fetcher);
  return {
    kind: "freshdesk",
    ticketIdFrom: (b) => firstId(obj(obj(b).freshdesk_webhook).ticket_id, obj(b).ticket_id, obj(b).id),
    ping: async () => { await req("GET", "/api/v2/agents/me"); },
    async fetchTicket(id) {
      const t = await req<{ id: number; subject: string | null; description_text: string; created_at: string; requester?: { name: string | null; email: string | null; phone: string | null } }>("GET", `/api/v2/tickets/${enc(id)}?include=requester`);
      const conv = await req<{ id: number; body_text: string; incoming: boolean; private: boolean; created_at: string }[]>("GET", `/api/v2/tickets/${enc(id)}/conversations`);
      return {
        source: "freshdesk", external_id: String(t.id), subject: t.subject,
        customer: { name: t.requester?.name ?? null, email: t.requester?.email ?? null, phone: t.requester?.phone ?? null },
        messages: [
          { id: "description", from: "customer" as const, text: t.description_text, at: t.created_at },
          ...conv.filter((c) => !c.private).map((c) => ({ id: String(c.id), from: c.incoming ? ("customer" as const) : ("agent" as const), text: c.body_text, at: c.created_at })),
        ],
      } satisfies InteractionIn;
    },
    async writeBack(id, w) {
      // Freshdesk replaces the tag list, so the ticket's own tags are read and kept.
      const t = await req<{ tags?: string[] }>("GET", `/api/v2/tickets/${enc(id)}`);
      await req("PUT", `/api/v2/tickets/${enc(id)}`, { tags: [...new Set([...(t.tags ?? []), ...w.tags])], priority: FD_PRIORITY[w.priority], ...(w.groupId ? { group_id: Number(w.groupId) } : {}) });
      await req("POST", `/api/v2/tickets/${enc(id)}/notes`, { body: w.note.replace(/\n/g, "<br>"), private: true });
    },
    async reply(id, text) {
      await req("POST", `/api/v2/tickets/${enc(id)}/reply`, { body: text.replace(/\n/g, "<br>") });
      return { public: true };
    },
    async addNote(id, text, opts) {
      await req("POST", `/api/v2/tickets/${enc(id)}/notes`, { body: text.replace(/\n/g, "<br>"), private: true });
      if (opts?.solve) await req("PUT", `/api/v2/tickets/${enc(id)}`, { status: 4 });
    },
    async createTicket(t) {
      const created = await req<{ id: number }>("POST", "/api/v2/tickets", {
        subject: t.subject, description: t.note.replace(/\n/g, "<br>"), email: t.requester.email ?? "unknown@customer.invalid", name: t.requester.name ?? "Customer",
        ...(t.requester.phone ? { phone: t.requester.phone } : {}), priority: FD_PRIORITY[t.priority], status: t.status === "solved" ? 4 : 2, tags: t.tags,
        ...(t.groupId ? { group_id: Number(t.groupId) } : {}),
      });
      return String(created.id);
    },
  };
}

// ---------------------------------------------------------------- Salesforce Service Cloud (REST API)
// Auth: an OAuth access token for a connected app (client credentials flow), Bearer. A Flow's HTTP callout sends {"caseId": "{!$Record.Id}"}.
// Customer emails are EmailMessage records (Incoming = true); team members' notes are CaseComments.

const SF = "/services/data/v60.0";
const SF_PRIORITY = { normal: "Medium", high: "High", urgent: "High" } as const;
const soql = (q: string) => `${SF}/query?q=${enc(q)}`;
const sfId = (id: string) => id.replace(/[^A-Za-z0-9]/g, "");

export function salesforce(cfg: { instanceUrl: string; accessToken?: string; clientId?: string; clientSecret?: string }, fetcher: Fetch = fetch): CrmConnector {
  // A connected app's client credentials get a fresh access token (tokens expire); a fixed token also works.
  let token = cfg.accessToken ?? null;
  async function auth(): Promise<string> {
    if (token) return token;
    const res = await fetcher(`${cfg.instanceUrl.replace(/\/+$/, "")}/services/oauth2/token`, {
      method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "client_credentials", client_id: cfg.clientId ?? "", client_secret: cfg.clientSecret ?? "" }).toString(),
    });
    if (!res.ok) throw new CrmError(res.status, `Salesforce sign-in: ${res.status}`);
    token = ((await res.json()) as { access_token: string }).access_token;
    return token;
  }
  const req = async <T>(method: string, path: string, body?: unknown): Promise<T> => client(cfg.instanceUrl, { Authorization: `Bearer ${await auth()}` }, fetcher)<T>(method, path, body);
  return {
    kind: "salesforce",
    ticketIdFrom: (b) => firstId(obj(b).caseId, obj(b).CaseId, obj(b).Id, obj(b).id),
    ping: async () => { token = cfg.accessToken ?? null; await req("GET", `${SF}/limits`); },
    async fetchTicket(id) {
      const c = await req<{ Id: string; Subject: string | null; Description: string | null; SuppliedName: string | null; SuppliedEmail: string | null; SuppliedPhone: string | null; CreatedDate: string }>("GET", `${SF}/sobjects/Case/${sfId(id)}`);
      const mail = await req<{ records: { Id: string; TextBody: string | null; Incoming: boolean; FromName: string | null; CreatedDate: string }[] }>("GET", soql(`SELECT Id, TextBody, Incoming, FromName, CreatedDate FROM EmailMessage WHERE ParentId = '${sfId(id)}' ORDER BY CreatedDate`));
      return {
        source: "salesforce", external_id: c.Id, subject: c.Subject,
        customer: { name: c.SuppliedName, email: c.SuppliedEmail, phone: c.SuppliedPhone },
        messages: [
          ...(c.Description ? [{ id: "description", from: "customer" as const, text: c.Description, at: c.CreatedDate }] : []),
          ...mail.records.filter((m) => m.TextBody).map((m) => ({ id: m.Id, from: m.Incoming ? ("customer" as const) : ("agent" as const), name: m.FromName, text: m.TextBody!, at: m.CreatedDate })),
        ],
      } satisfies InteractionIn;
    },
    async writeBack(id, w) {
      // Salesforce has no tags on a Case: they go in the note. The team is a queue (OwnerId).
      await req("PATCH", `${SF}/sobjects/Case/${sfId(id)}`, { Priority: SF_PRIORITY[w.priority], ...(w.groupId ? { OwnerId: w.groupId } : {}) });
      await req("POST", `${SF}/sobjects/CaseComment`, { ParentId: sfId(id), CommentBody: `${w.note}\nTags: ${w.tags.join(", ")}`, IsPublished: false });
    },
    async reply(id, text) {
      // A published case comment (shown in the customer's portal and notification emails).
      await req("POST", `${SF}/sobjects/CaseComment`, { ParentId: sfId(id), CommentBody: text, IsPublished: true });
      return { public: true };
    },
    async addNote(id, text, opts) {
      await req("POST", `${SF}/sobjects/CaseComment`, { ParentId: sfId(id), CommentBody: text, IsPublished: false });
      if (opts?.solve) await req("PATCH", `${SF}/sobjects/Case/${sfId(id)}`, { Status: "Closed" });
    },
    async createTicket(t) {
      const created = await req<{ id: string }>("POST", `${SF}/sobjects/Case`, {
        Subject: t.subject, Description: t.note, Origin: "Web", Priority: SF_PRIORITY[t.priority], Status: t.status === "solved" ? "Closed" : "New",
        SuppliedName: t.requester.name, SuppliedEmail: t.requester.email, SuppliedPhone: t.requester.phone, ...(t.groupId ? { OwnerId: t.groupId } : {}),
      });
      return created.id;
    },
  };
}

// ---------------------------------------------------------------- HubSpot Service Hub (CRM API v3)
// Auth: Sign in with HubSpot (Tomi, Dec 5: the second helpdesk; lib/crm/hubspotAuth.ts): Orkestra's app on HubSpot's
// developer platform, a refresh token per account, 30-minute access tokens from /oauth/v3/token (form body). A private
// app's token (the Orkestra team's own test account, HUBSPOT_ACCESS_TOKEN) still works. New tickets reach Orkestra
// through the app's own webhook subscription (object.creation for tickets, one address for every account, signed with
// the app's secret: app/api/v1/hubspot/events); a workflow's "Send a webhook" ({"objectId": ...}) also works.
// The ticket's text is its description plus the emails logged on it (the customer's incoming ones and the team's);
// replies to the customer go out from HubSpot's inbox, so a reply written in Orkestra becomes a note for the team to send.

const HS_PRIORITY = { normal: "MEDIUM", high: "HIGH", urgent: "URGENT" } as const;
/** HubSpot's default association type id for a note on a ticket. */
const NOTE_TO_TICKET = 228;
const HS_API = "https://api.hubapi.com";
// Access tokens last 30 minutes: keep each until just before it ends (per refresh token).
const hubspotTokens = new Map<string, { token: string; until: number }>();

export interface HubSpotConfig {
  /** A private app's or test account's fixed token. */
  accessToken?: string;
  /** Sign in with HubSpot: the account's refresh token and Orkestra's app credentials. */
  refreshToken?: string;
  clientId?: string;
  clientSecret?: string;
}

/** HubSpot's token endpoint (v3: everything in a form body, never in the address). */
export async function hubspotTokenCall(params: Record<string, string>, fetcher: Fetch = fetch, path = "/oauth/v3/token"): Promise<Record<string, unknown>> {
  // HubSpot's v3 token documentation names api.hubspot.com for these calls.
  const res = await fetcher(`https://api.hubspot.com${path}`, {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: new URLSearchParams(params).toString(), signal: AbortSignal.timeout(10_000),
  }).catch((err: Error) => { throw new CrmError(0, `HubSpot sign-in: ${err.message}`); });
  const j = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok || j.error) throw new CrmError(res.status >= 500 ? res.status : 401, `HubSpot sign-in: ${String(j.error ?? res.status)}`);
  return j;
}

async function hubspotToken(cfg: HubSpotConfig, fetcher: Fetch): Promise<string> {
  if (cfg.accessToken) return cfg.accessToken;
  if (!cfg.clientId || !cfg.clientSecret) throw new CrmError(401, "Sign in with HubSpot isn't set up on this Orkestra yet (HUBSPOT_CLIENT_ID and HUBSPOT_CLIENT_SECRET).");
  if (!cfg.refreshToken) throw new CrmError(401, "HubSpot isn't signed in.");
  const key = createHash("sha256").update(`${cfg.clientId} ${cfg.refreshToken}`).digest("base64");
  const kept = hubspotTokens.get(key);
  if (kept && kept.until > Date.now()) return kept.token;
  const j = await hubspotTokenCall({ grant_type: "refresh_token", client_id: cfg.clientId, client_secret: cfg.clientSecret, refresh_token: cfg.refreshToken }, fetcher);
  const token = String(j.access_token ?? "");
  if (!token) throw new CrmError(401, "HubSpot sign-in: no access token");
  hubspotTokens.set(key, { token, until: Date.now() + Math.max(60, Number(j.expires_in ?? 1800) - 120) * 1000 });
  return token;
}

const stripHtml = (s: string) => s.replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/[ \t]+/g, " ").trim();

export function hubspot(cfg: HubSpotConfig, fetcher: Fetch = fetch): CrmConnector {
  const req = async <T>(method: string, path: string, body?: unknown): Promise<T> =>
    client(HS_API, { Authorization: `Bearer ${await hubspotToken(cfg, fetcher)}` }, fetcher)<T>(method, path, body);
  const note = (id: string, body: string) => req("POST", "/crm/v3/objects/notes", {
    properties: { hs_note_body: body.replace(/\n/g, "<br>"), hs_timestamp: new Date().toISOString() },
    associations: [{ to: { id }, types: [{ associationCategory: "HUBSPOT_DEFINED", associationTypeId: NOTE_TO_TICKET }] }],
  });
  return {
    kind: "hubspot",
    ping: async () => { await req("GET", "/crm/v3/objects/tickets?limit=1"); },
    // The app's webhook (an array of events; a ticket's object.creation, objectTypeId 0-5) or a workflow's call.
    ticketIdFrom(b) {
      const events = (Array.isArray(b) ? b : [b]).map(obj);
      const app = events.find((e) => e.subscriptionType === "object.creation" && (e.objectTypeId === "0-5" || e.objectTypeId === "ticket"));
      if (app) return firstId(app.objectId);
      if (events.some((e) => typeof e.subscriptionType === "string" && e.subscriptionType.startsWith("object."))) return null;
      return firstId(events[0]?.objectId, events[0]?.hs_object_id, events[0]?.id);
    },
    async fetchTicket(id) {
      const t = await req<{ id: string; createdAt: string; properties: { subject: string | null; content: string | null }; associations?: { contacts?: { results: { id: string }[] }; emails?: { results: { id: string }[] } } }>(
        "GET", `/crm/v3/objects/tickets/${enc(id)}?properties=subject,content&associations=contacts,emails`);
      const cid = t.associations?.contacts?.results[0]?.id;
      const contact = cid ? await req<{ properties: { email: string | null; phone: string | null; firstname: string | null; lastname: string | null } }>("GET", `/crm/v3/objects/contacts/${enc(cid)}?properties=email,phone,firstname,lastname`) : null;
      const p = contact?.properties;
      // The emails logged on the ticket (the latest ten): the customer's incoming ones and the team's replies.
      const emailIds = (t.associations?.emails?.results ?? []).map((e) => e.id).slice(-10);
      const emails = emailIds.length ? (await req<{ results?: { id: string; properties: { hs_email_text?: string | null; hs_email_html?: string | null; hs_email_direction?: string | null; hs_timestamp?: string | null } }[] }>(
        "POST", "/crm/v3/objects/emails/batch/read", { properties: ["hs_email_text", "hs_email_html", "hs_email_direction", "hs_timestamp"], inputs: emailIds.map((x) => ({ id: x })) })).results ?? [] : [];
      const messages: InteractionIn["messages"] = t.properties.content ? [{ id: "content", from: "customer", text: stripHtml(t.properties.content), at: t.createdAt }] : [];
      for (const e of emails.sort((a, b) => String(a.properties.hs_timestamp).localeCompare(String(b.properties.hs_timestamp)))) {
        const text = (e.properties.hs_email_text ?? stripHtml(e.properties.hs_email_html ?? "")).trim();
        if (text && !messages.some((m) => m.text === text)) messages.push({ id: e.id, from: e.properties.hs_email_direction === "INCOMING_EMAIL" ? "customer" : "agent", text, at: e.properties.hs_timestamp ?? null });
      }
      return {
        source: "hubspot", external_id: t.id, subject: t.properties.subject,
        customer: { name: p ? [p.firstname, p.lastname].filter(Boolean).join(" ") || null : null, email: p?.email ?? null, phone: p?.phone ?? null },
        messages,
      } satisfies InteractionIn;
    },
    async writeBack(id, w) {
      await req("PATCH", `/crm/v3/objects/tickets/${enc(id)}`, { properties: { hs_ticket_priority: HS_PRIORITY[w.priority], ...(w.groupId ? { hubspot_owner_id: w.groupId } : {}) } });
      await note(id, `${w.note}\nTags: ${w.tags.join(", ")}`);
    },
    async reply(id, text, author) {
      // Replies to the customer go through HubSpot's inbox, which this connector doesn't send to;
      // the reply is recorded on the ticket as a note for the team to send.
      await note(id, `Reply to send (from ${author}, via Orkestra):\n${text}`);
      return { public: false };
    },
    async addNote(id, text, opts) {
      await note(id, text);
      if (opts?.solve) await req("PATCH", `/crm/v3/objects/tickets/${enc(id)}`, { properties: { hs_pipeline_stage: "4" } });
    },
    async createTicket(t) {
      const created = await req<{ id: string }>("POST", "/crm/v3/objects/tickets", {
        properties: { subject: t.subject, content: t.note, hs_ticket_priority: HS_PRIORITY[t.priority], hs_pipeline: "0", hs_pipeline_stage: t.status === "solved" ? "4" : "1", ...(t.groupId ? { hubspot_owner_id: t.groupId } : {}) },
      });
      return created.id;
    },
  };
}

// ---------------------------------------------------------------- Zoho Desk (REST API v1)
// Auth: OAuth 2.0. The bank's admin signs in with Zoho on the API page (lib/crm/zohoAuth.ts); Orkestra keeps the
// refresh token and asks Zoho's accounts server for a 1-hour access token when it needs one ("Zoho-oauthtoken").
// Zoho runs separate data centres: the accounts server the sign-in came back from decides the Desk address. Every
// call names the help desk's organisation (orgId) and carries the sourceId the webhook ignores, so Orkestra's own
// writes don't come back to it as new events. The webhook sends an array of events: Ticket_Add (payload.id) and
// Ticket_Thread_Add (payload.ticketId; only a customer's incoming thread counts).

/** Zoho's accounts servers (one per data centre) and each one's Zoho Desk address. Nothing else is called. */
export const ZOHO_DATA_CENTRES: Record<string, { desk: string; name: string }> = {
  "https://accounts.zoho.com": { desk: "https://desk.zoho.com", name: "United States" },
  "https://accounts.zoho.eu": { desk: "https://desk.zoho.eu", name: "Europe" },
  "https://accounts.zoho.in": { desk: "https://desk.zoho.in", name: "India" },
  "https://accounts.zoho.com.au": { desk: "https://desk.zoho.com.au", name: "Australia" },
  "https://accounts.zoho.jp": { desk: "https://desk.zoho.jp", name: "Japan" },
  "https://accounts.zohocloud.ca": { desk: "https://desk.zohocloud.ca", name: "Canada" },
  "https://accounts.zoho.sa": { desk: "https://desk.zoho.sa", name: "Saudi Arabia" },
  // Zoho lists this accounts server; its Desk address follows the same pattern but isn't in Desk's own list yet.
  "https://accounts.zoho.uk": { desk: "https://desk.zoho.uk", name: "United Kingdom" },
};

export interface ZohoConfig {
  accountsServer: string;
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  orgId: string;
  /** The department new tickets go into (data entry); found at sign-in. */
  departmentId?: string | null;
  /** Sent on every call as the sourceId header; the webhook ignores events it causes. */
  sourceId?: string | null;
}

const ZOHO_PRIORITY = { normal: "Medium", high: "High", urgent: "High" } as const;
// Access tokens last an hour and Zoho allows ten per refresh token in ten minutes: keep each until just before it ends.
const zohoTokens = new Map<string, { token: string; until: number }>();

/** A refresh token's access token, from the accounts server (Zoho answers a refused one with 200 and an error field). */
export async function zohoToken(cfg: Pick<ZohoConfig, "accountsServer" | "clientId" | "clientSecret" | "refreshToken">, fetcher: Fetch = fetch): Promise<string> {
  if (!ZOHO_DATA_CENTRES[cfg.accountsServer]) throw new CrmError(400, "That Zoho data centre isn't one Orkestra knows.");
  if (!cfg.clientId || !cfg.clientSecret) throw new CrmError(401, "Sign in with Zoho isn't set up on this Orkestra yet (ZOHO_CLIENT_ID and ZOHO_CLIENT_SECRET).");
  const key = createHash("sha256").update(`${cfg.accountsServer} ${cfg.clientId} ${cfg.refreshToken}`).digest("base64");
  const kept = zohoTokens.get(key);
  if (kept && kept.until > Date.now()) return kept.token;
  const q = new URLSearchParams({ refresh_token: cfg.refreshToken, client_id: cfg.clientId, client_secret: cfg.clientSecret, grant_type: "refresh_token" });
  const res = await fetcher(`${cfg.accountsServer}/oauth/v2/token?${q}`, { method: "POST", headers: { Accept: "application/json" }, signal: AbortSignal.timeout(10_000) })
    .catch((err: Error) => { throw new CrmError(0, `Zoho sign-in: ${err.message}`); });
  const j = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error?: string };
  if (!res.ok || !j.access_token) throw new CrmError(res.status >= 400 && res.status !== 429 ? res.status : 401, `Zoho sign-in: ${j.error ?? res.status}`);
  zohoTokens.set(key, { token: j.access_token, until: Date.now() + Math.max(60, (j.expires_in ?? 3600) - 120) * 1000 });
  return j.access_token;
}

type ZohoThread = { id: string; visibility?: string; direction?: string; createdTime?: string; author?: { name?: string | null; type?: string; email?: string | null }; to?: string | null; fromEmailAddress?: string | null; channel?: string };
const firstAddress = (s: string | null | undefined) => (s ?? "").split(",")[0]?.match(/<([^>]+)>/)?.[1] ?? ((s ?? "").split(",")[0]?.trim() || null);

export function zoho(cfg: ZohoConfig, fetcher: Fetch = fetch): CrmConnector {
  const dc = ZOHO_DATA_CENTRES[cfg.accountsServer];
  const req = async <T>(method: string, path: string, body?: unknown): Promise<T> => {
    if (!dc) throw new CrmError(400, "That Zoho data centre isn't one Orkestra knows.");
    const token = await zohoToken(cfg, fetcher);
    return client(`${dc.desk}/api/v1`, { Authorization: `Zoho-oauthtoken ${token}`, orgId: cfg.orgId, ...(cfg.sourceId ? { sourceId: cfg.sourceId } : {}) }, fetcher)<T>(method, path, body);
  };
  const comment = (id: string, text: string) => req("POST", `/tickets/${enc(id)}/comments`, { content: text, isPublic: false, contentType: "plainText" });
  const threads = async (id: string) => (await req<{ data?: ZohoThread[] }>("GET", `/tickets/${enc(id)}/threads?limit=50`)).data ?? [];
  let department = cfg.departmentId ?? null;
  return {
    kind: "zoho",
    ticketIdFrom(b) {
      const events = Array.isArray(b) ? b : [b];
      for (const e of events.map(obj)) {
        const p = obj(e.payload);
        if (e.eventType === "Ticket_Add") return firstId(p.id);
        // A reply the team sent (direction out) is not news to Orkestra.
        if (e.eventType === "Ticket_Thread_Add" && p.direction !== "out") return firstId(p.ticketId);
        if (!e.eventType) { const id = firstId(e.ticketId, e.ticket_id); if (id) return id; }
      }
      return null;
    },
    // The organisation's departments: needs a valid token for this organisation (a wrong orgId is refused).
    ping: async () => { await req("GET", "/departments?limit=1"); },
    async fetchTicket(id) {
      const t = await req<{ id: string; subject?: string | null; email?: string | null; phone?: string | null; description?: string | null; createdTime?: string; contact?: { firstName?: string | null; lastName?: string | null; email?: string | null; phone?: string | null; mobile?: string | null } | null }>(
        "GET", `/tickets/${enc(id)}?include=contacts`);
      // The list carries no text: read each public thread (the latest ten) for its plain text.
      const list = (await threads(id)).filter((x) => x.visibility !== "private").sort((a, b) => String(a.createdTime).localeCompare(String(b.createdTime))).slice(-10);
      const messages: InteractionIn["messages"] = [];
      for (const th of list) {
        const full = await req<{ plainText?: string | null; content?: string | null; summary?: string | null }>("GET", `/tickets/${enc(id)}/threads/${enc(th.id)}?include=plainText`);
        const text = (full.plainText ?? full.summary ?? "").trim();
        if (text) messages.push({ id: th.id, from: th.author?.type === "END_USER" || (!th.author?.type && th.direction === "in") ? "customer" : "agent", name: th.author?.name ?? null, text, at: th.createdTime ?? null });
      }
      if (!messages.length && t.description) messages.push({ id: "description", from: "customer", text: t.description.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim(), at: t.createdTime ?? null });
      const c = t.contact ?? {};
      return {
        source: "zoho", external_id: String(t.id), subject: t.subject ?? null,
        customer: { name: [c.firstName, c.lastName].filter(Boolean).join(" ") || null, email: c.email ?? t.email ?? null, phone: c.phone ?? c.mobile ?? t.phone ?? null },
        messages,
      } satisfies InteractionIn;
    },
    async writeBack(id, w) {
      await req("PATCH", `/tickets/${enc(id)}`, { priority: ZOHO_PRIORITY[w.priority], ...(w.groupId ? { teamId: w.groupId } : {}) });
      if (w.tags.length) await req("POST", `/tickets/${enc(id)}/associateTag`, { tags: w.tags });
      await comment(id, w.note);
    },
    async reply(id, text, author) {
      // An email ticket gets a real reply from the support address the customer wrote to; any other channel (chat,
      // social) is answered in Zoho itself, so the reply is left as an internal comment for the team to send.
      const t = await req<{ channel?: string; email?: string | null }>("GET", `/tickets/${enc(id)}`);
      const all = t.channel === "EMAIL" ? await threads(id) : [];
      const from = firstAddress([...all].reverse().find((x) => x.direction === "out" && x.fromEmailAddress)?.fromEmailAddress)
        ?? firstAddress([...all].reverse().find((x) => x.direction === "in" && x.to)?.to);
      if (t.channel !== "EMAIL" || !from || !t.email) {
        await comment(id, `Reply to send (from ${author}, via Orkestra):\n${text}`);
        return { public: false };
      }
      await req("POST", `/tickets/${enc(id)}/sendReply`, { channel: "EMAIL", fromEmailAddress: from, to: t.email, content: text, contentType: "plainText" });
      return { public: true };
    },
    async addNote(id, text, opts) {
      await comment(id, text);
      if (opts?.solve) await req("PATCH", `/tickets/${enc(id)}`, { status: "Closed" });
    },
    async createTicket(t) {
      if (!department) department = (await req<{ data?: { id: string; isEnabled?: boolean }[] }>("GET", "/departments?limit=10")).data?.find((d) => d.isEnabled !== false)?.id ?? null;
      if (!department) throw new CrmError(400, "Zoho Desk has no department to put the ticket in.");
      const [first, ...rest] = (t.requester.name ?? "").trim().split(/\s+/);
      const created = await req<{ id: string }>("POST", "/tickets", {
        subject: t.subject, departmentId: department, priority: ZOHO_PRIORITY[t.priority], status: t.status === "solved" ? "Closed" : "Open",
        contact: { ...(rest.length ? { firstName: first, lastName: rest.join(" ") } : { lastName: first || "Customer" }), ...(t.requester.email ? { email: t.requester.email } : {}), ...(t.requester.phone ? { phone: t.requester.phone } : {}) },
        ...(t.requester.email ? { email: t.requester.email } : {}), ...(t.groupId ? { teamId: t.groupId } : {}),
      });
      const tid = String(created.id);
      if (t.tags.length) await req("POST", `/tickets/${enc(tid)}/associateTag`, { tags: t.tags });
      await comment(tid, t.note);
      return tid;
    },
  };
}

/** Zoho Desk calls made once, at sign-in and disconnect: the organisation, its departments, and the webhook. */
export function zohoAdmin(cfg: ZohoConfig, fetcher: Fetch = fetch) {
  const dc = ZOHO_DATA_CENTRES[cfg.accountsServer];
  const req = async <T>(method: string, path: string, body?: unknown, org = true): Promise<T> =>
    client(`${dc.desk}/api/v1`, { Authorization: `Zoho-oauthtoken ${await zohoToken(cfg, fetcher)}`, ...(org ? { orgId: cfg.orgId } : {}) }, fetcher)<T>(method, path, body);
  return {
    organisations: async () => (await req<{ data?: { id: string | number; companyName?: string; portalName?: string; isDefault?: boolean }[] }>("GET", "/organizations", undefined, false)).data ?? [],
    departments: async () => (await req<{ data?: { id: string; name?: string; isEnabled?: boolean; isDefault?: boolean }[] }>("GET", "/departments?limit=50")).data ?? [],
    /** Ticket_Add, and a customer's incoming thread; events from Orkestra's own calls (sourceId) are ignored. */
    createWebhook: async (url: string) => (await req<{ id: string }>("POST", "/webhooks", {
      name: "Orkestra", description: "New tickets and customer replies, for Orkestra to sort and write back.", url,
      subscriptions: { Ticket_Add: null, Ticket_Thread_Add: { direction: "in" } }, ...(cfg.sourceId ? { ignoreSourceId: cfg.sourceId } : {}),
    })).id,
    deleteWebhook: async (id: string) => { await req("DELETE", `/webhooks/${enc(id)}`); },
  };
}

/** The connector for a kind from its environment variables, or null when they aren't set. */
export function fromEnv(kind: CrmKind, fetcher: Fetch = fetch): CrmConnector | null {
  const e = process.env;
  if (kind === "zendesk" && e.ZENDESK_SUBDOMAIN && e.ZENDESK_EMAIL && e.ZENDESK_API_TOKEN) return zendesk({ subdomain: e.ZENDESK_SUBDOMAIN, email: e.ZENDESK_EMAIL, token: e.ZENDESK_API_TOKEN }, fetcher);
  if (kind === "freshdesk" && e.FRESHDESK_DOMAIN && e.FRESHDESK_API_KEY) return freshdesk({ domain: e.FRESHDESK_DOMAIN, apiKey: e.FRESHDESK_API_KEY }, fetcher);
  if (kind === "salesforce" && e.SALESFORCE_INSTANCE_URL && (e.SALESFORCE_ACCESS_TOKEN || (e.SALESFORCE_CLIENT_ID && e.SALESFORCE_CLIENT_SECRET))) {
    return salesforce({ instanceUrl: e.SALESFORCE_INSTANCE_URL, accessToken: e.SALESFORCE_ACCESS_TOKEN, clientId: e.SALESFORCE_CLIENT_ID, clientSecret: e.SALESFORCE_CLIENT_SECRET }, fetcher);
  }
  if (kind === "hubspot" && e.HUBSPOT_ACCESS_TOKEN) return hubspot({ accessToken: e.HUBSPOT_ACCESS_TOKEN }, fetcher);
  if (kind === "zoho" && e.ZOHO_CLIENT_ID && e.ZOHO_CLIENT_SECRET && e.ZOHO_REFRESH_TOKEN && e.ZOHO_ORG_ID) {
    return zoho({ accountsServer: e.ZOHO_ACCOUNTS_SERVER?.trim() || "https://accounts.zoho.com", clientId: e.ZOHO_CLIENT_ID, clientSecret: e.ZOHO_CLIENT_SECRET, refreshToken: e.ZOHO_REFRESH_TOKEN, orgId: e.ZOHO_ORG_ID, departmentId: e.ZOHO_DEPARTMENT_ID ?? null }, fetcher);
  }
  return null;
}

export const ENV_NEEDED: Record<CrmKind, string[]> = {
  zendesk: ["ZENDESK_SUBDOMAIN", "ZENDESK_EMAIL", "ZENDESK_API_TOKEN"],
  freshdesk: ["FRESHDESK_DOMAIN", "FRESHDESK_API_KEY"],
  salesforce: ["SALESFORCE_INSTANCE_URL", "SALESFORCE_CLIENT_ID", "SALESFORCE_CLIENT_SECRET"],
  hubspot: ["HUBSPOT_ACCESS_TOKEN"],
  zoho: ["ZOHO_CLIENT_ID", "ZOHO_CLIENT_SECRET", "ZOHO_REFRESH_TOKEN", "ZOHO_ORG_ID"],
};

export type { CrmKind };
