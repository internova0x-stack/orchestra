import { createHmac, timingSafeEqual } from "node:crypto";
import type { Sql } from "../db.ts";
import { tenantId } from "../tenant.ts";
import { CrmError } from "./contract.ts";
import type { Fetch } from "./connectors.ts";
import { describeCreds, openCreds, sealCreds, type Creds } from "./credentials.ts";
import { storeConnection, webhookToken } from "./service.ts";
import { readStateExtra, signState } from "./oauthState.ts";
import type { ZendeskProblem } from "./signInMessages.ts";

// "Sign in with Zendesk" (Tomi, Dec 5: Zendesk is the third helpdesk). Zendesk's Developer Terms forbid its customers
// from sharing API tokens with a vendor, so an app used by several Zendesk accounts must use a *global OAuth client*,
// which Zendesk itself approves (requested from Orkestra's d3v- developer account in the Zendesk Marketplace portal);
// its id and secret go in ZENDESK_CLIENT_ID / ZENDESK_CLIENT_SECRET. Every Zendesk account has its own address, so the
// admin types it (yourbank.zendesk.com) and signs in there. The code becomes an access token (30 minutes) and a
// refresh token; Zendesk replaces the refresh token on every renewal, so each renewal is saved at once, one at a time
// (a row lock), and a renewal is never lost. Orkestra then adds its webhook in Zendesk (new tickets and customer
// replies, Zendesk's ticket events) and keeps the webhook's signing secret to check every call.
// Documentation: https://developer.zendesk.com/documentation/marketplace/building-a-marketplace-app/set-up-a-global-oauth-client/
// and https://developer.zendesk.com/documentation/authentication/refresh-token/

/** What Orkestra asks for: tickets (read, update, comment, create), users (the requester), and its own webhook. */
export const ZENDESK_SCOPES = ["tickets:read", "tickets:write", "users:read", "webhooks:read", "webhooks:write"];
/** The events Orkestra's webhook listens to. */
export const ZENDESK_EVENTS = ["zen:event-type:ticket.created", "zen:event-type:ticket.comment_added"];
/** Refresh tokens: the longest Zendesk allows (90 days); every renewal starts a new one. */
const REFRESH_TTL = 90 * 24 * 3600;

export const zendeskAppReady = () => Boolean(process.env.ZENDESK_CLIENT_ID?.trim() && process.env.ZENDESK_CLIENT_SECRET?.trim());

export const zendeskRedirectUri = (origin: string) => `${origin.replace(/\/+$/, "")}/api/admin/connectors/zendesk/callback`;

/** "yourbank", "yourbank.zendesk.com" or "https://yourbank.zendesk.com/agent" → "yourbank"; anything else → null. */
export function zendeskSubdomain(input: string | null | undefined): string | null {
  const v = String(input ?? "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "").replace(/\.zendesk\.com$/, "");
  return /^[a-z0-9][a-z0-9-]{0,62}$/.test(v) ? v : null;
}

export function zendeskSignInUrl(origin: string, staffId: string, subdomain: string): string {
  const q = new URLSearchParams({ response_type: "code", client_id: process.env.ZENDESK_CLIENT_ID ?? "", redirect_uri: zendeskRedirectUri(origin),
    scope: ZENDESK_SCOPES.join(" "), state: signState("zendesk", staffId, Date.now(), subdomain) });
  return `https://${subdomain}.zendesk.com/oauth/authorizations/new?${q}`;
}

/** Zendesk's token endpoint (JSON body) on the account's own address. */
export async function zendeskTokenCall(subdomain: string, params: Record<string, string | number>, fetcher: Fetch = fetch): Promise<Record<string, unknown>> {
  const res = await fetcher(`https://${subdomain}.zendesk.com/oauth/tokens`, {
    method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify(params), signal: AbortSignal.timeout(10_000),
  }).catch((err: Error) => { throw new CrmError(0, `Zendesk sign-in: ${err.message}`); });
  const j = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok || j.error) throw new CrmError(res.status >= 500 ? res.status : 401, `Zendesk sign-in: ${String(j.error ?? res.status)}`);
  return j;
}

const app = () => ({ client_id: process.env.ZENDESK_CLIENT_ID ?? "", client_secret: process.env.ZENDESK_CLIENT_SECRET ?? "" });

