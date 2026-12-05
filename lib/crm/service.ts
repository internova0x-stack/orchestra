import type { Sql } from "../db.ts";
import { ingestInteraction, type Classifier, type ListenState } from "../listen.ts";
import { CRM_KINDS, CRM_NAME, type CrmConnector, type CrmKind, type WriteBack } from "./contract.ts";
import { ENV_NEEDED, freshdesk, fromEnv, hubspot, salesforce, zendesk, zoho } from "./connectors.ts";
import { sandboxFetch } from "./sandbox.ts";
import { cleanCreds, connectorFor, describeCreds, newWebhookToken, openCreds, sealCreds, type Creds } from "./credentials.ts";
import { timingSafeEqual } from "node:crypto";
import { tenantId, useTenant, acrossClients } from "../tenant.ts";

// Running the connectors: which one is on (off, sandbox or live), the team → group mapping, and the flow from the
// helpdesk's webhook to listen mode and back: read the ticket, analyse it, write the result into the ticket.

export type CrmMode = "off" | "sandbox" | "live";

export interface ConnectorSettings {
  kind: CrmKind;
  mode: CrmMode;
  /** Write tags, priority, the team's group and an internal note back into the ticket. */
  write_back: boolean;
  /** Data entry: open a ticket recording each conversation Orkestra handles, and add its outcome. */
  data_entry: boolean;
  /** Orkestra's team name → the helpdesk's group, queue or owner id. */
  groups: Record<string, string>;
  updated_by: string | null;
  updated_at: string | null;
  last_received_at: string | null;
  last_ok_at: string | null;
  last_error: string | null;
  last_error_status: number | null;
  last_error_at: string | null;
  /** The last 20 calls to the CRM: true for success. */
  recent: boolean[];
  /** The connected account and the end of its secret (never the secret itself). */
  account: string | null;
  secret_last4: string | null;
  connected_by: string | null;
  connected_at: string | null;
}

/** What the API page shows for a connector: needs attention (and why), active, or off. */
export function healthOf(c: ConnectorSettings & { envReady: boolean }): { state: "attention" | "active" | "off" | "demo"; label: string | null; fix: "setup" | "reconnect" | "errors" | null; failures: number } {
  const failures = c.recent.filter((x) => !x).length;
  if (c.mode === "off") return { state: "off", label: null, fix: null, failures };
  if (c.mode === "live" && !c.envReady) return { state: "attention", label: "Credentials missing", fix: "setup", failures };
  const failing = c.last_error_at && (!c.last_ok_at || new Date(c.last_error_at) > new Date(c.last_ok_at));
  if (failing && (c.last_error_status === 401 || c.last_error_status === 403)) return { state: "attention", label: "Sign-in failed", fix: "reconnect", failures };
  if (failing) return { state: "attention", label: c.last_error_status === 0 ? "Can't reach it" : "Write-back failing", fix: c.last_error_status === 0 ? "reconnect" : "errors", failures };
  // A demo is a pretend helpdesk: never counted as Active.
  return { state: c.mode === "sandbox" ? "demo" : "active", label: null, fix: null, failures };
}

/** Record one call to the CRM for the API page's health (never throws). */
export async function noteHealth(sql: Sql, kind: CrmKind, ok: boolean, err?: { message: string; status?: number }) {
  try {
    await sql`insert into crm_connectors (tenant_id, kind) values (${tenantId()}, ${kind}) on conflict (tenant_id, kind) do nothing`;
    if (ok) await sql`update crm_connectors set last_ok_at = clock_timestamp(), recent = (jsonb_build_array(true) || recent) - 20 where tenant_id = ${tenantId()} and kind = ${kind}`;
    else await sql`update crm_connectors set last_error = ${(err?.message ?? "").slice(0, 300)}, last_error_status = ${err?.status ?? null}, last_error_at = clock_timestamp(),
      recent = (jsonb_build_array(false) || recent) - 20 where tenant_id = ${tenantId()} and kind = ${kind}`;
  } catch (e) {
    console.error("connector health", e);
  }
}

