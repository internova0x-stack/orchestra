import { db } from "@/lib/db.ts";
import { ensureSeeded } from "@/lib/seed.ts";
import { requireApiAdmin } from "@/lib/api/admin.ts";
import { zohoAppReady, zohoSignInUrl } from "@/lib/crm/zohoAuth.ts";
import { tenantRequest } from "@/lib/tenant.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Connect on the API page: off to Zoho's sign-in page (operations and IT admins). */
async function handleGET(req: Request) {
  const origin = new URL(req.url).origin;
  if (!process.env.DATABASE_URL) return Response.redirect(`${origin}/developers/connectors?zoho=not_ready`, 303);
  const sql = db();
  await ensureSeeded(sql);
  const s = await requireApiAdmin(sql, req);
  if (s instanceof Response) return Response.redirect(`${origin}/signin`, 303);
  if (!zohoAppReady()) return Response.redirect(`${origin}/developers/connectors?zoho=not_ready`, 303);
  return Response.redirect(zohoSignInUrl(origin, s.id), 303);
}

export const GET = tenantRequest(handleGET);
