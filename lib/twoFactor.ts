import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import QRCode from "qrcode";
import type { Sql } from "./db.ts";
import { acrossClients, tenantId } from "./tenant.ts";
import { openCreds, sealCreds } from "./crm/credentials.ts";
import type { Staff } from "./auth.ts";

// Two-factor sign-in for the console (Dec 5, Tomi chose two-factor over single sign-on first). After the right password,
// a person who has turned it on types the 6-digit code from an authenticator app (time-based codes, RFC 6238: SHA-1,
// 30 seconds, 6 digits, the standard every authenticator app reads), or one of their one-use recovery codes. The secret
// is kept encrypted (the same sealing as a bank's helpdesk credentials); recovery codes only as hashes; a code is
// accepted once. A company's operations or IT admins can require it for everyone (Team page): until someone has set it
// up, their console shows only their Account page. An admin can reset it for someone who lost their phone.

export const STEP_SECONDS = 30;
export const DIGITS = 6;
/** One step either side, for a phone's clock that is a little off. */
const WINDOW = 1;
const RECOVERY_CODES = 10;
/** How long the second step waits after the right password, and how many wrong codes it takes. */
export const CHALLENGE_MINUTES = 5;
export const CHALLENGE_TRIES = 5;
export const ISSUER = "Orkestra";

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function base32(buf: Buffer): string {
  let bits = 0, value = 0, out = "";
  for (const b of buf) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

export function fromBase32(s: string): Buffer {
  const clean = s.toUpperCase().replace(/[\s=]/g, "");
  let bits = 0, value = 0;
  const out: number[] = [];
  for (const c of clean) {
    const v = B32.indexOf(c);
    if (v < 0) throw new Error("not base32");
    value = (value << 5) | v;
    bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}

/** The code an authenticator app shows for a secret at a time step (RFC 4226 / 6238). */
export function totpCode(secret: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const h = createHmac("sha1", fromBase32(secret)).update(counter).digest();
  const o = h[h.length - 1] & 15;
  const n = ((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(n % 10 ** DIGITS).padStart(DIGITS, "0");
}

export const stepAt = (now = Date.now()) => Math.floor(now / 1000 / STEP_SECONDS);

/** The time step a typed code matches (within the window, and later than the last one used), or null. */
export function matchCode(secret: string, typed: string, lastStep: number | null, now = Date.now()): number | null {
  const code = typed.replace(/\s/g, "");
  if (!/^\d{6}$/.test(code)) return null;
  const at = stepAt(now);
  for (let d = -WINDOW; d <= WINDOW; d++) {
    const step = at + d;
    if (lastStep !== null && step <= lastStep) continue;
    const want = Buffer.from(totpCode(secret, step));
    if (timingSafeEqual(want, Buffer.from(code))) return step;
  }
  return null;
}

export const newRecoveryCodes = () => Array.from({ length: RECOVERY_CODES }, () => {
  const s = Array.from({ length: 10 }, () => "abcdefghjkmnpqrstuvwxyz23456789"[randomInt(31)]).join("");
  return `${s.slice(0, 5)}-${s.slice(5)}`;
});
export const recoveryHash = (c: string) => sha(`recovery:${c.toLowerCase().replace(/[^a-z0-9]/g, "")}`);

async function log(sql: Sql, staff: string | null, summary: string, kind: "identity" | "refusal" | "rule_edit" = "identity") {
  await sql`insert into audit_log (tenant_id, kind, tool, summary, staff) values (${tenantId()}, ${kind}, 'console_account', ${summary}, ${staff})`;
}

interface Row { id: string; name: string; email: string | null; totp_sealed: string | null; totp_pending_sealed: string | null; totp_on_at: Date | null; totp_last_step: string | null; recovery_hashes: string[] }
async function row(sql: Sql, id: string): Promise<Row | undefined> {
  const [u] = await sql<Row[]>`select id, name, email, totp_sealed, totp_pending_sealed, totp_on_at, totp_last_step, recovery_hashes
    from staff_users where tenant_id = ${tenantId()} and id = ${id}`;
  return u;
}

/**
 * Check a typed code for a person: an authenticator code (once per time step) or one of their recovery codes (once).
 * Saves what was used. "code" or "recovery" when it matched, else null.
 */
async function useCode(sql: Sql, u: Row, typed: unknown): Promise<"code" | "recovery" | null> {
  if (typeof typed !== "string" || typed.length > 40) return null;
  const secret = openCreds(u.totp_sealed)?.secret;
  if (secret && /^\s*\d{3}\s?\d{3}\s*$/.test(typed)) {
    const step = matchCode(secret, typed, u.totp_last_step === null ? null : Number(u.totp_last_step));
    if (step === null) return null;
    // Only one sign-in can spend a time step (two at once: the second finds it used).
    const [won] = await sql`update staff_users set totp_last_step = ${step} where tenant_id = ${tenantId()} and id = ${u.id}
      and (totp_last_step is null or totp_last_step < ${step}) returning id`;
    return won ? "code" : null;
  }
  const h = recoveryHash(typed);
  if (!u.recovery_hashes.includes(h)) return null;
  const [won] = await sql`update staff_users set recovery_hashes = array_remove(recovery_hashes, ${h})
    where tenant_id = ${tenantId()} and id = ${u.id} and ${h} = any(recovery_hashes) returning id`;
  return won ? "recovery" : null;
}

// ---------------------------------------------------------------- your own account (Account page)

/** Whether it's on for this person, how many recovery codes are left, and whether the company requires it. */
export async function twoFactorStatus(sql: Sql, staff: Staff) {
  const u = await row(sql, staff.id);
  const [t] = await acrossClients(async () => sql<{ require_two_factor: boolean }[]>`select require_two_factor from tenants where id = ${tenantId()}`);
  return { on: Boolean(u?.totp_on_at), since: u?.totp_on_at ?? null, recoveryLeft: u?.recovery_hashes.length ?? 0, required: Boolean(t?.require_two_factor) };
}

/** Start setting it up: a new secret (kept until confirmed with a code), shown as a QR code and as a key to type. */
export async function startTwoFactor(sql: Sql, staff: Staff) {
  const u = await row(sql, staff.id);
  if (!u) return { ok: false as const, error: "No such account." };
  if (u.totp_on_at) return { ok: false as const, error: "Two-factor is already on. Turn it off first to move it to another phone." };
  const secret = base32(randomBytes(20));
  await sql`update staff_users set totp_pending_sealed = ${sealCreds({ secret })} where tenant_id = ${tenantId()} and id = ${u.id}`;
  const label = `${ISSUER}:${u.email ?? u.name}`;
  const uri = `otpauth://totp/${encodeURIComponent(label)}?secret=${secret}&issuer=${encodeURIComponent(ISSUER)}&algorithm=SHA1&digits=${DIGITS}&period=${STEP_SECONDS}`;
  const qr = await QRCode.toString(uri, { type: "svg", margin: 1, errorCorrectionLevel: "M" });
  return { ok: true as const, key: secret.replace(/(.{4})/g, "$1 ").trim(), qr };
}

/** Confirm it with the first code from the app: it's on, and the recovery codes are shown once. */
export async function confirmTwoFactor(sql: Sql, staff: Staff, code: unknown) {
  const u = await row(sql, staff.id);
  const secret = openCreds(u?.totp_pending_sealed ?? null)?.secret;
  if (!u || !secret) return { ok: false as const, error: "Start again: press Set up two-factor." };
  const step = typeof code === "string" ? matchCode(secret, code, null) : null;
  if (step === null) return { ok: false as const, error: "That code doesn't match. Check the time on your phone is set automatically, and type the newest code." };
  const codes = newRecoveryCodes();
  await sql`update staff_users set totp_sealed = totp_pending_sealed, totp_pending_sealed = null, totp_on_at = now(), totp_last_step = ${step},
    recovery_hashes = ${codes.map(recoveryHash)} where tenant_id = ${tenantId()} and id = ${u.id}`;
  await log(sql, u.name, `two-factor turned on · ${u.name}`, "rule_edit");
  return { ok: true as const, recoveryCodes: codes };
}

/** New recovery codes (the old ones stop working), with a current code. */
export async function newRecovery(sql: Sql, staff: Staff, code: unknown) {
  const u = await row(sql, staff.id);
  if (!u?.totp_on_at) return { ok: false as const, error: "Two-factor isn't on." };
  if (!(await useCode(sql, u, code))) return { ok: false as const, error: "That code doesn't match." };
  const codes = newRecoveryCodes();
  await sql`update staff_users set recovery_hashes = ${codes.map(recoveryHash)} where tenant_id = ${tenantId()} and id = ${u.id}`;
  await log(sql, u.name, `two-factor recovery codes replaced · ${u.name}`, "rule_edit");
  return { ok: true as const, recoveryCodes: codes };
}

/** Turn it off, with a current code; not while the company requires it. */
export async function turnOffTwoFactor(sql: Sql, staff: Staff, code: unknown) {
  const u = await row(sql, staff.id);
  if (!u?.totp_on_at) return { ok: false as const, error: "Two-factor isn't on." };
  if ((await twoFactorStatus(sql, staff)).required) return { ok: false as const, error: "Your company requires two-factor. To move it to a new phone, ask an operations or IT admin to reset it, then set it up again." };
  if (!(await useCode(sql, u, code))) return { ok: false as const, error: "That code doesn't match." };
  await sql`update staff_users set totp_sealed = null, totp_pending_sealed = null, totp_on_at = null, totp_last_step = null, recovery_hashes = '{}'
    where tenant_id = ${tenantId()} and id = ${u.id}`;
  await log(sql, u.name, `two-factor turned off · ${u.name}`, "rule_edit");
  return { ok: true as const };
}

// ---------------------------------------------------------------- admins (Team page)

/** Require it for everyone in the company (operations or IT admins). */
export async function setRequired(sql: Sql, by: Staff, required: unknown) {
  if (typeof required !== "boolean") return { ok: false as const, error: "On or off?" };
  const tenant = tenantId();
  await acrossClients(async () => sql`update tenants set require_two_factor = ${required} where id = ${tenant}`);
  await log(sql, by.name, `two-factor ${required ? "required for everyone" : "no longer required"}`, "rule_edit");
  return { ok: true as const };
}

/** Someone lost their phone: their two-factor is cleared and they are signed out; they set it up again at next sign-in. */
export async function resetTwoFactor(sql: Sql, by: Staff, id: string) {
  const u = await row(sql, id);
  if (!u) return { ok: false as const, error: "No such account." };
  if (u.id === by.id) return { ok: false as const, error: "Ask another admin to reset your own two-factor." };
  await sql`update staff_users set totp_sealed = null, totp_pending_sealed = null, totp_on_at = null, totp_last_step = null, recovery_hashes = '{}'
    where tenant_id = ${tenantId()} and id = ${u.id}`;
  await sql`delete from staff_sessions where tenant_id = ${tenantId()} and staff_id = ${u.id}`;
  await log(sql, by.name, `two-factor reset · ${u.name}`, "rule_edit");
  return { ok: true as const };
}

// ---------------------------------------------------------------- signing in (lib/auth.ts)

/** After the right password, for someone with two-factor on: a one-use ticket for the second step. */
export async function startChallenge(sql: Sql, tenant: string, staffId: string): Promise<string> {
  const ticket = randomBytes(32).toString("base64url");
  await sql`delete from sign_in_challenges where tenant_id = ${tenant} and (staff_id = ${staffId} or expires_at < now())`;
  await sql`insert into sign_in_challenges (token_hash, tenant_id, staff_id, expires_at)
    values (${sha(ticket)}, ${tenant}, ${staffId}, ${new Date(Date.now() + CHALLENGE_MINUTES * 60_000)})`;
  return ticket;
}

/**
 * The second step: the ticket and a code. The person (to start a session for) when it matches; a reason otherwise.
 * Runs once the ticket has named the client (lib/auth.ts finishSignIn).
 */
export async function answerChallenge(sql: Sql, ticket: string, code: unknown) {
  const [c] = await sql<{ staff_id: string; wrong: number; expired: boolean }[]>`select staff_id, wrong, expires_at < now() as expired
    from sign_in_challenges where tenant_id = ${tenantId()} and token_hash = ${sha(ticket)}`;
  if (!c || c.expired) return { ok: false as const, again: true, error: "That took too long. Sign in again." };
  const u = await row(sql, c.staff_id);
  if (!u?.totp_on_at) return { ok: false as const, again: true, error: "Sign in again." };
  const used = await useCode(sql, u, code);
  if (!used) {
    const wrong = c.wrong + 1;
    if (wrong >= CHALLENGE_TRIES) await sql`delete from sign_in_challenges where tenant_id = ${tenantId()} and token_hash = ${sha(ticket)}`;
    else await sql`update sign_in_challenges set wrong = ${wrong} where tenant_id = ${tenantId()} and token_hash = ${sha(ticket)}`;
    await log(sql, null, `console sign-in: wrong two-factor code · ${u.name}`, "refusal");
    return wrong >= CHALLENGE_TRIES
      ? { ok: false as const, again: true, error: "Too many wrong codes. Sign in again." }
      : { ok: false as const, again: false, error: "That code doesn't match. Type the newest code from your app, or a recovery code." };
  }
  await sql`delete from sign_in_challenges where tenant_id = ${tenantId()} and token_hash = ${sha(ticket)}`;
  const left = used === "recovery" ? u.recovery_hashes.length - 1 : null;
  if (used === "recovery") await log(sql, u.name, `signed in with a two-factor recovery code · ${left} left`);
  return { ok: true as const, staffId: u.id, recoveryLeft: left };
}
