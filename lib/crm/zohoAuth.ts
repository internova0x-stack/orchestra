import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import type { Sql } from "../db.ts";
import { tenantId } from "../tenant.ts";
import { CrmError } from "./contract.ts";
import { ZOHO_DATA_CENTRES, zohoAdmin, type Fetch } from "./connectors.ts";
import { describeCreds, openCreds, type Creds } from "./credentials.ts";
import { storeConnection, webhookToken } from "./service.ts";
import type { ZohoProblem } from "./zohoMessages.ts";

// "Sign in with Zoho" (Tomi, Dec 5: Zoho Desk is the first helpdesk). The bank's admin presses Connect on the API page
// and signs in to Zoho in the same window; Zoho sends them back with a one-use code that Orkestra swaps for a refresh
// token, kept encrypted with the connector (lib/crm/credentials.ts). Orkestra is one app registered in Zoho's API
// console (server-based, with multi-DC on), its id and secret in ZOHO_CLIENT_ID / ZOHO_CLIENT_SECRET; each bank signs
// in to its own Zoho account. Zoho's documentation: https://www.zoho.com/accounts/protocol/oauth/web-server-applications.html
// and https://desk.zoho.com/DeskAPIDocument.

/** What Orkestra asks Zoho for: tickets (read, update, reply, comment, create), contacts, the organisation and its departments, and the webhook. */
export const ZOHO_SCOPES = ["Desk.tickets.ALL", "Desk.contacts.READ", "Desk.contacts.CREATE", "Desk.basic.READ", "Desk.webhooks.READ", "Desk.webhooks.CREATE", "Desk.webhooks.DELETE"];

/** Whether Orkestra's own Zoho app is set up (the button works). */
export const zohoAppReady = () => Boolean(process.env.ZOHO_CLIENT_ID?.trim() && process.env.ZOHO_CLIENT_SECRET?.trim());

/** Where Zoho sends the admin back: must be listed exactly in the app's Authorized Redirect URIs. */
export const zohoRedirectUri = (origin: string) => `${origin.replace(/\/+$/, "")}/api/admin/connectors/zoho/callback`;

const stateKey = () => createHash("sha256").update(`orchestra-zoho-state:${process.env.CREDENTIALS_KEY?.trim() || process.env.DATABASE_URL || "local"}`).digest();
const sign = (s: string) => createHmac("sha256", stateKey()).update(s).digest("base64url");

/** The signed state: which client and which signed-in person started it, valid for 10 minutes. */
export function zohoState(staffId: string, now = Date.now()): string {
  const body = Buffer.from(JSON.stringify({ t: tenantId(), s: staffId, e: now + 10 * 60_000, n: randomBytes(9).toString("base64url") })).toString("base64url");
  return `${body}.${sign(body)}`;
}

export function readZohoState(state: string, staffId: string, now = Date.now()): boolean {
  const [body, mac] = String(state ?? "").split(".");
  if (!body || !mac) return false;
  const a = Buffer.from(sign(body)), b = Buffer.from(mac);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return false;
  try {
    const p = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as { t: string; s: string; e: number };
    return p.t === tenantId() && p.s === staffId && p.e > now;
  } catch {
    return false;
  }
}

/** The address of Zoho's sign-in page. Zoho finds the admin's data centre itself and says which one on the way back. */
export function zohoSignInUrl(origin: string, staffId: string): string {
  const q = new URLSearchParams({
    response_type: "code", client_id: process.env.ZOHO_CLIENT_ID ?? "", scope: ZOHO_SCOPES.join(","), redirect_uri: zohoRedirectUri(origin),
    access_type: "offline", prompt: "consent", state: zohoState(staffId),
  });
  return `https://accounts.zoho.com/oauth/v2/auth?${q}`;
}

export type ZohoFinish = { ok: true; account: string; webhook: boolean } | { ok: false; error: ZohoProblem };

/**
 * Zoho sent the admin back. Check the state, swap the code for a refresh token at the admin's own data centre, find
 * the help desk's organisation and a department, keep it all encrypted and switch the connector live. Then try to
 * add Orkestra's webhook in Zoho Desk (it needs the Professional edition or above and the Webhook permission); when
 * that isn't possible, the API page shows where to add it by hand.
 */
