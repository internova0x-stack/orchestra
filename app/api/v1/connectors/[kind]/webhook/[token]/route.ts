import { db } from "@/lib/db.ts";
import { ensureSeeded } from "@/lib/seed.ts";
import { offered, type CrmKind } from "@/lib/crm/contract.ts";
import { handleCrmWebhook, webhookTokenOk } from "@/lib/crm/service.ts";
import { tenantRequest } from "@/lib/tenant.ts";
import { later } from "@/lib/api/webhooks.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * The address a bank pastes into its helpdesk (the API page's step 2): the secret at the end of the address
 * stands in for an API key, since a helpdesk's webhook can't always send one. Disconnecting keeps the address;
 * calls simply stop doing anything until the connector is on again.
 */
async function handlePOST(req: Request, { params }: { params: Promise<{ kind: string; token: string }> }) {
  const { kind, token } = await params;
  if (!offered(kind)) return Response.json({ error: "not_found" }, { status: 404 });
  if (!process.env.DATABASE_URL) return Response.json({ error: "not_configured" }, { status: 503 });
  const sql = db();
  await ensureSeeded(sql);
  if (!(await webhookTokenOk(sql, kind as CrmKind, token))) return Response.json({ error: "unauthorized", message: "This webhook address isn't valid. Copy it again from Developers → Connectors." }, { status: 401 });
  const raw = await req.text();
  let body: unknown = null;
  try { body = JSON.parse(raw); } catch { /* not JSON */ }
  const consoleBase = new URL(req.url).origin;
  if (kind === "zendesk") {
    // The webhook Orkestra added at sign-in is signed with its own secret: when Orkestra holds that secret, an unsigned
    // or wrongly signed call is refused even with the right address. Answered at once; the work happens after.
    const { verifyZendeskSignature, zendeskSigningSecret } = await import("@/lib/crm/zendeskAuth.ts");
    const secret = await zendeskSigningSecret(sql);
    if (secret && !verifyZendeskSignature({ body: raw, signature: req.headers.get("x-zendesk-webhook-signature"), timestamp: req.headers.get("x-zendesk-webhook-signature-timestamp") }, secret)) {
      return Response.json({ error: "unauthorized", message: "The signature doesn't match." }, { status: 401 });
    }
    const { zendesk } = await import("@/lib/crm/connectors.ts");
    const id = zendesk({ subdomain: "x", email: "", token: "" }).ticketIdFrom(body);
    if (!id) return Response.json({ ok: true, ignored: true });
    const { ownTicket } = await import("@/lib/crm/hubspotAuth.ts");
    await later(async () => {
      // A ticket Orkestra opened itself (data entry) is reported as new too: give that a moment to be recorded, then skip it.
      await new Promise((r) => setTimeout(r, 3000));
      if (await ownTicket(sql, id, "zendesk")) return;
      await handleCrmWebhook(sql, "zendesk", body, { consoleBase });
    });
    return Response.json({ ok: true, accepted: true });
  }
  if (kind === "zoho") {
    // Zoho Desk wants a 200 within 5 seconds (or it counts the delivery as failed): reading, sorting and writing back
    // the ticket happens after the answer. Events without a ticket (Zoho's check when the webhook is added, a reply
    // the team sent) are simply acknowledged.
    const { zoho } = await import("@/lib/crm/connectors.ts");
    const id = zoho({ accountsServer: "", clientId: "", clientSecret: "", refreshToken: "", orgId: "" }).ticketIdFrom(body);
    if (!id) return Response.json({ ok: true, ignored: true });
    await later(async () => { await handleCrmWebhook(sql, "zoho", body, { consoleBase }); });
    return Response.json({ ok: true, accepted: true });
  }
  const out = await handleCrmWebhook(sql, kind as CrmKind, body, { consoleBase });
  return Response.json(out, { status: out.ok ? 200 : out.status });
}

/** Zoho Desk checks a new webhook's address with a GET first: a valid address answers 200. */
async function handleGET(_req: Request, { params }: { params: Promise<{ kind: string; token: string }> }) {
  const { kind, token } = await params;
  if (!offered(kind)) return Response.json({ error: "not_found" }, { status: 404 });
  if (!process.env.DATABASE_URL) return Response.json({ error: "not_configured" }, { status: 503 });
  const sql = db();
  await ensureSeeded(sql);
  if (!(await webhookTokenOk(sql, kind as CrmKind, token))) return Response.json({ error: "unauthorized" }, { status: 401 });
  return Response.json({ ok: true });
}

export const POST = tenantRequest(handlePOST);
export const GET = tenantRequest(handleGET);
