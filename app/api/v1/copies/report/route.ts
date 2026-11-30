import { db } from "@/lib/db.ts";
import { ensureSeeded } from "@/lib/seed.ts";
import { receiveReport } from "@/lib/backoffice/copies.ts";
import { isCopy, notInCopy } from "@/lib/copy.ts";
import { tenantRequest } from "@/lib/tenant.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** A dedicated copy's hourly report (figures only), signed with its copy secret (lib/backoffice/copies.ts). */
async function handlePOST(req: Request) {
  if (isCopy()) return notInCopy(); // only the shared platform receives reports
  if (!process.env.DATABASE_URL) return Response.json({ error: "not_configured" }, { status: 503 });
  const sql = db();
  await ensureSeeded(sql);
  const body = await req.text();
  const out = await receiveReport(sql, req.headers.get("orchestra-copy"), req.headers.get("orchestra-signature"), body);
  return out.ok ? Response.json({ ok: true, instructions: out.instructions }) : Response.json({ ok: false, error: out.error }, { status: out.status });
}

export const POST = tenantRequest(handlePOST);
