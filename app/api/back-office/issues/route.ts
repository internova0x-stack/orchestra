import { db } from "@/lib/db.ts";
import { ensureSeeded } from "@/lib/seed.ts";
import { requireOps } from "@/lib/backoffice/auth.ts";
import { allIssues } from "@/lib/backoffice/issues.ts";
import { tenantRequest } from "@/lib/tenant.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** What needs the Orchestra team's attention, for every client and the platform, most serious first (viewing is logged). */
async function handleGET(req: Request) {
  if (!process.env.DATABASE_URL) return Response.json({ error: "not_configured" }, { status: 503 });
  const sql = db();
  await ensureSeeded(sql);
  const me = await requireOps(sql, req, "clients_view");
  if (me instanceof Response) return me;
  return Response.json({ issues: await allIssues(sql, me) }, { headers: { "Cache-Control": "no-store" } });
}

export const GET = tenantRequest(handleGET);