const DEFAULTS = (kind: CrmKind): ConnectorSettings => ({ kind, mode: "off", write_back: true, data_entry: false, groups: {}, updated_by: null, updated_at: null,
  last_received_at: null, last_ok_at: null, last_error: null, last_error_status: null, last_error_at: null, recent: [],
  account: null, secret_last4: null, connected_by: null, connected_at: null });

/**
 * Every connector's settings. `envReady` means live credentials exist: the ones a bank typed on the API page
 * (encrypted in the table) or, for the Orkestra team's own test accounts, Vercel's environment variables.
 */
export async function connectorSettings(sql: Sql): Promise<(ConnectorSettings & { name: string; envReady: boolean; envNeeded: string[]; fromTeam: boolean })[]> {
  const rows = await sql<(ConnectorSettings & { has_creds: boolean })[]>`select kind, mode, write_back, data_entry, groups, updated_by, updated_at,
    last_received_at, last_ok_at, last_error, last_error_status, last_error_at, recent, account, secret_last4, connected_by, connected_at,
    credentials is not null as has_creds from crm_connectors where tenant_id = ${tenantId()}`;
  return CRM_KINDS.map((k) => {
    const { has_creds, ...row } = rows.find((r) => r.kind === k) ?? { has_creds: false };
    const team = Boolean(fromEnv(k));
    return { ...DEFAULTS(k), ...row, name: CRM_NAME[k], envNeeded: ENV_NEEDED[k], envReady: has_creds || team, fromTeam: !has_creds && team };
  });
}

/** The sealed details a client connected (never sent to the browser). */
export async function storedCreds(sql: Sql, kind: CrmKind): Promise<string | null> {
  const [row] = await sql<{ credentials: string | null }[]>`select credentials from crm_connectors where tenant_id = ${tenantId()} and kind = ${kind}`;
  return row?.credentials ?? null;
}

/** The live connector: the bank's own details from the table, or the Orkestra team's from Vercel. */
async function liveConnector(sql: Sql, kind: CrmKind): Promise<CrmConnector | null> {
  const [row] = await sql<{ credentials: string | null }[]>`select credentials from crm_connectors where tenant_id = ${tenantId()} and kind = ${kind}`;
  const creds = openCreds(row?.credentials ?? null);
  if (kind === "zendesk" && creds?.refreshToken) {
    // Signed in with Zendesk: the token is renewed (and the new one saved) through the database, one renewal at a time.
    const { zendeskBearer } = await import("./zendeskAuth.ts");
    return zendesk({ subdomain: creds.subdomain, bearer: zendeskBearer(sql) });
  }
  return creds ? connectorFor(kind, creds) : fromEnv(kind);
}

/**
 * Connect a bank's own helpdesk: tidy what was typed, try it with the product (a cheap read), and only then keep
 * it, encrypted, switch the connector live and make its webhook address. The details never come back out.
 */
export async function connectWithCredentials(sql: Sql, kind: CrmKind, input: Record<string, unknown>, by: string, fetcher: typeof fetch = fetch) {
  // Zoho Desk is connected by signing in with Zoho (lib/crm/zohoAuth.ts), never by typing details.
  if (kind === "zoho") return { ok: false as const, error: "Use Sign in with Zoho to connect Zoho Desk." };
  if (kind === "hubspot") return { ok: false as const, error: "Use Sign in with HubSpot to connect HubSpot." };
  if (kind === "zendesk") return { ok: false as const, error: "Use Sign in with Zendesk to connect Zendesk." };
  const clean = cleanCreds(kind, input);
  if (!clean.ok) return { ok: false as const, error: clean.error };
  try {
    await connectorFor(kind, clean.creds, fetcher).ping();
  } catch (err) {
    const status = (err as { status?: number }).status;
    return { ok: false as const, error: status === 401 || status === 403
      ? `${CRM_NAME[kind]} turned these details down. Check the key or token was copied in full.`
      : status === 404 ? `${CRM_NAME[kind]} couldn't find that address. Check it's your account's address.`
      : `Couldn't reach ${CRM_NAME[kind]} with that address. Check it and try again.` };
  }
  const { account, last4 } = describeCreds(kind, clean.creds);
  await storeConnection(sql, kind, clean.creds, account, last4, by);
  return { ok: true as const, account };
}

