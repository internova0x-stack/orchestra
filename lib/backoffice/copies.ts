import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { Sql } from "../db.ts";
import { openCreds, sealCreds } from "../crm/credentials.ts";
import { acrossClients } from "../tenant.ts";
import { logAccess, type OpsUser } from "./auth.ts";

// Dedicated copies reporting to the back office (docs/DEDICATED-COPIES.md, step 2). A dedicated client gets a copy secret
// in the back office (shown once, kept sealed); its copy signs each report with it (Orchestra-Signature: t=…,v1=…, HMAC
// of "t.body", as webhooks are signed) and sends it to POST /api/v1/copies/report with Orchestra-Copy: its client id.
// A report that is unsigned, wrongly signed, older than 5 minutes, from an unknown copy or from a client that isn't
// dedicated is refused (and noted on the copy when the copy is known). Reports hold figures only.

const MAX_SKEW_S = 300;
const MAX_BYTES = 200_000;

/** A new secret for a dedicated client's copy, shown once with the settings to paste into the copy. Replaces any earlier one. */
export async function newCopySecret(sql: Sql, by: OpsUser, clientId: string) {
  const out = await acrossClients(async () => {
    const [c] = await sql<{ hosting: string }[]>`select hosting from tenants where id = ${clientId}`;
    if (!c) return "missing" as const;
    if (c.hosting !== "dedicated") return "shared" as const;
    const secret = `ocs_${randomBytes(24).toString("base64url")}`;
    await sql`insert into ops_copies (client_id, secret_sealed, secret_last4, created_by) values (${clientId}, ${sealCreds({ secret })}, ${secret.slice(-4)}, ${by.name})
      on conflict (client_id) do update set secret_sealed = excluded.secret_sealed, secret_last4 = excluded.secret_last4, created_by = excluded.created_by, created_at = now()`;
    return secret;
  });
  if (out === "missing") return { ok: false as const, error: "No such client." };
  if (out === "shared") return { ok: false as const, error: "Only a dedicated client has a copy (change its hosting first)." };
  await logAccess(sql, by, "created a copy secret", { tenant: clientId, detail: `ending ${out.slice(-4)}` });
  return { ok: true as const, secret: out };
}

export interface CopyState {
  client_id: string; secret_last4: string; created_by: string; created_at: Date; last_report_at: Date | null;
  version: string | null; last_refused_at: Date | null; last_refused: string | null; report: unknown;
}

export async function copyStates(sql: Sql): Promise<CopyState[]> {
  return acrossClients(async () => sql<CopyState[]>`select client_id, secret_last4, created_by, created_at, last_report_at, version,
    last_refused_at, last_refused, report from ops_copies`);
}

function signatureOk(secret: string, header: string | null, body: string, now: number): boolean {
  const m = /^t=(\d{9,12}),v1=([0-9a-f]{64})$/.exec(header ?? "");
  if (!m) return false;
  if (Math.abs(now / 1000 - Number(m[1])) > MAX_SKEW_S) return false;
  const want = Buffer.from(createHmac("sha256", secret).update(`${m[1]}.${body}`).digest("hex"));
  const got = Buffer.from(m[2]);
  return want.length === got.length && timingSafeEqual(want, got);
}

