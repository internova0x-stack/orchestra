import { db } from "@/lib/db.ts";
import { proofPdf } from "@/lib/proofPdf.ts";
import type { ProofDoc } from "@/lib/tools.ts";
import { tenantId, tenantRequest } from "@/lib/tenant.ts";
import { isCopy, notInCopy } from "@/lib/copy.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Download a payment confirmation as a PDF, only from a conversation verified as a user of the same business. */
async function handleGET(req: Request) {
  if (isCopy()) return notInCopy(); // a dedicated copy has no Demo bank, simulated bank or back office (lib/copy.ts)
  const url = new URL(req.url);
  const ref = (url.searchParams.get("ref") ?? "").toUpperCase();
  const conversation = url.searchParams.get("conversation") ?? "";
  if (!/^PP-\d+$/.test(ref) || !/^[0-9a-f-]{36}$/i.test(conversation)) return new Response("Not found", { status: 404 });
  if (!process.env.DATABASE_URL) return new Response("Not configured", { status: 503 });
  const rows = await db()<{ details: ProofDoc }[]>`
    select p.details from proofs p
    join conversations c on c.id = ${conversation} and c.tenant_id = ${tenantId()}
    join business_users u on u.id = c.verified_user_id
    where p.tenant_id = c.tenant_id and p.reference = ${ref} and p.business_id = u.business_id`;
  if (!rows[0]) return new Response("Not found", { status: 404 });
  const bytes = await proofPdf(rows[0].details);
  return new Response(Buffer.from(bytes), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="payment-confirmation-${ref}.pdf"`,
      "Cache-Control": "no-store",
    },
  });
}

export const GET = tenantRequest(handleGET);
