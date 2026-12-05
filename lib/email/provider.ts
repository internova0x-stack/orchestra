import { createHmac, timingSafeEqual } from "node:crypto";

// The email service (Dec 5, Tomi: "switch to resend", in place of Postmark: free to start, and it receives email). Checked
// against Resend's official SDK (resend 6.42, its types and REST calls; resend.com's docs weren't reachable from the build
// machine):
// - every call: https://api.resend.com, header Authorization: Bearer RESEND_API_KEY (a full-access key: domains and webhooks);
// - POST /emails {from, to, subject, text, headers} sends, returns {id};
// - POST /domains {name, capabilities: {sending, receiving}} adds a domain, returns {id, status, records[]}; GET /domains
//   lists ({data}); GET /domains/{id} returns its records; POST /domains/{id}/verify asks Resend to look them up. A record
//   is {record: SPF | DKIM | Receiving | …, name, type: MX | TXT | CNAME, value, ttl, status, priority?}; a domain's
//   status is not_started, pending, verified, failed, partially_verified or partially_failed;
// - receiving: Resend gives the account an address domain (RESEND_RECEIVING_DOMAIN, shown in its dashboard under
//   Receiving) where any address receives. A received email is announced by the webhook event `email.received`
//   ({type, created_at, data: {email_id, from, to, cc, received_for, message_id, subject, …}}, no body); the body and
//   headers come from GET /emails/receiving/{id} ({from, to, subject, text, html, headers: {name: value}, message_id});
// - POST /webhooks {endpoint, events} creates a webhook and returns its signing_secret (whsec_…). Deliveries are signed
//   the Standard Webhooks way (svix-id/-timestamp/-signature or webhook-id/-timestamp/-signature): HMAC-SHA256 with the
//   base64 key after "whsec_" over "{id}.{timestamp}.{raw body}", base64, sent as "v1,<sig>" (several, space-separated).
// Without RESEND_API_KEY and RESEND_RECEIVING_DOMAIN the support email runs in practice mode: nothing is sent or received
// for real; the API page plays the forwarded email and the DNS check, and replies are recorded. Orkestra's own emails
// (case emails, password resets, sign-up links, company-check decisions) need RESEND_API_KEY and ORCHESTRA_NOTIFY_FROM (notifyReady in lib/caseEmails.ts).

export interface DnsRecord { type: "TXT" | "CNAME" | "MX"; host: string; value: string; verified: boolean; priority?: number }
export interface OutgoingEmail { from: string; to: string; subject: string; text: string; headers: Record<string, string> }

type Fetch = typeof fetch;
const API = "https://api.resend.com";

/** The support email channel can really receive and send. */
export function emailReady(): boolean {
  return Boolean(process.env.RESEND_API_KEY?.trim() && receivingDomain());
}

export function receivingDomain(): string | null {
  const d = process.env.RESEND_RECEIVING_DOMAIN?.trim().toLowerCase().replace(/^.*@/, "");
  return d || null;
}