/** Keep a connector's checked details, encrypted, switch it live and make its webhook address (typed details or a sign-in). */
export async function storeConnection(sql: Sql, kind: CrmKind, creds: Creds, account: string, last4: string, by: string, opts: { quiet?: boolean; external?: string } = {}) {
  await sql`insert into crm_connectors (tenant_id, kind) values (${tenantId()}, ${kind}) on conflict (tenant_id, kind) do nothing`;
  // The product's own account id (a HubSpot portal), unique across clients: the index refuses a second client.
  if (opts.external) await sql`update crm_connectors set external_account = ${opts.external} where tenant_id = ${tenantId()} and kind = ${kind}`;
  if (opts.quiet) {
    await sql`update crm_connectors set credentials = ${sealCreds(creds)} where tenant_id = ${tenantId()} and kind = ${kind}`;
    return;
  }
  await sql`update crm_connectors set credentials = ${sealCreds(creds)}, account = ${account}, secret_last4 = ${last4}, mode = 'live',
    connected_by = ${by}, connected_at = now(), updated_by = ${by}, updated_at = now(), webhook_token = coalesce(webhook_token, ${newWebhookToken()}),
    last_error = null, last_error_status = null, last_error_at = null, last_received_at = null, recent = '[]'
    where tenant_id = ${tenantId()} and kind = ${kind}`;
  await noteHealth(sql, kind, true);
  await sql`insert into audit_log (tenant_id, kind, tool, summary, staff) values (${tenantId()}, 'action', 'crm_connector', ${`${CRM_NAME[kind]} · connected to ${account} · details checked and stored encrypted`}, ${by})`;
}

/** Disconnect: off, and the bank's details are forgotten (connecting again asks for them). */
export async function disconnect(sql: Sql, kind: CrmKind, by: string, fetcher: typeof fetch = fetch) {
  if (kind === "zoho") {
    // Take Orkestra's webhook out of Zoho Desk and revoke the sign-in, before the details are forgotten.
    const [row] = await sql<{ credentials: string | null }[]>`select credentials from crm_connectors where tenant_id = ${tenantId()} and kind = 'zoho'`;
    const { forgetZoho } = await import("./zohoAuth.ts");
    await forgetZoho(row?.credentials ?? null, fetcher);
  }
  if (kind === "hubspot") {
    // Delete the refresh token at HubSpot (the app stays installed until the account's admin uninstalls it there).
    const { forgetHubSpot } = await import("./hubspotAuth.ts");
    await forgetHubSpot(await storedCreds(sql, "hubspot"), fetcher);
  }
  if (kind === "zendesk") {
    // Take Orkestra's webhook out of Zendesk and revoke the sign-in, before the details are forgotten.
    const { forgetZendesk } = await import("./zendeskAuth.ts");
    await forgetZendesk(sql, fetcher);
  }
  await sql`update crm_connectors set mode = 'off', credentials = null, account = null, secret_last4 = null, external_account = null, updated_by = ${by}, updated_at = now() where tenant_id = ${tenantId()} and kind = ${kind}`;
  await sql`insert into audit_log (tenant_id, kind, tool, summary, staff) values (${tenantId()}, 'action', 'crm_connector', ${`${CRM_NAME[kind]} · disconnected · stored details removed`}, ${by})`;
  return { ok: true as const };
}

