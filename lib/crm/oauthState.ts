import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { tenantId } from "../tenant.ts";

// The signed "state" every Sign in with … carries through the product's sign-in page and back: which product, which
// client and which signed-in person started it, valid for ten minutes. The callback accepts it only for that same
// person at that same client, so nobody can finish a sign-in someone else started.

const stateKey = () => createHash("sha256").update(`orchestra-oauth-state:${process.env.CREDENTIALS_KEY?.trim() || process.env.DATABASE_URL || "local"}`).digest();
const sign = (s: string) => createHmac("sha256", stateKey()).update(s).digest("base64url");

export function signState(kind: string, staffId: string, now = Date.now()): string {
  const body = Buffer.from(JSON.stringify({ k: kind, t: tenantId(), s: staffId, e: now + 10 * 60_000, n: randomBytes(9).toString("base64url") })).toString("base64url");
  return `${body}.${sign(body)}`;
}

export function readState(kind: string, state: string, staffId: string, now = Date.now()): boolean {
  const [body, mac] = String(state ?? "").split(".");
  if (!body || !mac) return false;
  const a = Buffer.from(sign(body)), b = Buffer.from(mac);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return false;
  try {
    const p = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as { k: string; t: string; s: string; e: number };
    return p.k === kind && p.t === tenantId() && p.s === staffId && p.e > now;
  } catch {
    return false;
  }
}
