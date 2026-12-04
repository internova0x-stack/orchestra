import { randomBytes } from "node:crypto";
import type { Sql } from "../db.ts";
import { openCreds, sealCreds } from "../crm/credentials.ts";
import { webhookUrlProblem } from "../api/webhooks.ts";
import { acrossClients } from "../tenant.ts";
import { logAccess, type OpsUser } from "./auth.ts";
import { newCopySecret } from "./copies.ts";

// Setting up a dedicated copy (docs/DEDICATED-COPIES.md, step 4): the guide on a dedicated client's page. The back office
// prepares the copy's settings (a new copy secret, the first-admin invite for a named person, a credentials key), shown
// once to paste into the copy's Vercel project; two values only the Orkestra team holds are pasted by hand (the copy's own
// database string and the Anthropic key) and never pass through here. Then the copy's address is saved and checked: it
// must answer as a dedicated copy (/api/status) and have reported; then the first-admin invite link is shown to send.

type Fetch = typeof fetch;
const cleanEmail = (e: unknown) => (typeof e === "string" ? e.trim().toLowerCase().slice(0, 200) : "");

export interface Setting { name: string; value: string; note: string }

export async function prepareCopy(sql: Sql, by: OpsUser, clientId: string, input: { adminName?: unknown; adminEmail?: unknown }, origin: string) {
  const adminName = typeof input.adminName === "string" ? input.adminName.trim().slice(0, 80) : "";
  const adminEmail = cleanEmail(input.adminEmail);
  if (!adminName || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adminEmail)) return { ok: false as const, error: "Give the name and work email of the person who will be the copy's first admin." };
  const [c] = await acrossClients(async () => sql<{ id: string; name: string; markets: string[]; hosting: string; data_region: string | null }[]>`select id, name, markets, hosting, data_region from tenants where id = ${clientId}`);
  if (!c) return { ok: false as const, error: "No such client." };
  if (c.hosting !== "dedicated") return { ok: false as const, error: "Only a dedicated client has a copy." };
  if (!c.data_region) return { ok: false as const, error: "Record where its data is stored first (Edit → Data region): the copy is told its region." };
  const secret = await newCopySecret(sql, by, clientId);
  if (!secret.ok) return secret;
  const invite = randomBytes(24).toString("base64url");
  await acrossClients(async () => {
    await sql`update ops_copies set invite_sealed = ${sealCreds({ invite })}, admin_name = ${adminName}, admin_email = ${adminEmail}, prepared_at = now()
      where client_id = ${clientId}`;
  });
  await logAccess(sql, by, "prepared a copy's settings", { tenant: clientId, detail: `first admin ${adminName} · ${adminEmail}` });
  const settings: Setting[] = [
    { name: "ORCHESTRA_COPY", value: "1", note: "This deployment is a dedicated copy." },
    { name: "ORCHESTRA_COPY_ID", value: c.id, note: "Its institution's short name." },
    { name: "ORCHESTRA_COPY_NAME", value: c.name, note: "" },
    { name: "ORCHESTRA_COPY_MARKETS", value: c.markets.join(","), note: "" },
    { name: "ORCHESTRA_COPY_REGION", value: c.data_region, note: "Where its database is hosted: create the database in this region." },
    { name: "ORCHESTRA_COPY_ADMIN_NAME", value: adminName, note: "Its first operations admin." },
    { name: "ORCHESTRA_COPY_ADMIN_EMAIL", value: adminEmail, note: "" },
    { name: "ORCHESTRA_COPY_INVITE", value: invite, note: "The first admin's one-use invite (the link is shown after the check)." },
    { name: "ORCHESTRA_BACK_OFFICE_URL", value: origin, note: "Where it reports." },
    { name: "ORCHESTRA_COPY_SECRET", value: secret.secret, note: "Signs its reports. Replaces any earlier one." },
    { name: "CREDENTIALS_KEY", value: randomBytes(32).toString("hex"), note: "Encrypts the keys the institution stores in its copy." },
  ];
  return { ok: true as const, settings };
}

