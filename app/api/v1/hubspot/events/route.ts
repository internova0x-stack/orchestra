import { db } from "@/lib/db.ts";
import { ensureSeeded } from "@/lib/seed.ts";
import { offered } from "@/lib/crm/contract.ts";
import { clientForPortal, ownTicket, verifyHubSpotSignature } from "@/lib/crm/hubspotAuth.ts";
import { handleCrmWebhook } from "@/lib/crm/service.ts";
import { consoleUrl } from "@/lib/caseEmails.ts";
import { later } from "@/lib/api/webhooks.ts";
import { tenantRequest, withTenant } from "@/lib/tenant.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Orkestra's HubSpot app's webhook (integrations/hubspot-app: new tickets, object.creation for tickets): one address for
 * every HubSpot account that signed in. HubSpot signs each call with the app's secret; each event names its account
 * (portalId), which finds the client. Answered at once; each new ticket is read, sorted and written back after the
 * answer, for its own client. Events for an account no client has live are acknowledged and dropped.
 */
async function handlePOST(req: Request) {
  if (!offered("hubspot")) return Response.json({ error: "not_found" }, { status: 404 });
  const secret = process.env.HUBSPOT_CLIENT_SECRET?.trim() ?? "";
  const body = await req.text();
  const url = new URL(req.url);
  const signed = verifyHubSpotSignature({
    method: "POST", uris: [req.url, `${consoleUrl()}${url.pathname}${url.search}`], body,
    signature: req.headers.get("x-hubspot-signature-v3"), timestamp: req.headers.get("x-hubspot-request-timestamp"),
  }, secret);
  if (!signed) return Response.json({ error: "unauthorized" }, { status: 401 });
  if (!process.env.DATABASE_URL) return Response.json({ error: "not_configured" }, { status: 503 });
  let events: Record<string, unknown>[];
  try {
    const parsed = JSON.parse(body);
    events = (Array.isArray(parsed) ? parsed : [parsed]).filter((e) => e && typeof e === "object");
  } catch {
    return Response.json({ error: "bad_request" }, { status: 400 });
  }
  const sql = db();
  await ensureSeeded(sql);
  const consoleBase = url.origin;
  let accepted = 0;
  for (const e of events) {
    if (e.subscriptionType !== "object.creation" || (e.objectTypeId !== "0-5" && e.objectTypeId !== "ticket") || !e.objectId || !e.portalId) continue;
    const tenant = await clientForPortal(sql, String(e.portalId));
    if (!tenant) continue;
    accepted++;
    await withTenant(tenant, () => later(async () => {
      // A ticket Orkestra opened itself (data entry) is reported as new too: give that a moment to be recorded, then skip it.
      await new Promise((r) => setTimeout(r, 3000));
      if (await ownTicket(sql, String(e.objectId))) return;
      await handleCrmWebhook(sql, "hubspot", [e], { consoleBase });
    }));
  }
  return Response.json({ ok: true, accepted });
}

export const POST = tenantRequest(handlePOST);
