import { db } from "@/lib/db.ts";
import { ensureSeeded } from "@/lib/seed.ts";
import { requireOps } from "@/lib/backoffice/auth.ts";
import { checksQueue } from "@/lib/backoffice/companyReview.ts";
import { tenantRequest } from "@/lib/tenant.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The Company checks queue (Owners and Admins): each company waiting, with what is still missing. */
async function handleGET(req: Request) {
  if (!process.env.DATABASE_URL) return Response.json({ error: "not_configured" }, { status: 503 });
  const sql = db();
  await ensureSeeded(sql);
  const me = await requireOps(sql, req, "company_checks_view");
  if (me instanceof Response) return me;
  return Response.json({ queue: await checksQueue(sql) }, { headers: { "Cache-Control": "no-store" } });
}

export const GET = tenantRequest(handleGET);