/** The copy's address (https, public), from Vercel once its domain is added. */
export async function setCopyUrl(sql: Sql, by: OpsUser, clientId: string, raw: unknown) {
  const url = typeof raw === "string" ? raw.trim().replace(/\/+$/, "") : "";
  const bad = webhookUrlProblem(url);
  if (bad) return { ok: false as const, error: bad };
  const r = await acrossClients(async () => sql`update ops_copies set copy_url = ${url} where client_id = ${clientId} returning client_id`);
  if (!r.length) return { ok: false as const, error: "Prepare the copy's settings first (step 3)." };
  await logAccess(sql, by, "saved a copy's address", { tenant: clientId, detail: url });
  return { ok: true as const };
}

/** Check the copy: it answers at its address as a dedicated copy, and has reported. Then the invite link can be sent. */
export async function checkCopy(sql: Sql, by: OpsUser, clientId: string, fetcher: Fetch = fetch) {
  const [c] = await acrossClients(async () => sql<{ copy_url: string | null; last_report_at: Date | null; invite_sealed: string | null; admin_name: string | null; admin_email: string | null; admin_in: boolean }[]>`
    select copy_url, last_report_at, invite_sealed, admin_name, admin_email,
      coalesce((report->'checklist'->'items'->0->>'done')::boolean, false) as admin_in from ops_copies where client_id = ${clientId}`);
  if (!c?.copy_url) return { ok: false as const, error: "Save the copy's address first (step 4)." };
  let answers = false, isCopy = false, problem: string | null = null;
  try {
    const res = await fetcher(`${c.copy_url}/api/status`, { signal: AbortSignal.timeout(10_000), redirect: "error" });
    answers = res.ok;
    const j = (await res.json().catch(() => ({}))) as { copy?: boolean };
    isCopy = j.copy === true;
    if (!res.ok) problem = `It answered ${res.status}. Check the deployment finished in Vercel.`;
    else if (!isCopy) problem = "It answers, but not as a dedicated copy: check ORCHESTRA_COPY=1 and the other settings, then redeploy.";
  } catch {
    problem = "Couldn't reach that address yet. Check the deployment in Vercel and that the domain is set up.";
  }
  const reported = Boolean(c.last_report_at);
  if (!problem && !reported) problem = "It answers as a copy but hasn't reported yet: open its address once in a browser (it reports as it is used), then check again. If it still doesn't, check ORCHESTRA_BACK_OFFICE_URL and ORCHESTRA_COPY_SECRET.";
  const ready = answers && isCopy && reported;
  // Once its report says the first admin has signed in, the link has been used: nothing to send.
  const invite = ready && c.invite_sealed && !c.admin_in ? openCreds(c.invite_sealed)?.invite : null;
  const result = ready ? "working" : problem ?? "not ready";
  await acrossClients(async () => { await sql`update ops_copies set checked_at = now(), check_result = ${result} where client_id = ${clientId}`; });
  await logAccess(sql, by, "checked a copy", { tenant: clientId, detail: result.slice(0, 200) });
  return {
    ok: true as const, ready, answers, isCopy, reported, problem, adminSignedIn: c.admin_in,
    invite: invite ? { link: `${c.copy_url}/invite/${invite}`, name: c.admin_name, email: c.admin_email } : null,
  };
}

/** What the guide shows about a client's copy setup (never a secret). */
export async function setupState(sql: Sql, clientId: string) {
  const [c] = await acrossClients(async () => sql<{ copy_url: string | null; prepared_at: Date | null; admin_name: string | null; admin_email: string | null; checked_at: Date | null; check_result: string | null; last_report_at: Date | null }[]>`
    select copy_url, prepared_at, admin_name, admin_email, checked_at, check_result, last_report_at from ops_copies where client_id = ${clientId}`);
  return c ?? null;
}
