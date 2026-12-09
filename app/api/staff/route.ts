import { sideOfConversation } from "@/lib/sandbox.ts";
import { applyRetention } from "@/lib/privacy.ts";
import { requirePermission } from "@/lib/auth.ts";
import { db } from "@/lib/db.ts";
import { ensureSeeded } from "@/lib/seed.ts";
import { Rules } from "@/lib/rules.ts";
import { flagOverdue, members, teams } from "@/lib/routing.ts";

const SWITCHES = ["route_auto_assign", "route_overdue_raise", "notify_case_urgent", "notify_case_high", "notify_case_normal", "notify_case_overdue"] as const;
import { tenantId, tenantRequest } from "@/lib/tenant.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The case list: open cases first (overdue first), newest first, with each case's team and who has it. */
async function handleGET(req: Request) {
  if (!process.env.DATABASE_URL) return Response.json({ error: "not_configured", cases: [] }, { status: 503 });
  const sql = db();
  const viewer = await requirePermission(sql, req, "staff_queue_view");
  if (viewer instanceof Response) return viewer;
  await ensureSeeded(sql);
  await flagOverdue(sql);
  // Conversations and activity past the retention periods (Rules screen, Data protection), at most once an hour.
  await applyRetention(sql).catch((err) => console.error("retention", err));
  const cases = await sql`
    select e.reference, e.urgency, e.status, e.created_at, e.summary->>'why' as trigger, c.holder_name as business, e.action,
      e.team, e.assigned_to, e.respond_by, e.overdue_at is not null as overdue
    from escalations e left join conversations c on c.tenant_id = e.tenant_id and c.id = e.conversation_id
    where e.tenant_id = ${tenantId()} ${sideOfConversation(sql, "e.conversation_id")}
    order by (e.status = 'open') desc, (e.status = 'open' and e.overdue_at is not null and e.assigned_to is null) desc, e.created_at desc limit 100`;
  const [me] = await sql<{ teams: string[] }[]>`select teams from staff_users where tenant_id = ${tenantId()} and id = ${viewer.id}`;
  // The two switches about how the team works cases, shown on the Cases screen (Nov 30).
  const rules = await Rules.load(sql);
  const switches = Object.fromEntries(SWITCHES.map((id) => [id, rules.on(id)]));
  return Response.json({ cases, teams: await teams(sql), members: await members(sql), myTeams: me?.teams ?? [], switches }, { headers: { "Cache-Control": "no-store" } });
}

export const GET = tenantRequest(handleGET);
