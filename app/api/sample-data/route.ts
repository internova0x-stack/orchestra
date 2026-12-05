import { db } from "@/lib/db.ts";
import { ensureSeeded } from "@/lib/seed.ts";
import { requirePermission } from "@/lib/auth.ts";
import { hasSampleData, removeSampleData } from "@/lib/sampleData.ts";
import { tenantRequest } from "@/lib/tenant.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Whether this client is exploring with sample data (lib/sampleData.ts). */
async function handleGET(req: Request) {
  if (!process.env.DATABASE_URL) return Response.json({ sampleData: false });
  const sql = db();
  await ensureSeeded(sql);
  const s = await requirePermission(sql, req, "dashboard_view");
  if (s instanceof Response) return s;
  return Response.json({ sampleData: await hasSampleData(sql) }, { headers: { "Cache-Control": "no-store" } });
}

/** Remove sample data (operations admins): the sample records, conversations and cases go; the audit log stays. */
async function handlePOST(req: Request) {
  if (!process.env.DATABASE_URL) return Response.json({ error: "not_configured" }, { status: 503 });
  const sql = db();
  await ensureSeeded(sql);
  const s = await requirePermission(sql, req, "data_erase");
  if (s instanceof Response) return s;
  return Response.json(await removeSampleData(sql, s.name));
}

export const GET = tenantRequest(handleGET);
export const POST = tenantRequest(handlePOST);
