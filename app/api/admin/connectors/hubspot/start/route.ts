import { db } from "@/lib/db.ts";
import { ensureSeeded } from "@/lib/seed.ts";
import { requireApiAdmin } from "@/lib/api/admin.ts";
import { hubspotAppReady, hubspotSignInUrl } from "@/lib/crm/hubspotAuth.ts";
import { tenantRequest } from "@/lib/tenant.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Connect on the API page: off to HubSpot's sign-in page (operations and IT admins). */
async function handleGET(req: Request) {
  const origin = new URL(req.url).origin;
  if (!process.env.DATABASE_URL) return Response.redirect(`${origin}/developers/connectors?hubspot=not_ready`, 303);
  const sql = db();
  await ensureSeeded(sql);
  const s = await requireApiAdmin(sql, req);
  if (s instanceof Response) return Response.redirect(`${origin}/signin`, 303);
  if (!hubspotAppReady()) return Response.redirect(`${origin}/developers/connectors?hubspot=not_ready`, 303);
  return Response.redirect(hubspotSignInUrl(origin, s.id), 303);
}

export const GET = tenantRequest(handleGET);