/** A token answer as the fields kept (encrypted) with the connector. */
const tokenFields = (j: Record<string, unknown>, now = Date.now()) => ({
  accessToken: String(j.access_token ?? ""), refreshToken: String(j.refresh_token ?? ""),
  accessUntil: String(now + Math.max(60, Number(j.expires_in ?? 1800) - 120) * 1000),
});

export type ZendeskFinish = { ok: true; account: string; webhook: boolean } | { ok: false; error: ZendeskProblem };

/**
 * Zendesk sent the admin back: check the state (which also says which Zendesk account), swap the code, check the
 * person is a Zendesk admin, keep the tokens encrypted and switch the connector live, then add Orkestra's webhook.
 */
export async function finishZendeskSignIn(sql: Sql, q: { code?: string | null; state?: string | null; error?: string | null },
  staff: { id: string; name: string }, origin: string, fetcher: Fetch = fetch): Promise<ZendeskFinish> {
  if (q.error) return { ok: false, error: q.error === "access_denied" ? "cancelled" : "refused" };
  const subdomain = zendeskSubdomain(readStateExtra("zendesk", q.state ?? "", staff.id));
  if (!subdomain) return { ok: false, error: "expired" };
  if (!q.code) return { ok: false, error: "refused" };
  if (!zendeskAppReady()) return { ok: false, error: "not_ready" };
  let tokens: Record<string, unknown>;
  try {
    tokens = await zendeskTokenCall(subdomain, { grant_type: "authorization_code", code: q.code, redirect_uri: zendeskRedirectUri(origin),
      scope: ZENDESK_SCOPES.join(" "), refresh_token_expires_in: REFRESH_TTL, ...app() }, fetcher);
  } catch (err) {
    return { ok: false, error: err instanceof CrmError && err.status === 0 ? "unreachable" : "expired" };
  }
  const t = tokenFields(tokens);
  if (!t.accessToken || !t.refreshToken) return { ok: false, error: "refused" };
  // Only an admin can add the webhook, and Orkestra acts for the whole help desk: an agent's sign-in isn't enough.
  let me: { user?: { id?: number | null; role?: string; name?: string } };
  try {
    const res = await fetcher(`https://${subdomain}.zendesk.com/api/v2/users/me.json`, { headers: { Authorization: `Bearer ${t.accessToken}`, Accept: "application/json" }, signal: AbortSignal.timeout(10_000) });
    me = (await res.json().catch(() => ({}))) as typeof me;
  } catch {
    return { ok: false, error: "unreachable" };
  }
  if (!me.user?.id || me.user.role !== "admin") return { ok: false, error: "not_admin" };
  const creds: Creds = { subdomain, ...t };
  const { account, last4 } = describeCreds("zendesk", creds);
  try {
    await storeConnection(sql, "zendesk", creds, account, last4, staff.name, { external: subdomain });
  } catch (err) {
    if ((err as { code?: string }).code === "23505") return { ok: false, error: "elsewhere" };
    throw err;
  }
  // Add the webhook so new tickets and customer replies reach Orkestra without anyone copying an address.
  let webhook = false;
  try {
    const url = `${origin.replace(/\/+$/, "")}/api/v1/connectors/zendesk/webhook/${await webhookToken(sql, "zendesk")}`;
    const made = await zendeskApi(subdomain, t.accessToken, fetcher)<{ webhook: { id: string } }>("POST", "/api/v2/webhooks", {
      webhook: { name: "Orkestra", description: "New tickets and customer replies, for Orkestra's AI (added when your admin signed in; Disconnect in Orkestra's Developers → Connectors removes it).",
        endpoint: url, http_method: "POST", request_format: "json", status: "active", subscriptions: ZENDESK_EVENTS },
    });
    const secret = await zendeskApi(subdomain, t.accessToken, fetcher)<{ signing_secret: { secret: string } }>("GET", `/api/v2/webhooks/${encodeURIComponent(made.webhook.id)}/signing_secret`);
    await saveCreds(sql, { ...creds, webhookId: made.webhook.id, signingSecret: secret.signing_secret.secret });
    webhook = true;
  } catch (err) {
    await sql`insert into audit_log (tenant_id, kind, tool, summary, staff) values (${tenantId()}, 'action', 'crm_connector',
      ${`Zendesk · couldn't add the webhook automatically (${(err as Error).message.slice(0, 120)}) · add it in Zendesk by hand`}, ${staff.name})`;
  }
  return { ok: true, account, webhook };
}

