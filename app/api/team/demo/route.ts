import { db } from "@/lib/db.ts";
import { enableDemoTeam, requirePermission } from "@/lib/auth.ts";
import { tenantRequest } from "@/lib/tenant.ts";
import { isCopy, notInCopy } from "@/lib/copy.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Let the sample team (invented people, one per role) sign in with one password the admin chooses, to try each role. */
async function handlePOST(req: Request) {
  if (isCopy()) return notInCopy(); // a dedicated copy has no Demo bank, simulated bank or back office (lib/copy.ts)
  if (!process.env.DATABASE_URL) return Response.json({ ok: false }, { status: 503 });
  const sql = db();
  const me = await requirePermission(sql, req, "team_manage");
  if (me instanceof Response) return me;
  const body = (await req.json().catch(() => ({}))) as { password?: unknown };
  const out = await enableDemoTeam(sql, me, body.password);
  return Response.json(out, { status: out.ok ? 200 : 400 });
}

export const POST = tenantRequest(handlePOST);
