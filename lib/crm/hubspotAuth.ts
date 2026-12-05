import { createHmac, timingSafeEqual } from "node:crypto";
import type { Sql } from "../db.ts";
import { acrossClients, tenantId } from "../tenant.ts";
import { CrmError } from "./contract.ts";
import { hubspot, hubspotTokenCall, type Fetch } from "./connectors.ts";
import { describeCreds, openCreds, type Creds } from "./credentials.ts";
import { storeConnection } from "./service.ts";
import { readState, signState } from "./oauthState.ts";
import type { HubSpotProblem } from "./signInMessages.ts";

// "Sign in with HubSpot" (Tomi, Dec 5: HubSpot is the second helpdesk). HubSpot stopped new private apps on Oct 26,
// 2026, and an app used by several HubSpot accounts must use OAuth, so Orkestra is one app on HubSpot's developer
// platform (its project is in integrations/hubspot-app/, uploaded with the HubSpot CLI), its id and secret in
// HUBSPOT_CLIENT_ID / HUBSPOT_CLIENT_SECRET. The bank's admin (a Super Admin in HubSpot) presses Connect, chooses their
// HubSpot account and allows Orkestra; the code comes back here and becomes a refresh token, kept encrypted. The app's
// webhook subscription (new tickets) is part of the app itself: one address for every account, signed with the app's
// secret (verifyHubSpotSignature), naming the account (portalId) that finds the client. Until it is listed in HubSpot's
// Marketplace, the app can be installed in up to 25 HubSpot accounts. Documentation:
// https://developers.hubspot.com/docs/apps/developer-platform/build-apps/authentication/oauth/working-with-oauth.md

/** What Orkestra asks for: read and update tickets (and add notes to them), read contacts, read the emails on a ticket. Keep in step with the app's requiredScopes. */
export const HUBSPOT_SCOPES = ["oauth", "crm.objects.tickets.read", "crm.objects.tickets.write", "crm.objects.contacts.read", "sales-email-read"];

export const hubspotAppReady = () => Boolean(process.env.HUBSPOT_CLIENT_ID?.trim() && process.env.HUBSPOT_CLIENT_SECRET?.trim());

/** Where HubSpot sends the admin back: one of the app's redirectUrls (integrations/hubspot-app). */
export const hubspotRedirectUri = (origin: string) => `${origin.replace(/\/+$/, "")}/api/admin/connectors/hubspot/callback`;

export function hubspotSignInUrl(origin: string, staffId: string): string {
  const q = new URLSearchParams({ client_id: process.env.HUBSPOT_CLIENT_ID ?? "", scope: HUBSPOT_SCOPES.join(" "), redirect_uri: hubspotRedirectUri(origin), state: signState("hubspot", staffId) });
  return `https://app.hubspot.com/oauth/authorize?${q}`;
}

export type HubSpotFinish = { ok: true; account: string } | { ok: false; error: HubSpotProblem };

/** HubSpot sent the admin back: check the state, swap the code, check tickets can be read, keep it encrypted, go live. */
export async function finishHubSpotSignIn(sql: Sql, q: { code?: string | null; state?: string | null; error?: string | null },
  staff: { id: string; name: string }, origin: string, fetcher: Fetch = fetch): Promise<HubSpotFinish> {
  if (q.error) return { ok: false, error: q.error === "access_denied" ? "cancelled" : "refused" };
  if (!readState("hubspot", q.state ?? "", staff.id)) return { ok: false, error: "expired" };
  if (!q.code) return { ok: false, error: "refused" };
  if (!hubspotAppReady()) return { ok: false, error: "not_ready" };
  const app = { client_id: process.env.HUBSPOT_CLIENT_ID!, client_secret: process.env.HUBSPOT_CLIENT_SECRET! };
  let tokens: Record<string, unknown>;
  try {
    tokens = await hubspotTokenCall({ grant_type: "authorization_code", code: q.code, redirect_uri: hubspotRedirectUri(origin), ...app }, fetcher);
  } catch (err) {
    return { ok: false, error: err instanceof CrmError && err.status === 0 ? "unreachable" : "expired" };
  }
  const refreshToken = String(tokens.refresh_token ?? "");
  const hubId = String(tokens.hub_id ?? "");
  if (!refreshToken || !hubId) return { ok: false, error: "refused" };
  // The account's web address, for the API page (best effort).
  let hubDomain = "";
  try {
    const info = await hubspotTokenCall({ ...app, token_type_hint: "refresh_token", refresh_token: refreshToken }, fetcher, "/oauth/v3/token/introspect");
    hubDomain = String(info.hub_domain ?? "").slice(0, 80);
  } catch { /* the account id is enough */ }
  const creds: Creds = { refreshToken, hubId, hubDomain };
  // Check tickets can be read before switching it on.
  try {
    await hubspot({ refreshToken, clientId: app.client_id, clientSecret: app.client_secret }, fetcher).ping();
  } catch (err) {
    return { ok: false, error: err instanceof CrmError && (err.status === 401 || err.status === 403) ? "no_tickets" : "unreachable" };
  }
  const { account, last4 } = describeCreds("hubspot", creds);
  try {
    await storeConnection(sql, "hubspot", creds, account, last4, staff.name, { external: hubId });
  } catch (err) {
    if ((err as { code?: string }).code === "23505") return { ok: false, error: "elsewhere" };
    throw err;
  }
  return { ok: true, account };
}

