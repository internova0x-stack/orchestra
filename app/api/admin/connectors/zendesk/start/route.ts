import { db } from "@/lib/db.ts";
import { ensureSeeded } from "@/lib/seed.ts";
import { requireApiAdmin } from "@/lib/api/admin.ts";
import { zendeskAppReady, zendeskSignInUrl, zendeskSubdomain } from "@/lib/crm/zendeskAuth.ts";
import { tenantRequest } from "@/lib/tenant.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Connect on the API page: off to the sign-in page of the Zendesk account the admin named (operations and IT admins). */
async function handleGET(req: Request) {
  const url = new URL(req.url);
  const origin = url.origin;
  if (!process.env.DATABASE_URL) return Response.redirect(`${origin}/developers/connectors?zendesk=not_ready`, 303);
  const sql = db();
  await ensureSeeded(sql);
  const s = await requireApiAdmin(sql, req);
  if (s instanceof Response) return Response.redirect(`${origin}/signin`, 303);
  if (!zendeskAppReady()) return Response.redirect(`${origin}/developers/connectors?zendesk=not_ready`, 303);
  const subdomain = zendeskSubdomain(url.searchParams.get("subdomain"));
  if (!subdomain) return Response.redirect(`${origin}/developers/connectors?zendesk=address`, 303);
  return Response.redirect(zendeskSignInUrl(origin, s.id, subdomain), 303);
}

export const GET = tenantRequest(handleGET);
