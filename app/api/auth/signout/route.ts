import { db } from "@/lib/db.ts";
import { signOut, tokenFrom } from "@/lib/auth.ts";
import { clearCookie } from "@/lib/authCookie.ts";
import { tenantRequest } from "@/lib/tenant.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function handlePOST(req: Request) {
  if (process.env.DATABASE_URL) await signOut(db(), tokenFrom(req));
  return Response.json({ ok: true }, { headers: { "Set-Cookie": clearCookie(req) } });
}

export const POST = tenantRequest(handlePOST);