/** The connector's webhook token, made on first use (the secret part of the address a helpdesk calls). */
export async function webhookToken(sql: Sql, kind: CrmKind): Promise<string> {
  await sql`insert into crm_connectors (tenant_id, kind) values (${tenantId()}, ${kind}) on conflict (tenant_id, kind) do nothing`;
  const [row] = await sql<{ webhook_token: string }[]>`
    update crm_connectors set webhook_token = coalesce(webhook_token, ${newWebhookToken()}) where tenant_id = ${tenantId()} and kind = ${kind} returning webhook_token`;
  return row.webhook_token;
}

/** Whether a webhook call carries this connector's token (compared in constant time). */
async function webhookTokenOkAcross(sql: Sql, kind: CrmKind, token: string): Promise<boolean> {
  if (!token) return false;
  // Across clients: the token in the address is how a helpdesk's call finds its client.
  const [row] = await sql<{ webhook_token: string | null; tenant_id: string }[]>`select webhook_token, tenant_id from crm_connectors where kind = ${kind} and webhook_token = ${token}
    and not exists (select 1 from tenants t where t.id = crm_connectors.tenant_id and (t.checks in ('pending', 'rejected') or t.sample_data))`; // not before a signed-up company is approved
  if (!row?.webhook_token) return false;
  const a = Buffer.from(row.webhook_token), b = Buffer.from(token);
  const ok = a.length === b.length && timingSafeEqual(a, b);
  if (ok) useTenant(row.tenant_id, "connector webhook");
  return ok;
}

export async function saveConnector(sql: Sql, kind: CrmKind, s: Partial<Pick<ConnectorSettings, "mode" | "write_back" | "data_entry" | "groups">>, by: string) {
  const cur = (await connectorSettings(sql)).find((c) => c.kind === kind)!;
  const next = { ...cur, ...s };
  if (next.mode === "live" && !cur.envReady) return { ok: false as const, error: `Connect your ${CRM_NAME[kind]} account first.` };
  const groups = Object.fromEntries(Object.entries(next.groups ?? {}).map(([t, g]) => [String(t).trim().slice(0, 80), String(g).trim().slice(0, 80)]).filter(([t, g]) => t && g));
  await sql`insert into crm_connectors (tenant_id, kind, mode, write_back, data_entry, groups, updated_by, updated_at)
    values (${tenantId()}, ${kind}, ${next.mode}, ${next.write_back}, ${next.data_entry}, ${sql.json(groups)}, ${by}, now())
    on conflict (tenant_id, kind) do update set mode = excluded.mode, write_back = excluded.write_back, data_entry = excluded.data_entry,
      groups = excluded.groups, updated_by = excluded.updated_by, updated_at = excluded.updated_at`;
  await sql`insert into audit_log (tenant_id, kind, tool, summary, staff) values (${tenantId()}, 'rule', 'crm_connector', ${`${CRM_NAME[kind]} connector · ${next.mode}${next.write_back ? " · write-back on" : ""}${next.data_entry ? " · data entry on" : ""}`}, ${by})`;
  return { ok: true as const };
}

/** The connector to use for a kind right now: the sandbox stand-in, the live account, or none. */
export async function connector(sql: Sql, kind: CrmKind): Promise<{ conn: CrmConnector; settings: ConnectorSettings } | null> {
  const settings = (await connectorSettings(sql)).find((c) => c.kind === kind)!;
  if (settings.mode === "off") return null;
  if (settings.mode === "live") {
    const conn = await liveConnector(sql, kind);
    return conn ? { conn, settings } : null;
  }
  const f = sandboxFetch(sql, kind);
  const conn = kind === "zoho" ? zoho({ accountsServer: "https://accounts.zoho.com", clientId: "sandbox", clientSecret: "sandbox", refreshToken: "sandbox", orgId: "sandbox", departmentId: "sandbox-dept" }, f)
    : kind === "zendesk" ? zendesk({ subdomain: "sandbox", email: "sandbox@example.com", token: "sandbox" }, f)
    : kind === "freshdesk" ? freshdesk({ domain: "sandbox", apiKey: "sandbox" }, f)
    : kind === "salesforce" ? salesforce({ instanceUrl: "https://sandbox.my.salesforce.com", clientId: "sandbox", clientSecret: "sandbox" }, f)
    : hubspot({ accessToken: "sandbox" }, f);
  return { conn, settings };
}

