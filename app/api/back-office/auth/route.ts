import { db } from "@/lib/db.ts";
import { ensureSeeded } from "@/lib/seed.ts";
import { changeOpsPassword, consoleRecoverer, currentOps, finishOpsSignIn, opsCookie, opsNeedsSetup, opsSignIn, opsSignOut, ownersForRecovery, resetOwnerFromConsole, OPS_ROLE_NAME, OPS_PERMISSIONS, opsCan, setupFirstOwner } from "@/lib/backoffice/auth.ts";
import { tenantRequest } from "@/lib/tenant.ts";
import { confirmOpsTwoFactor, newOpsRecovery, opsTwoFactorStatus, startOpsTwoFactor } from "@/lib/backoffice/twoFactor.ts";
import { isCopy, notInCopy } from "@/lib/copy.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Who is signed in to the back office (and what they may do), or whether it still needs its first Owner. */
async function handleGET(req: Request) {
  if (isCopy()) return notInCopy(); // a dedicated copy has no Demo bank, simulated bank or back office (lib/copy.ts)
  if (!process.env.DATABASE_URL) return Response.json({ error: "not_configured" }, { status: 503 });
  const sql = db();
  await ensureSeeded(sql);
  const me = await currentOps(sql, req);
  const needsSetup = me ? false : await opsNeedsSetup(sql);
  // For the first Owner, or an Owner who forgot their password: whether this browser is signed in to the console as a
  // Demo bank operations admin (only then are the Owners listed, for the reset form).
  const consoleAdmin = me ? null : await consoleRecoverer(sql, req).then((s) => s?.name ?? null);
  const owners = consoleAdmin && !needsSetup ? (await ownersForRecovery(sql, req)).map((o) => ({ id: o.id, label: `${o.name} (${o.email})` })) : [];
  return Response.json({
    needsSetup, consoleAdmin, owners,
    me: me ? { ...me, roleName: OPS_ROLE_NAME[me.role], can: Object.fromEntries(Object.keys(OPS_PERMISSIONS).map((p) => [p, opsCan(me.role, p as keyof typeof OPS_PERMISSIONS)])) } : null,
  }, { headers: { "Cache-Control": "no-store" } });
}

/** Sign in, set up the first Owner, sign out, or change one's own password. */
async function handlePOST(req: Request) {
  if (isCopy()) return notInCopy(); // a dedicated copy has no Demo bank, simulated bank or back office (lib/copy.ts)
  if (!process.env.DATABASE_URL) return Response.json({ ok: false, error: "The database isn't connected." }, { status: 503 });
  const origin = req.headers.get("origin");
  if (origin && origin !== new URL(req.url).origin) return Response.json({ ok: false, error: "forbidden" }, { status: 403 });
  const sql = db();
  await ensureSeeded(sql);
  const body = (await req.json().catch(() => ({}))) as { action?: string; name?: unknown; email?: unknown; password?: unknown; owner?: unknown; current?: unknown; next?: unknown; ticket?: unknown; code?: unknown };
  // Two-factor (Dec 5, lib/backoffice/twoFactor.ts): the code after the password; setting it up (required for everyone); new recovery codes.
  if (body.action === "code") {
    const out = await finishOpsSignIn(sql, body.ticket, body.code, req.headers.get("user-agent"));
    if (!out.ok) return Response.json(out, { status: 401 });
    return Response.json({ ok: true, recoveryLeft: out.recoveryLeft }, { headers: { "Set-Cookie": opsCookie(out.token, req) } });
  }
  if (body.action === "tf_status" || body.action === "tf_start" || body.action === "tf_confirm" || body.action === "tf_recovery") {
    const me = await currentOps(sql, req);
    if (!me) return Response.json({ ok: false, error: "Sign in to the back office first." }, { status: 401 });
    if (me.must_change) return Response.json({ ok: false, error: "Choose a new password first." }, { status: 403 });
    const out = body.action === "tf_status" ? { ok: true as const, ...(await opsTwoFactorStatus(sql, me)) }
      : body.action === "tf_start" ? await startOpsTwoFactor(sql, me)
      : body.action === "tf_confirm" ? await confirmOpsTwoFactor(sql, me, body.code)
      : await newOpsRecovery(sql, me, body.code);
    return Response.json(out, { status: out.ok ? 200 : 400 });
  }
  if (body.action === "signout") {
    await opsSignOut(sql, req);
    return Response.json({ ok: true }, { headers: { "Set-Cookie": opsCookie("", req, 0) } });
  }
  if (body.action === "password") {
    const me = await currentOps(sql, req);
    if (!me) return Response.json({ ok: false, error: "Sign in to the back office first." }, { status: 401 });
    const out = await changeOpsPassword(sql, me, body.current, body.next);
    return Response.json(out, { status: out.ok ? 200 : 400 });
  }
  if (body.action === "recover") {
    const out = await resetOwnerFromConsole(sql, req, body);
    if (!out.ok) return Response.json(out, { status: 400 });
    const s = await opsSignIn(sql, out.email, body.password, req.headers.get("user-agent"));
    if (!s.ok) return Response.json(s, { status: 401 });
    if (!s.token) return Response.json({ ok: false, error: "Sign in again." }, { status: 401 }); // two-factor was just cleared, so this doesn't happen
    return Response.json({ ok: true }, { headers: { "Set-Cookie": opsCookie(s.token, req) } });
  }
  if (body.action === "setup") {
    const out = await setupFirstOwner(sql, req, body);
    if (!out.ok) return Response.json(out, { status: 400 });
  } else if (body.action !== "signin") {
    return Response.json({ ok: false, error: "Unknown action." }, { status: 400 });
  }
  const s = await opsSignIn(sql, body.email, body.password, req.headers.get("user-agent"));
  if (!s.ok) return Response.json(s, { status: 401 });
  if ("twoFactor" in s && s.twoFactor) return Response.json({ ok: true, twoFactor: true, ticket: s.ticket });
  return Response.json({ ok: true }, { headers: { "Set-Cookie": opsCookie(s.token!, req) } });
}

export const GET = tenantRequest(handleGET);
export const POST = tenantRequest(handlePOST);
