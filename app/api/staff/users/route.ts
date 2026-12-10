import { db } from "@/lib/db.ts";
import { simulatedRecords } from "@/lib/sample.ts";
import { hasSampleData } from "@/lib/sampleData.ts";
import { viewFor } from "@/lib/sandbox.ts";
import { ensureSeeded } from "@/lib/seed.ts";
import { currentStaff, PERMISSIONS, ROLE_NAME, canFor, type Permission } from "@/lib/auth.ts";
import { DEMO_TENANT, acrossClients, tenantRequest } from "@/lib/tenant.ts";
import { copyMode } from "@/lib/copy.ts";
import { clientRegion } from "@/lib/dataRegion.ts";
import { USE_CASES } from "@/lib/companyDocuments.ts";
import { MARKETS } from "@/lib/rules.ts";
import { companyChecks } from "@/lib/companyChecks.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The signed-in member of the team (the screens' "who am I"), with their role and what it allows. `staff` keeps the
 * list shape the screens used for the simulated sign-in: it holds only the signed-in person.
 */
async function handleGET(req: Request) {
  if (!process.env.DATABASE_URL) return Response.json({ staff: [] }, { status: 503 });
  const sql = db();
  await ensureSeeded(sql);
  const me = await currentStaff(sql, req);
  if (!me) return Response.json({ staff: [], me: null }, { status: 401 });
  // Required two-factor not set up yet (lib/twoFactor.ts): nothing but their Account page until they have.
  const permissions = me.must_two_factor ? [] : (Object.keys(PERMISSIONS) as Permission[]).filter((p) => canFor(me, p));
  // The Demo bank runs on the simulated bank: the console says so; a real client sees no such note (Tomi, Dec 3).
  const demo = !copyMode() && (me.tenant ?? DEMO_TENANT) === DEMO_TENANT;
  // Where the organisation's conversations and activity log are kept (Dec 4, lib/dataRegion.ts): shown on the Account page.
  const region = await clientRegion(sql, me.tenant ?? DEMO_TENANT);
  // A company that signed itself up and isn't approved yet (lib/signup.ts): the console says what doesn't work yet.
  const [t] = await acrossClients(async () => sql<{ checks: string | null; name: string; address: string | null; website: string | null; use_case: string; country: string | null; markets: string[]; status: string }[]>`select checks, name, address, website, use_case, country, markets, status from tenants where id = ${me.tenant ?? DEMO_TENANT}`);
  // What the organisation does (Part C step 1): shown on the Account page.
  // A sample client (the Demo telco, Part C step 4) runs on simulated records too: its console says so, with its name.
  const sampleNote = demo ? "Demo bank · sample data" : !copyMode() && (await simulatedRecords(sql, me.tenant ?? DEMO_TENANT)) ? `${t?.name ?? "Sample client"} · sample data` : null;
  // A signed-up company exploring with sample data (lib/sampleData.ts): its console offers Remove sample data.
  const sampleData = !demo && !copyMode() && (await hasSampleData(sql));
  // Sandbox or Live (Dec 9, lib/sandbox.ts): the side this person is looking at, when the company has two.
  const view = sampleData ? await viewFor(sql, req, me.tenant ?? DEMO_TENANT) : null;
  // Settings → Organisation (Dec 5): where it is, its markets and whether it is live.
  const marketName = (id: string | null) => MARKETS.find((m) => m.id === id)?.name ?? id;
  const organisation = t ? { name: t.name, address: t.address, website: t.website, useCase: USE_CASES.find((u) => u.id === t.use_case)?.name ?? t.use_case,
    country: marketName(t.country), markets: t.markets.map(marketName), status: t.status } : null;
  // Registration still to finish or under review (Dec 5): the count the console's note and the Company checks link show.
  let registration: { given: number; total: number; sent: boolean; more: boolean } | null = null;
  if (t?.checks === "pending" && me.tenant) {
    const c = await companyChecks(sql, me.tenant);
    registration = { given: c.progress.given, total: c.progress.total, sent: c.status === "submitted", more: c.decision === "more" && c.status === "draft" };
  }
  return Response.json({ staff: [{ id: me.id, name: me.name, role: me.role }], me: { ...me, roleName: ROLE_NAME[me.role] }, permissions, demo, sampleNote, sampleData, view, dataRegion: { name: region.name, hosting: region.hosting }, checks: t?.checks ?? null, registration, organisation }, { headers: { "Cache-Control": "no-store" } });
}

export const GET = tenantRequest(handleGET);