export async function finishZohoSignIn(sql: Sql, q: { code?: string | null; state?: string | null; accountsServer?: string | null; error?: string | null },
  staff: { id: string; name: string }, origin: string, fetcher: Fetch = fetch): Promise<ZohoFinish> {
  if (q.error) return { ok: false, error: q.error === "access_denied" ? "cancelled" : "refused" };
  if (!readZohoState(q.state ?? "", staff.id)) return { ok: false, error: "expired" };
  const server = (q.accountsServer ?? "https://accounts.zoho.com").replace(/\/+$/, "");
  if (!ZOHO_DATA_CENTRES[server]) return { ok: false, error: "data_centre" };
  if (!q.code) return { ok: false, error: "refused" };
  if (!zohoAppReady()) return { ok: false, error: "not_ready" };
  const p = new URLSearchParams({ code: q.code, client_id: process.env.ZOHO_CLIENT_ID!, client_secret: process.env.ZOHO_CLIENT_SECRET!, redirect_uri: zohoRedirectUri(origin), grant_type: "authorization_code" });
  let refreshToken: string;
  try {
    const res = await fetcher(`${server}/oauth/v2/token?${p}`, { method: "POST", headers: { Accept: "application/json" }, signal: AbortSignal.timeout(10_000) });
    const j = (await res.json().catch(() => ({}))) as { refresh_token?: string; error?: string };
    if (!j.refresh_token) return { ok: false, error: j.error === "invalid_code" ? "expired" : "refused" };
    refreshToken = j.refresh_token;
  } catch {
    return { ok: false, error: "unreachable" };
  }
  const base = { accountsServer: server, clientId: process.env.ZOHO_CLIENT_ID!, clientSecret: process.env.ZOHO_CLIENT_SECRET!, refreshToken, orgId: "" };
  let creds: Creds;
  try {
    const orgs = await zohoAdmin(base, fetcher).organisations();
    const org = orgs.find((o) => o.isDefault) ?? orgs[0];
    if (!org) return { ok: false, error: "no_desk" };
    const admin = zohoAdmin({ ...base, orgId: String(org.id) }, fetcher);
    const depts = await admin.departments();
    const dept = depts.find((d) => d.isDefault && d.isEnabled !== false) ?? depts.find((d) => d.isEnabled !== false);
    creds = { accountsServer: server, refreshToken, orgId: String(org.id), departmentId: dept?.id ? String(dept.id) : "", sourceId: randomUUID(), portal: String(org.companyName || org.portalName || "Zoho Desk").slice(0, 80) };
  } catch (err) {
    const status = err instanceof CrmError ? err.status : 0;
    return { ok: false, error: status === 401 || status === 403 ? "not_admin" : "unreachable" };
  }
  const { account, last4 } = describeCreds("zoho", creds);
  await storeConnection(sql, "zoho", creds, account, last4, staff.name);
  // Add the webhook so new tickets reach Orkestra without anyone copying an address.
  let webhook = false;
  try {
    const url = `${origin.replace(/\/+$/, "")}/api/v1/connectors/zoho/webhook/${await webhookToken(sql, "zoho")}`;
    const id = await zohoAdmin({ ...base, orgId: creds.orgId, sourceId: creds.sourceId }, fetcher).createWebhook(url);
    creds.webhookId = String(id);
    await storeConnection(sql, "zoho", creds, account, last4, staff.name, { quiet: true });
    webhook = true;
  } catch (err) {
    await sql`insert into audit_log (tenant_id, kind, tool, summary, staff) values (${tenantId()}, 'action', 'crm_connector',
      ${`Zoho Desk · couldn't add the webhook automatically (${(err as Error).message.slice(0, 120)}) · add it in Zoho Desk by hand`}, ${staff.name})`;
  }
  return { ok: true, account, webhook };
}

/** On disconnect: remove Orkestra's webhook from Zoho Desk and revoke the refresh token (best effort; the stored details go either way). */
export async function forgetZoho(sealed: string | null, fetcher: Fetch = fetch): Promise<void> {
  const c = openCreds(sealed);
  if (!c?.refreshToken || !ZOHO_DATA_CENTRES[c.accountsServer]) return;
  const cfg = { accountsServer: c.accountsServer, clientId: process.env.ZOHO_CLIENT_ID ?? "", clientSecret: process.env.ZOHO_CLIENT_SECRET ?? "", refreshToken: c.refreshToken, orgId: c.orgId };
  if (c.webhookId) await zohoAdmin(cfg, fetcher).deleteWebhook(c.webhookId).catch(() => {});
  await fetcher(`${c.accountsServer}/oauth/v2/token/revoke?${new URLSearchParams({ token: c.refreshToken })}`, { method: "POST", signal: AbortSignal.timeout(10_000) }).catch(() => {});
}
