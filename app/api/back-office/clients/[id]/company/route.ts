import { db } from "@/lib/db.ts";
import { ensureSeeded } from "@/lib/seed.ts";
import { logAccess, requireOps } from "@/lib/backoffice/auth.ts";
import { companyChecks } from "@/lib/companyChecks.ts";
import { tenantRequest, withTenant } from "@/lib/tenant.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** A client's company details and the list of its documents (Owners and Admins; logged). */
async function handleGET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!process.env.DATABASE_URL) return Response.json({ error: "not_configured" }, { status: 503 });
  const { id } = await params;
  const sql = db();
  await ensureSeeded(sql);
  const me = await requireOps(sql, req, "company_checks_view");
  if (me instanceof Response) return me;
  const c = await withTenant(id, () => companyChecks(sql, id));
  await logAccess(sql, me, "opened a client's company checks", { tenant: id });
  return Response.json(c, { headers: { "Cache-Control": "no-store" } });
}

export const GET = tenantRequest(handleGET);
