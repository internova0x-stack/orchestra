import { db } from "@/lib/db.ts";
import { ensureSeeded } from "@/lib/seed.ts";
import { operations } from "@/lib/agent.ts";
import { currentStaff } from "@/lib/auth.ts";
import { tenantRequest } from "@/lib/tenant.ts";
import { isCopy } from "@/lib/copy.ts";
import { useSampleClient } from "@/lib/sample.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Whether Alexis is switched on, the outage notice while outage mode is on, and whether the Orkestra team has paused
 * this institution: for the signed-in person's institution (the demo bank when nobody is signed in).
 */
async function handleGET(req: Request) {
  if (!process.env.DATABASE_URL) return Response.json({ alexisOn: true, outage: null, paused: false });
  const sql = db();
  await ensureSeeded(sql);
  // The customer app playing a sample client's customer (?client=demo-telco), else the signed-in person's institution.
  if (!(await useSampleClient(sql, new URL(req.url).searchParams.get("client"), req))) await currentStaff(sql, req);
  return Response.json({ ...(await operations(sql)), copy: isCopy() }, { headers: { "Cache-Control": "no-store" } });
}

export const GET = tenantRequest(handleGET);
