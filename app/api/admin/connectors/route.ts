import { requirePermission } from "@/lib/auth.ts";
import { db } from "@/lib/db.ts";
import { ensureSeeded } from "@/lib/seed.ts";
import { requireApiAdmin } from "@/lib/api/admin.ts";
import { offered, type CrmKind } from "@/lib/crm/contract.ts";
import { checkConnection, connectWithCredentials, connectorActivity, connectorSettings, disconnect, handleCrmWebhook, healthOf, sandboxCalls, saveConnector, storedCreds, webhookToken, type CrmMode } from "@/lib/crm/service.ts";
import { FIELDS, openCreds } from "@/lib/crm/credentials.ts";
import { zohoAppReady } from "@/lib/crm/zohoAuth.ts";
import { hubspotAppReady } from "@/lib/crm/hubspotAuth.ts";
import { zendeskAppReady } from "@/lib/crm/zendeskAuth.ts";
import { can } from "@/lib/auth.ts";
import { SAMPLE_WEBHOOK } from "@/lib/crm/sandbox.ts";
import { tenantId, tenantRequest } from "@/lib/tenant.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** The helpdesk connectors offered to clients (Zoho Desk for now): settings, whether their credentials are set, and the sandbox's recent writes. */
async function handleGET(req: Request) {
  if (!process.env.DATABASE_URL) return Response.json({ connectors: [] }, { status: 503 });
  const sql = db();
  const viewer = await requirePermission(sql, req, "api_view");
  if (viewer instanceof Response) return viewer;
  await ensureSeeded(sql);
  const list = (await connectorSettings(sql)).filter((c) => offered(c.kind));
  const week = await sql<{ source: string; n: number }[]>`
    select listen->>'source' as source, count(*)::int as n from conversations where tenant_id = ${tenantId()} and listen is not null and created_at > now() - interval '7 days' group by 1`;
  // The webhook address carries a secret: only people who manage the API page see it.
  const manager = can(viewer.role, "api_manage");
  const connectors = await Promise.all(list.map(async (c) => ({
    ...c, health: healthOf(c), sample: SAMPLE_WEBHOOK[c.kind], activity: await connectorActivity(sql, c.kind), fields: FIELDS[c.kind],
    webhookPath: manager && c.mode !== "off" ? `/api/v1/connectors/${c.kind}/webhook/${await webhookToken(sql, c.kind)}` : null,
    ticketsWeek: week.find((w) => w.source === c.kind)?.n ?? 0,
    writes: c.mode === "sandbox" ? await sandboxCalls(sql, c.kind) : [],
    // Zoho Desk: connected by signing in with Zoho; whether Orkestra's app is set up, and whether the webhook was added for them.
    signIn: c.kind === "zoho" ? { ready: zohoAppReady(), autoHook: c.mode === "live" && Boolean(openCreds(await storedCreds(sql, c.kind))?.webhookId) }
      // HubSpot: the new-ticket webhook is part of Orkestra's HubSpot app, so there is never an address to add.
      : c.kind === "hubspot" ? { ready: hubspotAppReady(), autoHook: c.mode === "live" }
      : c.kind === "zendesk" ? { ready: zendeskAppReady(), autoHook: c.mode === "live" && Boolean(openCreds(await storedCreds(sql, c.kind))?.webhookId) } : null,
  })));
  return Response.json({ connectors }, { headers: { "Cache-Control": "no-store" } });
}

/** Change a connector (supervisors), or send the sandbox's test ticket through it. */
async function handlePOST(req: Request) {
  if (!process.env.DATABASE_URL) return Response.json({ ok: false }, { status: 503 });
  const sql = db();
  const body = (await req.json().catch(() => ({}))) as { kind?: string; action?: string; mode?: string; write_back?: boolean; data_entry?: boolean; groups?: Record<string, string>; fields?: Record<string, unknown> };
  const s = await requireApiAdmin(sql, req);
  if (s instanceof Response) return s;
  if (!offered(body.kind ?? "")) return Response.json({ ok: false, error: "Choose a connector." }, { status: 400 });
  const kind = body.kind as CrmKind;
  if (body.action === "connect") {
    const out = await connectWithCredentials(sql, kind, body.fields && typeof body.fields === "object" ? body.fields : {}, s.name);
    return Response.json(out, { status: out.ok ? 200 : 400 });
  }
  if (body.action === "disconnect" || body.mode === "off") return Response.json(await disconnect(sql, kind, s.name));
  if (body.action === "reconnect") {
    const out = await checkConnection(sql, kind);
    return Response.json(out, { status: out.ok ? 200 : 502 });
  }
  if (body.action === "test") {
    const out = await handleCrmWebhook(sql, kind, SAMPLE_WEBHOOK[kind], { consoleBase: new URL(req.url).origin });
    return Response.json(out.ok ? out : { ok: false, error: out.message }, { status: out.ok ? 200 : out.status });
  }
  const mode = body.mode as CrmMode | undefined;
  if (mode && !["off", "sandbox", "live"].includes(mode)) return Response.json({ ok: false, error: "Mode is off, sandbox or live." }, { status: 400 });
  const out = await saveConnector(sql, kind, {
    ...(mode ? { mode } : {}), ...(typeof body.write_back === "boolean" ? { write_back: body.write_back } : {}),
    ...(typeof body.data_entry === "boolean" ? { data_entry: body.data_entry } : {}), ...(body.groups && typeof body.groups === "object" ? { groups: body.groups } : {}),
  }, s.name);
  return Response.json(out, { status: out.ok ? 200 : 409 });
}

export const GET = tenantRequest(handleGET);
export const POST = tenantRequest(handlePOST);