async function call<T>(fetcher: Fetch, method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetcher(`${API}${path}`, {
    method,
    headers: { Accept: "application/json", "Content-Type": "application/json", Authorization: `Bearer ${process.env.RESEND_API_KEY!.trim()}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = (await res.json().catch(() => ({}))) as T & { message?: string; name?: string };
  if (!res.ok) throw Object.assign(new Error(`Resend ${method} ${path}: ${json.message ?? res.status}`), { status: res.status, code: json.name });
  return json;
}

interface RsRecord { record: string; name: string; type: string; value: string; status: string; priority?: number }
interface RsDomain { id: string; name: string; status: string; records?: RsRecord[] }

/** Resend's records as the API page shows them: the full host name, and whether each is found. */
function recordsOf(d: RsDomain): DnsRecord[] {
  return (d.records ?? [])
    .filter((r) => r.record === "SPF" || r.record === "DKIM") // sending only: the bank keeps receiving its own mail
    .map((r) => {
      const host = !r.name || r.name === "@" ? d.name : r.name.toLowerCase().endsWith(d.name.toLowerCase()) ? r.name : `${r.name}.${d.name}`;
      return { type: (r.type === "MX" || r.type === "CNAME" ? r.type : "TXT") as DnsRecord["type"], host, value: r.value, verified: r.status === "verified", ...(r.priority !== undefined ? { priority: r.priority } : {}) };
    });
}

export function resend(fetcher: Fetch = fetch) {
  return {
    /** The webhook for received email at this address: found, or created (its signing secret is only returned then). */
    async receivingWebhook(endpoint: string): Promise<{ id: string; secret: string | null }> {
      const list = await call<{ data?: { id: string; endpoint: string; status: string; events: string[] | null }[] }>(fetcher, "GET", "/webhooks");
      const found = list.data?.find((w) => w.endpoint === endpoint && w.status === "enabled" && (w.events ?? []).includes("email.received"));
      if (found) {
        const full = await call<{ signing_secret?: string }>(fetcher, "GET", `/webhooks/${found.id}`).catch(() => ({ signing_secret: undefined }));
        return { id: found.id, secret: full.signing_secret ?? null };
      }
      const made = await call<{ id: string; signing_secret: string }>(fetcher, "POST", "/webhooks", { endpoint, events: ["email.received"] });
      return { id: made.id, secret: made.signing_secret };
    },
    /** Add the bank's domain for sending (or find it if it's already there) and return the DNS records it needs. */
    async addDomain(name: string): Promise<{ id: string; records: DnsRecord[] }> {
      const list = await call<{ data?: { id: string; name: string }[] }>(fetcher, "GET", "/domains");
      const found = list.data?.find((d) => d.name.toLowerCase() === name.toLowerCase());
      const d = found
        ? await call<RsDomain>(fetcher, "GET", `/domains/${found.id}`)
        : await call<RsDomain>(fetcher, "POST", "/domains", { name, capabilities: { sending: "enabled", receiving: "disabled" } });
      return { id: d.id, records: recordsOf(d) };
    },
    /** Ask Resend to look the records up now. */
    async verifyDomain(id: string): Promise<{ records: DnsRecord[]; verified: boolean }> {
      await call(fetcher, "POST", `/domains/${id}/verify`).catch(() => null);
      const d = await call<RsDomain>(fetcher, "GET", `/domains/${id}`);
      return { records: recordsOf(d), verified: d.status === "verified" };
    },
    async send(e: OutgoingEmail): Promise<string> {
      const out = await call<{ id: string }>(fetcher, "POST", "/emails", { from: e.from, to: e.to, subject: e.subject, text: e.text, headers: e.headers });
      return out.id;
    },
    /** A received email in full (the webhook only announces it). */
    async received(id: string): Promise<ReceivedEmail> {
      return call<ReceivedEmail>(fetcher, "GET", `/emails/receiving/${encodeURIComponent(id)}`);
    },
  };
}

export interface ReceivedEmail {
  id: string; from: string; to: string[]; received_for?: string[]; subject: string; text: string | null; html: string | null;
  headers: Record<string, string> | null; message_id: string;
}

/** A webhook delivery from Resend is genuine: signed with one of these secrets, within 5 minutes. */
export function verifyResendSignature(raw: string, headers: Headers, secrets: string[], now = Date.now()): boolean {
  const id = headers.get("svix-id") ?? headers.get("webhook-id");
  const ts = headers.get("svix-timestamp") ?? headers.get("webhook-timestamp");
  const sig = headers.get("svix-signature") ?? headers.get("webhook-signature");
  if (!id || !ts || !sig || !/^\d{1,12}$/.test(ts) || Math.abs(now / 1000 - Number(ts)) > 300) return false;
  const given = sig.split(" ").map((s) => s.split(",")).filter(([v, s]) => v === "v1" && s).map(([, s]) => Buffer.from(s, "base64"));
  for (const secret of secrets) {
    const key = Buffer.from(secret.replace(/^whsec_/, ""), "base64");
    if (!key.length) continue;
    const want = createHmac("sha256", key).update(`${id}.${ts}.${raw}`).digest();
    if (given.some((g) => g.length === want.length && timingSafeEqual(g, want))) return true;
  }
  return false;
}

/** Practice mode's DNS records: shaped like Resend's, never checked against real DNS. */
export function practiceRecords(domain: string): DnsRecord[] {
  return [
    { type: "MX", host: `send.${domain}`, value: "feedback-smtp.practice.example", verified: false, priority: 10 },
    { type: "TXT", host: `send.${domain}`, value: "v=spf1 include:practice.example ~all", verified: false },
    { type: "TXT", host: `resend._domainkey.${domain}`, value: "p=PRACTICE-ONLY-NOT-A-REAL-KEY", verified: false },
  ];
}
