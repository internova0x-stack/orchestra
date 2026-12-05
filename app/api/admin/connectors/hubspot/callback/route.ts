import { db } from "@/lib/db.ts";
import { ensureSeeded } from "@/lib/seed.ts";
import { requireApiAdmin } from "@/lib/api/admin.ts";
import { finishHubSpotSignIn } from "@/lib/crm/hubspotAuth.ts";
import { tenantRequest } from "@/lib/tenant.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** HubSpot sends the admin back here with a one-use code; the API page then says how it went. */
async function handleGET(req: Request) {
  const url = new URL(req.url);
  const origin = url.origin;
  if (!process.env.DATABASE_URL) return Response.redirect(`${origin}/developers/connectors?hubspot=not_ready`, 303);
  const sql = db();
  await ensureSeeded(sql);
  const s = await requireApiAdmin(sql, req);
  if (s instanceof Response) return Response.redirect(`${origin}/signin`, 303);
  const q = url.searchParams;
  const out = await finishHubSpotSignIn(sql, { code: q.get("code"), state: q.get("state"), error: q.get("error") }, s, origin);
  return Response.redirect(`${origin}/developers/connectors?hubspot=${out.ok ? "connected" : out.error}`, 303);
}

export const GET = tenantRequest(handleGET);
