import { timingSafeEqual } from "node:crypto";
import { db } from "@/lib/db.ts";
import { ensureSeeded } from "@/lib/seed.ts";
import { sendReport } from "@/lib/copyReport.ts";
import { isCopy, notInCopy } from "@/lib/copy.ts";
import { tenantRequest } from "@/lib/tenant.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * For a timer (a Vercel cron job, or any scheduler): send the copy's report now. Needs CRON_SECRET set in the copy, sent
 * as "Authorization: Bearer <CRON_SECRET>" (what Vercel's cron jobs send). Without it, the copy still reports as it is used.
 */
async function handleGET(req: Request) {
  if (!isCopy()) return notInCopy();
  const want = process.env.CRON_SECRET?.trim();
  const got = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!want || !got || want.length !== got.length || !timingSafeEqual(Buffer.from(want), Buffer.from(got))) return Response.json({ error: "unauthorized" }, { status: 401 });
  if (!process.env.DATABASE_URL) return Response.json({ error: "not_configured" }, { status: 503 });
  const sql = db();
  await ensureSeeded(sql);
  const out = await sendReport(sql);
  return Response.json(out, { status: out.ok ? 200 : 502 });
}

export const GET = tenantRequest(handleGET);
