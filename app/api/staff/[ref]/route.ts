import { requirePermission } from "@/lib/auth.ts";
import { db } from "@/lib/db.ts";
import { decide, type Decision } from "@/lib/staff.ts";
import { transcriptOf } from "@/lib/cases.ts";
import { moveTeam, pickUp, assignTo } from "@/lib/routing.ts";
import { tenantId, tenantRequest } from "@/lib/tenant.ts";
import { caseEmailsFor } from "@/lib/caseEmails.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** One case: the handoff summary, the transcript (text only, secrets already masked) and the activity log. */
async function handleGET(req: Request, { params }: { params: Promise<{ ref: string }> }) {
  const { ref } = await params;
  if (!process.env.DATABASE_URL) return Response.json({ error: "not_configured" }, { status: 503 });
  const sql = db();
  const viewer = await requirePermission(sql, req, "staff_queue_view");
  if (viewer instanceof Response) return viewer;
  const rows = await sql`
    select e.*, c.holder_name as business, c.messages
    from escalations e left join conversations c on c.tenant_id = e.tenant_id and c.id = e.conversation_id
    where e.tenant_id = ${tenantId()} and e.reference = ${ref.toUpperCase()}`;
  const c = rows[0];
  if (!c) return Response.json({ error: "not_found" }, { status: 404 });
  const transcript = transcriptOf(c.messages);
  const activity = c.conversation_id
    ? await sql`select id, kind, summary, approver, created_at from audit_log where tenant_id = ${tenantId()} and conversation_id = ${c.conversation_id} order by id`
    : [];
  const { messages: _m, ...rest } = c;
  const claim = c.action?.type === "claim" ? (await sql`select reference, to_party, draft, deadline, status, sent_at from claim_drafts where tenant_id = ${tenantId()} and reference = ${c.action.reference}`)[0] ?? null : null;
  return Response.json({ case: rest, transcript, activity, claim, emails: await caseEmailsFor(sql, c.reference) }, { headers: { "Cache-Control": "no-store" } });
}

const ROUTING_ERRORS: Record<string, string> = {
  not_found: "That case isn't there any more.", closed: "This case is already closed.",
  unknown_team: "Choose one of the teams in the list.", already_assigned: "Someone else has already picked this case up.",
  not_a_member: "Choose someone who can work cases (a support agent or supervisor).",
};

/** Approve or decline a prepared action, mark the case resolved, pick it up, or move it to another team. */
async function handlePOST(req: Request, { params }: { params: Promise<{ ref: string }> }) {
  const { ref } = await params;
  const body = (await req.json().catch(() => null)) as { decision?: Decision; note?: string; staffId?: string; route?: "pick_up" | "move" | "assign"; team?: string; assignee?: string } | null;
  if (body?.route === "assign") {
    // A supervisor gives the case to a named person (Team members, Nov 30).
    if (!process.env.DATABASE_URL) return Response.json({ error: "not_configured" }, { status: 503 });
    const sql = db();
    const staff = await requirePermission(sql, req, "case_approve");
    if (staff instanceof Response) return staff;
    const err = await assignTo(sql, ref.toUpperCase(), String(body.assignee ?? ""), staff);
    if (err) return Response.json({ ok: false, error: err, message: ROUTING_ERRORS[err] }, { status: err === "not_found" ? 404 : 409 });
    return Response.json({ ok: true });
  }
  if (body?.route === "pick_up" || body?.route === "move") {
    if (!process.env.DATABASE_URL) return Response.json({ error: "not_configured" }, { status: 503 });
    const sql = db();
    const staff = await requirePermission(sql, req, "case_work");
    if (staff instanceof Response) return staff;
    const err = body.route === "pick_up" ? await pickUp(sql, ref.toUpperCase(), staff) : await moveTeam(sql, ref.toUpperCase(), String(body.team ?? ""), staff);
    if (err) return Response.json({ ok: false, error: err, message: ROUTING_ERRORS[err] }, { status: err === "not_found" ? 404 : 409 });
    return Response.json({ ok: true });
  }
  if (!body?.decision || !["approve", "decline", "resolve", "claim_sent"].includes(body.decision)) return Response.json({ error: "bad_request" }, { status: 400 });
  if (!process.env.DATABASE_URL) return Response.json({ error: "not_configured" }, { status: 503 });
  const sql = db();
  const staff = await requirePermission(sql, req, body.decision === "approve" || body.decision === "decline" ? "case_approve" : "case_work");
  if (staff instanceof Response) return staff;
  const out = await decide(sql, ref.toUpperCase(), body.decision, body.note ?? null, staff);
  return Response.json(out, { status: out.ok ? 200 : out.error === "not_found" ? 404 : out.error === "supervisor_only" ? 403 : 409 });
}

export const GET = tenantRequest(handleGET);
export const POST = tenantRequest(handlePOST);