const slug = (s: string) => s.toLowerCase().replace(/\(.*?\)/g, "").replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");

/** What Orkestra writes into the ticket: tags, priority, the team's group and an internal note for the agent. */
export function writeBackFor(a: NonNullable<ListenState["analysis"]>, groups: Record<string, string>, consoleUrl: string | null): WriteBack {
  const note = [
    `Orkestra (AI) · ${a.category} · ${a.urgency}${a.fraud_signal ? " · FRAUD SIGNAL" : ""} · routed to ${a.team}`,
    `Summary: ${a.summary}`,
    `Wants: ${a.wants} · sentiment: ${a.sentiment}`,
    ...(a.findings.length ? ["In the bank's records:", ...a.findings.map((f) => `- ${f}`)] : []),
    ...(a.draft ? ["", "Suggested reply (edit before sending):", a.draft] : []),
    ...(consoleUrl ? ["", `Open in Orkestra: ${consoleUrl}`] : []),
    "Customer matched by contact details only: not identity-verified.",
  ].join("\n");
  return {
    tags: ["ai-agent", `ai_${slug(a.category)}`, `ai_${a.urgency}`, ...(a.fraud_signal ? ["ai_fraud_signal"] : [])],
    priority: a.urgency as WriteBack["priority"],
    groupId: groups[a.team] ?? null,
    note,
  };
}

export type WebhookOutcome =
  | { ok: true; conversation_id: string; analysed: boolean; written_back: boolean; error?: string }
  | { ok: false; error: string; message: string; status: number };

/** The helpdesk says a ticket was created or a customer replied: read it, analyse it, write the result back. */
export async function handleCrmWebhook(sql: Sql, kind: CrmKind, body: unknown, opts: { consoleBase?: string | null; classify?: Classifier; draft?: boolean } = {}): Promise<WebhookOutcome> {
  const c = await connector(sql, kind);
  if (!c) {
    const on = (await connectorSettings(sql)).find((x) => x.kind === kind)!.mode !== "off";
    return { ok: false, error: "not_connected", message: on ? `${CRM_NAME[kind]}'s stored details can't be used. Use Replace details in Developers → Connectors.` : `The ${CRM_NAME[kind]} connector is off. Connect it on the API page.`, status: 409 };
  }
  const id = c.conn.ticketIdFrom(body);
  if (!id) return { ok: false, error: "bad_request", message: "No ticket id in the webhook body.", status: 400 };
  await sql`update crm_connectors set last_received_at = now() where tenant_id = ${tenantId()} and kind = ${kind}`;
  let ticket;
  try {
    ticket = await c.conn.fetchTicket(id);
    await noteHealth(sql, kind, true);
  } catch (err) {
    await noteHealth(sql, kind, false, { message: (err as Error).message, status: (err as { status?: number }).status });
    return { ok: false, error: "crm_unavailable", message: `Couldn't read the ticket from ${CRM_NAME[kind]}: ${(err as Error).message}`, status: 502 };
  }
  if (!ticket) return { ok: false, error: "not_found", message: "The ticket wasn't found.", status: 404 };
  const out = await ingestInteraction(sql, ticket, { classify: opts.classify, draft: opts.draft });
  if (!out.ok) return { ok: false, error: out.error, message: out.message, status: 409 };
  if (!out.analysis || !c.settings.write_back) return { ok: true, conversation_id: out.conversation_id, analysed: Boolean(out.analysis), written_back: false };
  const w = writeBackFor(out.analysis, c.settings.groups, opts.consoleBase ? `${opts.consoleBase}/messages?c=${out.conversation_id}` : null);
  try {
    await c.conn.writeBack(id, w);
  } catch (err) {
    const msg = (err as Error).message;
    await noteHealth(sql, kind, false, { message: msg, status: (err as { status?: number }).status });
    await sql`update conversations set listen = listen || ${sql.json({ writeback: { ok: false, error: msg.slice(0, 300), at: new Date().toISOString() } } as never)} where tenant_id = ${tenantId()} and id = ${out.conversation_id}`;
    await sql`insert into audit_log (tenant_id, conversation_id, tool_use_id, kind, tool, summary) values (${tenantId()}, ${out.conversation_id}, ${`crm-${Date.now()}`}, 'error', 'crm_write_back', ${`${CRM_NAME[kind]} ${id} · write-back failed: ${msg.slice(0, 160)}`})`;
    return { ok: true, conversation_id: out.conversation_id, analysed: true, written_back: false, error: msg };
  }
  await noteHealth(sql, kind, true);
  await sql`update conversations set listen = listen || ${sql.json({ writeback: { ok: true, at: new Date().toISOString(), tags: w.tags, priority: w.priority, group: w.groupId } } as never)} where tenant_id = ${tenantId()} and id = ${out.conversation_id}`;
  await sql`insert into audit_log (tenant_id, conversation_id, tool_use_id, kind, tool, summary)
    values (${tenantId()}, ${out.conversation_id}, ${`crm-${Date.now()}`}, 'action', 'crm_write_back',
            ${`${CRM_NAME[kind]} ${id} · tagged ${w.tags.join(", ")} · priority ${w.priority}${w.groupId ? ` · group ${w.groupId}` : ""} · internal note added`})`;
  return { ok: true, conversation_id: out.conversation_id, analysed: true, written_back: true };
}

