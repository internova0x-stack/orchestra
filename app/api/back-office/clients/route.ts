import { linesOf } from "@/lib/packs/index.ts";
import { db } from "@/lib/db.ts";
import { ensureSeeded } from "@/lib/seed.ts";
import { requireOps } from "@/lib/backoffice/auth.ts";
import { addClient, listClients, KINDS, KIND_NAME, STATUS_NAME } from "@/lib/backoffice/clients.ts";
import { MARKETS } from "@/lib/rules.ts";
import { tenantRequest } from "@/lib/tenant.ts";
import { PACKS } from "@/lib/packs/index.ts";
import { platformVersion } from "@/lib/backoffice/copies.ts";
import { PLAN_SUGGESTIONS } from "@/lib/pricing.ts";
import { DATA_REGIONS, platformRegion } from "@/lib/dataRegion.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Every client on the platform. */
async function handleGET(req: Request) {
  if (!process.env.DATABASE_URL) return Response.json({ error: "not_configured" }, { status: 503 });
  const sql = db();
  await ensureSeeded(sql);
  const me = await requireOps(sql, req, "clients_view");
  if (me instanceof Response) return me;
  return Response.json({
    clients: await listClients(sql), platformVersion: (await platformVersion(sql)).sha,
    kinds: KINDS.map((k) => ({ id: k, name: KIND_NAME[k] })), statuses: STATUS_NAME,
    markets: MARKETS.map((m) => ({ id: m.id, name: m.name })), plans: PLAN_SUGGESTIONS,
    regions: DATA_REGIONS, platformRegion: await platformRegion(sql),
    // The use cases Alexis has a pack for (lib/packs/): a client in any other use case has Alexis off for now.
    packs: Object.keys(PACKS),
    // The business lines a use case offers (the online commerce kit's shop, rides and food).
    lines: Object.fromEntries(Object.keys(PACKS).map((u) => [u, linesOf(u)]).filter(([, l]) => l.length)),
  }, { headers: { "Cache-Control": "no-store" } });
}

/** Add a client (Owners and Admins). */
async function handlePOST(req: Request) {
  if (!process.env.DATABASE_URL) return Response.json({ error: "not_configured" }, { status: 503 });
  const sql = db();
  await ensureSeeded(sql);
  const me = await requireOps(sql, req, "clients_manage");
  if (me instanceof Response) return me;
  const out = await addClient(sql, me, (await req.json().catch(() => ({}))) as Record<string, unknown>);
  return Response.json(out, { status: out.ok ? 200 : 400 });
}

export const GET = tenantRequest(handleGET);
export const POST = tenantRequest(handlePOST);