/** On disconnect: delete the refresh token at HubSpot (best effort). The app stays installed until their admin uninstalls it. */
export async function forgetHubSpot(sealed: string | null, fetcher: Fetch = fetch): Promise<void> {
  const c = openCreds(sealed);
  if (!c?.refreshToken) return;
  await fetcher(`https://api.hubapi.com/oauth/v1/refresh-tokens/${encodeURIComponent(c.refreshToken)}`, { method: "DELETE", signal: AbortSignal.timeout(10_000) }).catch(() => {});
}

// ---------------------------------------------------------------- the app's webhook

const DECODE: Record<string, string> = { "%3A": ":", "%2F": "/", "%3F": "?", "%40": "@", "%21": "!", "%24": "$", "%27": "'", "%28": "(", "%29": ")", "%2A": "*", "%2C": ",", "%3B": ";" };

/**
 * HubSpot's v3 request signature: base64 HMAC-SHA256, with the app's secret, of method + URI + body + timestamp, the
 * URI's query decoded for the characters HubSpot lists; older than five minutes is refused. Several URIs may be given
 * (the address as this server saw it, and as the public address), since HubSpot signs the address it called.
 */
export function verifyHubSpotSignature(r: { method: string; uris: string[]; body: string; signature: string | null; timestamp: string | null }, secret: string, now = Date.now()): boolean {
  if (!secret || !r.signature || !r.timestamp) return false;
  const ts = Number(r.timestamp);
  if (!Number.isFinite(ts) || now - ts > 5 * 60_000 || ts - now > 5 * 60_000) return false;
  const given = Buffer.from(r.signature);
  return r.uris.some((u) => {
    const [base, ...rest] = u.split("#")[0].split("?");
    const uri = rest.length ? `${base}?${rest.join("?").replace(/%3A|%2F|%3F|%40|%21|%24|%27|%28|%29|%2A|%2C|%3B/gi, (m) => DECODE[m.toUpperCase()])}` : base;
    const want = Buffer.from(createHmac("sha256", secret).update(`${r.method.toUpperCase()}${uri}${r.body}${r.timestamp}`, "utf8").digest("base64"));
    return want.length === given.length && timingSafeEqual(want, given);
  });
}

/** The client a HubSpot account belongs to: the one that signed in with it and is live (looks across clients). */
async function clientForPortalAcross(sql: Sql, portalId: string): Promise<string | null> {
  const [row] = await sql<{ tenant_id: string }[]>`select tenant_id from crm_connectors where kind = 'hubspot' and external_account = ${portalId} and mode = 'live'
    and not exists (select 1 from tenants t where t.id = crm_connectors.tenant_id and (t.checks in ('pending', 'rejected') or t.sample_data))`;
  return row?.tenant_id ?? null;
}
export const clientForPortal: typeof clientForPortalAcross = (...a) => acrossClients(() => clientForPortalAcross(...a));

/** A ticket Orkestra itself opened (data entry): the helpdesk reports it as new, but it isn't news. */
export async function ownTicket(sql: Sql, ticketId: string, kind: "hubspot" | "zendesk" = "hubspot"): Promise<boolean> {
  const [r] = await sql`select 1 from crm_records where tenant_id = ${tenantId()} and kind = ${kind} and (ticket_id = ${ticketId} or (ticket_id = 'pending' and created_at > now() - interval '2 minutes'))`;
  return Boolean(r);
}
