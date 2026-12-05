import { db } from "@/lib/db.ts";
import { ensureSeeded } from "@/lib/seed.ts";
import { later } from "@/lib/api/webhooks.ts";
import { channelForAddress, receiveFromResend, resendDeliveryOk } from "@/lib/email/channel.ts";
import { tenantRequest } from "@/lib/tenant.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * The email service (Resend) announces each email that reaches a client's forwarding address here (event
 * `email.received`), signed with the webhook's secret. The client is found by the address it was sent to. Answered at
 * once; the email is fetched whole and Alexis's reply worked out afterwards.
 */
async function handlePOST(req: Request) {
  if (!process.env.DATABASE_URL) return Response.json({ error: "not_configured" }, { status: 503 });
  const raw = await req.text();
  if (raw.length > 1_000_000) return Response.json({ error: "too_large" }, { status: 413 });
  const sql = db();
  await ensureSeeded(sql);
  if (!(await resendDeliveryOk(sql, raw, req.headers))) return Response.json({ error: "unauthorized" }, { status: 401 });
  let event: { type?: string; data?: { email_id?: string; to?: string[]; received_for?: string[] } };
  try { event = JSON.parse(raw); } catch { return Response.json({ error: "bad_request" }, { status: 400 }); }
  if (event.type !== "email.received" || typeof event.data?.email_id !== "string") return Response.json({ ok: true, ignored: true });
  const to = [...(event.data.received_for ?? []), ...(event.data.to ?? [])].filter((x): x is string => typeof x === "string");
  if (!(await channelForAddress(sql, to))) return Response.json({ ok: true, ignored: true }); // not a support address Orkestra knows
  const id = event.data.email_id;
  await later(async () => {
    try { await receiveFromResend(sql, id); } catch (err) { console.error("received email failed", err); }
  });
  return Response.json({ ok: true });
}

export const POST = tenantRequest(handlePOST);