/** A plain call to a Zendesk account with a bearer token (sign-in and disconnect). */
function zendeskApi(subdomain: string, accessToken: string, fetcher: Fetch) {
  return async <T>(method: string, path: string, body?: unknown): Promise<T> => {
    const res = await fetcher(`https://${subdomain}.zendesk.com${path}`, {
      method, headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(10_000),
    }).catch((err: Error) => { throw new CrmError(0, err.message); });
    if (!res.ok) throw new CrmError(res.status, `Zendesk ${method} ${path.split("?")[0]}: ${res.status}`);
    return (res.status === 204 ? null : await res.json().catch(() => null)) as T;
  };
}

async function saveCreds(sql: Sql, creds: Creds) {
  await sql`update crm_connectors set credentials = ${sealCreds(creds)} where tenant_id = ${tenantId()} and kind = 'zendesk'`;
}

/**
 * The bearer token for this client's Zendesk, renewed when it is about to end. Zendesk replaces the refresh token on
 * every renewal and the old one stops working, so the renewal happens inside a transaction that locks the connector's
 * row: a second call waits, then finds the new token already saved.
 */
export function zendeskBearer(sql: Sql, fetcher: Fetch = fetch): () => Promise<string> {
  return async () => {
    return await sql.begin(async (tx) => {
      const [row] = await tx<{ credentials: string | null }[]>`select credentials from crm_connectors where tenant_id = ${tenantId()} and kind = 'zendesk' for update`;
      const c = openCreds(row?.credentials ?? null);
      if (!c?.subdomain || !c.refreshToken) throw new CrmError(401, "Zendesk isn't signed in. Use Sign in again in Developers → Connectors.");
      if (c.accessToken && Number(c.accessUntil) > Date.now()) return c.accessToken;
      if (!zendeskAppReady()) throw new CrmError(401, "Sign in with Zendesk isn't set up on this Orkestra yet (ZENDESK_CLIENT_ID and ZENDESK_CLIENT_SECRET).");
      const j = await zendeskTokenCall(c.subdomain, { grant_type: "refresh_token", refresh_token: c.refreshToken, refresh_token_expires_in: REFRESH_TTL, ...app() }, fetcher);
      const t = tokenFields(j);
      if (!t.accessToken || !t.refreshToken) throw new CrmError(401, "Zendesk sign-in: no token");
      await tx`update crm_connectors set credentials = ${sealCreds({ ...c, ...t })} where tenant_id = ${tenantId()} and kind = 'zendesk'`;
      return t.accessToken;
    }) as string;
  };
}

/** On disconnect: remove Orkestra's webhook from Zendesk and revoke the sign-in (best effort; the stored details go either way). */
export async function forgetZendesk(sql: Sql, fetcher: Fetch = fetch): Promise<void> {
  const [row] = await sql<{ credentials: string | null }[]>`select credentials from crm_connectors where tenant_id = ${tenantId()} and kind = 'zendesk'`;
  const c = openCreds(row?.credentials ?? null);
  if (!c?.subdomain || !c.refreshToken) return;
  let token = "";
  try { token = await zendeskBearer(sql, fetcher)(); } catch { return; }
  const api = zendeskApi(c.subdomain, token, fetcher);
  if (c.webhookId) await api("DELETE", `/api/v2/webhooks/${encodeURIComponent(c.webhookId)}`).catch(() => {});
  await api("DELETE", "/api/v2/oauth/tokens/current.json").catch(() => {});
}

/** Zendesk's webhook signature: base64 HMAC-SHA256, with the webhook's signing secret, of timestamp + body; at most an hour old. */
export function verifyZendeskSignature(r: { body: string; signature: string | null; timestamp: string | null }, secret: string, now = Date.now()): boolean {
  if (!secret || !r.signature || !r.timestamp) return false;
  const at = Date.parse(r.timestamp);
  if (!Number.isFinite(at) || Math.abs(now - at) > 60 * 60_000) return false;
  const want = Buffer.from(createHmac("sha256", secret).update(r.timestamp + r.body, "utf8").digest("base64"));
  const given = Buffer.from(r.signature);
  return want.length === given.length && timingSafeEqual(want, given);
}

/** The signing secret of the webhook Orkestra added for this client (none when it was added by hand). */
export async function zendeskSigningSecret(sql: Sql): Promise<string | null> {
  const [row] = await sql<{ credentials: string | null }[]>`select credentials from crm_connectors where tenant_id = ${tenantId()} and kind = 'zendesk'`;
  return openCreds(row?.credentials ?? null)?.signingSecret || null;
}
