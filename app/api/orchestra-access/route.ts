import { db } from "@/lib/db.ts";
import { ensureSeeded } from "@/lib/seed.ts";
import { requirePermission } from "@/lib/auth.ts";
import { orchestraAccessHere } from "@/lib/backoffice/access.ts";
import { tenantRequest } from "@/lib/tenant.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** For an institution's operations admins: what the Orchestra team did at this institution (from the back office's log). */
async function handleGET(req: Request) {
  if (!process.env.DATABASE_URL) return Response.json({ error: "not_configured" }, { status: 503 });
  const sql = db();
  await ensureSeeded(sql);
  const me = await requirePermission(sql, req, "orchestra_access_view");
  if (me instanceof Response) return me;
  return Response.json({ entries: await orchestraAccessHere(sql) }, { headers: { "Cache-Control": "no-store" } });
}

export const GET = tenantRequest(handleGET);
