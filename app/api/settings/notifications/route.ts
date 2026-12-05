import { db } from "@/lib/db.ts";
import { ensureSeeded } from "@/lib/seed.ts";
import { requirePermission } from "@/lib/auth.ts";
import { Rules } from "@/lib/rules.ts";
import { tenantRequest } from "@/lib/tenant.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The case email switches (lib/caseEmails.ts), for Settings → Notifications. Changed through /api/rules/{id}. */
const SWITCHES = ["notify_case_urgent", "notify_case_high", "notify_case_normal", "notify_case_overdue"] as const;

async function handleGET(req: Request) {
  if (!process.env.DATABASE_URL) return Response.json({ ok: false }, { status: 503 });
  const sql = db();
  await ensureSeeded(sql);
  const me = await requirePermission(sql, req, "rules_view");
  if (me instanceof Response) return me;
  const rules = await Rules.load(sql);
  return Response.json({ switches: Object.fromEntries(SWITCHES.map((id) => [id, rules.on(id)])) }, { headers: { "Cache-Control": "no-store" } });
}

export const GET = tenantRequest(handleGET);