/** The sandbox's record of what Orkestra wrote into each stand-in CRM (newest first). */
export async function sandboxCalls(sql: Sql, kind: CrmKind) {
  return sql<{ id: number; method: string; path: string; body: unknown; at: string }[]>`
    select id, method, path, body, at from crm_sandbox_calls where tenant_id = ${tenantId()} and kind = ${kind} order by id desc limit 20`;
}

/** "Reconnect": check the credentials with a cheap read, and record the result. */
export async function checkConnection(sql: Sql, kind: CrmKind): Promise<{ ok: boolean; error?: string }> {
  const c = await connector(sql, kind);
  if (!c) return { ok: false, error: "The connector is off, or its credentials aren't set." };
  try {
    await c.conn.ping();
    await noteHealth(sql, kind, true);
    await sql`insert into audit_log (tenant_id, kind, tool, summary) values (${tenantId()}, 'action', 'crm_connector', ${`${CRM_NAME[kind]} · connection checked · working`})`;
    return { ok: true };
  } catch (err) {
    const status = (err as { status?: number }).status;
    await noteHealth(sql, kind, false, { message: (err as Error).message, status });
    return { ok: false, error: status === 401 || status === 403 ? `${CRM_NAME[kind]} refused the stored details. Use Replace details in Developers → Connectors with a new ${CRM_NAME[kind]} token or key.` : `Couldn't reach ${CRM_NAME[kind]}: ${(err as Error).message.slice(0, 160)}` };
  }
}

/** The connector's recent activity for the API page: write-backs, data entry, checks and failures. */
export async function connectorActivity(sql: Sql, kind: CrmKind) {
  return sql<{ id: number; kind: string; summary: string; created_at: string }[]>`
    select id, kind, summary, created_at from audit_log
    where tenant_id = ${tenantId()} and tool in ('crm_write_back', 'crm_data_entry', 'crm_connector') and summary like ${CRM_NAME[kind] + "%"}
    order by id desc limit 8`;
}

/** Across all clients (lib/tenant.ts acrossClients): webhookTokenOk is how a request's client is found, or sets the database up. */
export const webhookTokenOk: typeof webhookTokenOkAcross = (...a) => acrossClients(() => webhookTokenOkAcross(...a));