/** A copy's report arriving at the shared platform. */
export async function receiveReport(sql: Sql, copyId: string | null, signature: string | null, body: string, now = Date.now()) {
  if (!copyId || !/^[a-z0-9][a-z0-9-]{1,39}$/.test(copyId)) return { ok: false as const, status: 401, error: "unknown_copy" };
  return acrossClients(async () => {
    const [c] = await sql<{ secret_sealed: string; hosting: string }[]>`select o.secret_sealed, t.hosting from ops_copies o join tenants t on t.id = o.client_id where o.client_id = ${copyId}`;
    if (!c) return { ok: false as const, status: 401, error: "unknown_copy" };
    const refuse = async (status: number, error: string) => {
      await sql`update ops_copies set last_refused_at = now(), last_refused = ${error} where client_id = ${copyId}`;
      return { ok: false as const, status, error };
    };
    if (c.hosting !== "dedicated") return refuse(403, "not_dedicated");
    const secret = openCreds(c.secret_sealed)?.secret;
    if (!secret || !signatureOk(secret, signature, body, now)) return refuse(401, "bad_signature");
    if (body.length > MAX_BYTES) return refuse(413, "too_large");
    let r: { version?: unknown; activity?: unknown; issues?: unknown; billing?: unknown; client?: unknown; checklist?: unknown };
    try { r = JSON.parse(body); } catch { return refuse(400, "not_json"); }
    if (!r || typeof r !== "object" || !r.activity || !Array.isArray(r.issues) || !r.billing) return refuse(400, "incomplete");
    const version = typeof r.version === "string" ? r.version.slice(0, 40) : null;
    await sql`update ops_copies set last_report_at = now(),
      report = ${sql.json({ client: r.client ?? null, activity: r.activity, issues: r.issues, billing: r.billing, checklist: r.checklist ?? null } as never)},
      version = ${version}, last_refused = null, last_refused_at = null where client_id = ${copyId}`;
    // The answer tells the copy the status the back office holds for it (a pause, resume or go live reaches it this way).
    const [t] = await sql<{ status: string; pause_reason: string | null }[]>`select status, pause_reason from tenants where id = ${copyId}`;
    return { ok: true as const, instructions: { status: t.status, pauseReason: t.pause_reason } };
  });
}

// ---------------------------------------------------------------- reading the latest reports (step 3)

/** A dedicated client's latest report, as the back office uses it (never inside a copy itself, which reads its own records). */
export interface Latest { at: Date | null; secret: boolean; version: string | null; report: Record<string, unknown> | null }

export async function latestReport(sql: Sql, clientId: string): Promise<Latest> {
  const [r] = await acrossClients(async () => sql<{ last_report_at: Date | null; version: string | null; report: Record<string, unknown> | null }[]>`
    select last_report_at, version, report from ops_copies where client_id = ${clientId}`);
  return { at: r?.last_report_at ?? null, secret: Boolean(r), version: r?.version ?? null, report: r?.report ?? null };
}

export const STALE_HOURS = 2;
export const hoursSince = (d: Date | null, now = Date.now()) => (d ? Math.floor((now - new Date(d).getTime()) / 3_600_000) : null);

// ---------------------------------------------------------------- versions (step 5)

/**
 * The version the shared platform runs (Vercel's commit), and since when: recorded the first time a request sees a new one.
 * Copies follow the same branch and update by themselves (Tomi, Dec 1: "Automatically"), so a copy still reporting a
 * different version an hour after the platform's changed has most likely failed to update.
 */
export async function platformVersion(sql: Sql): Promise<{ sha: string; since: Date }> {
  const sha = (process.env.VERCEL_GIT_COMMIT_SHA ?? "local").slice(0, 12);
  return acrossClients(async () => {
    const [row] = await sql<{ value: string }[]>`select value from app_meta where key = 'platform_version'`;
    const was = row ? (JSON.parse(row.value) as { sha: string; since: string }) : null;
    if (was?.sha === sha) return { sha, since: new Date(was.since) };
    const since = new Date();
    await sql`insert into app_meta (key, value) values ('platform_version', ${JSON.stringify({ sha, since: since.toISOString() })})
      on conflict (key) do update set value = excluded.value`;
    return { sha, since };
  });
}

export const UPDATE_GRACE_MS = 3_600_000;

/** Whether a copy's reported version is behind the platform's (only judged once it has reported after the grace hour). */
export function copyBehind(copy: { version: string | null; at: Date | null }, platform: { sha: string; since: Date }): boolean {
  if (!copy.version || !copy.at || platform.sha === "local" || copy.version === platform.sha) return false;
  return new Date(copy.at).getTime() > platform.since.getTime() + UPDATE_GRACE_MS;
}
