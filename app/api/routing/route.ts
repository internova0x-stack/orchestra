import { requirePermission } from "@/lib/auth.ts";
import { db } from "@/lib/db.ts";
import { ensureSeeded } from "@/lib/seed.ts";
import { routingView } from "@/lib/routing.ts";
import { tenantRequest } from "@/lib/tenant.ts";
import { setTeamInbox } from "@/lib/caseEmails.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The Routing page: each category of issue, its team, the team's people, and any change waiting for approval. */
async function handleGET(req: Request) {
  if (!process.env.DATABASE_URL) return Response.json({ categories: [], teams: [] }, { status: 503 });
  const sql = db();
  const viewer = await requirePermission(sql, req, "rules_view");
  if (viewer instanceof Response) return viewer;
  await ensureSeeded(sql);
  return Response.json(await routingView(sql), { headers: { "Cache-Control": "no-store" } });
}

export const GET = tenantRequest(handleGET);

/** A team's shared inbox for case emails (supervisors and operations admins): set, change or clear it. */
async function handlePOST(req: Request) {
  if (!process.env.DATABASE_URL) return Response.json({ ok: false, error: "Not configured." }, { status: 503 });
  const sql = db();
  const viewer = await requirePermission(sql, req, "rules_approve");
  if (viewer instanceof Response) return viewer;
  const body = (await req.json().catch(() => ({}))) as { team?: unknown; email?: unknown };
  if (typeof body.team !== "string") return Response.json({ ok: false, error: "Choose a team." }, { status: 400 });
  const out = await setTeamInbox(sql, body.team, body.email, viewer);
  return Response.json(out, { status: out.ok ? 200 : 400 });
}

export const POST = tenantRequest(handlePOST);
