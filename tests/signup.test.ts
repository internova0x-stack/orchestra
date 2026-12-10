// Self-serve sign-up (Dec 4, docs/EXPANSION.md Part B step 1; lib/signup.ts).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import postgres from "postgres";
import { walled } from "../lib/wall.ts";
import { seed } from "../lib/seed.ts";

const url = process.env.TEST_DATABASE_URL;
const raw = url ? postgres(url, { prepare: false, onnotice: () => {} }) : null;
const sql = raw ? walled(raw) : null;
const skip = !sql && "TEST_DATABASE_URL not set";
after(async () => { await raw?.end(); });

const form = (over: Record<string, unknown> = {}) => ({ company: "Savanna Pay Ltd", address: "Riverside Drive 14, Nairobi", website: "https://www.SavannaPay.example/", market: "KE", useCase: "payments_banking", name: "Wanjiru Kamau", email: "wanjiru@savannapay.example", password: "savanna-pass-1", ...over });

test("sign-up: checked, limited, confirmed by email into a client in onboarding whose checks wait; nothing works or goes live before approval", { skip }, async () => {
  const su = await import("../lib/signup.ts");
  const auth = await import("../lib/auth.ts");
  const cl = await import("../lib/backoffice/clients.ts");
  const ob = await import("../lib/backoffice/onboarding.ts");
  const { checkApiKey, createApiKey } = await import("../lib/api/keys.ts");
  const { withTenant } = await import("../lib/tenant.ts");
  const docs = await import("../lib/companyDocuments.ts");
  // Company checks are off for every use case for now (Tomi, Dec 10); this test turns them on for payments and banking
  // to check that they still hold everything back when a use case is listed again.
  assert.equal(docs.checksNeeded("payments_banking"), false, "no use case has company checks by default");
  docs.CHECKED_USE_CASES.push("payments_banking");
  await seed(raw!, new Date());
  await raw!`delete from signups`;
  await raw!`delete from app_meta where key = 'signup_settings'`;
  delete process.env.RESEND_API_KEY;
  const owner = { id: "o", name: "Tomi Owner", email: "t@o.example", role: "owner" as const, must_change: false };
  let client = "";
  try {
    // The form is checked: market, use case, a work email (free domains refused), a password.
    assert.equal((await su.requestSignup(sql!, form({ market: "XX" }), "v1") as { field?: string }).field, "market");
    assert.equal((await su.requestSignup(sql!, form({ useCase: "" }), "v1") as { field?: string }).field, "useCase");
    // Easy onboarding (Dec 10): the company's address and website are asked for; a website is kept as its home page's address.
    assert.equal((await su.requestSignup(sql!, form({ address: "" }), "v1") as { field?: string }).field, "address");
    assert.equal((await su.requestSignup(sql!, form({ website: "not a website" }), "v1") as { field?: string }).field, "website");
    assert.equal(su.cleanWebsite("savannapay.example"), "https://savannapay.example");
    assert.equal(su.cleanWebsite("http://Shop.Example/ke/"), "https://shop.example/ke");
    assert.equal(su.cleanWebsite("javascript:alert(1)"), null);
    assert.match((await su.requestSignup(sql!, form({ email: "wanjiru@gmail.com" }), "v1") as { error: string }).error, /work email/);
    assert.equal((await su.requestSignup(sql!, form({ password: "short" }), "v1") as { field?: string }).field, "password");
    const [{ n: none }] = await raw!`select count(*)::int as n from signups`;
    assert.equal(none, 0, "nothing stored for a refused form");

    // A good one: stored (practice mode: no Postmark), nothing created yet; the link comes by email.
    const sent: { to: string; text: string }[] = [];
    process.env.RESEND_API_KEY = "test-token";
    process.env.ORCHESTRA_NOTIFY_FROM = "hello@orkestra.example";
    const fetcher = (async (_u: string, init: { body: string }) => { const b = JSON.parse(init.body); sent.push({ to: b.to, text: b.text }); return new Response(JSON.stringify({ id: "m1" }), { status: 200 }); }) as unknown as typeof fetch;
    assert.deepEqual(await su.requestSignup(sql!, form(), "v1", fetcher), { ok: true, practice: false });
    assert.equal(sent.length, 1);
    assert.equal(sent[0].to, "wanjiru@savannapay.example");
    const token = sent[0].text.match(/get-started\/confirm\/([A-Za-z0-9_-]+)/)![1];
    const [{ n: t0 }] = await raw!`select count(*)::int as n from tenants where name = 'Savanna Pay Ltd'`;
    assert.equal(t0, 0, "no client before the email is confirmed");
    const [row] = await raw!`select token_hash, password_hash from signups where email = 'wanjiru@savannapay.example'`;
    assert.ok(row.token_hash !== token && row.password_hash && !row.password_hash.includes("savanna-pass-1"), "only hashes are stored");

    // Confirmed: a client in onboarding, checks pending, its market and home country, the standard rules, its first admin.
    assert.equal(await su.signupNeedsChecks(sql!, token), true, "a payments company has the company step");
    const done = await su.confirmSignup(sql!, token);
    assert.ok(done.ok && done.checks);
    assert.equal(await su.signupNeedsChecks(sql!, token), null, "a used link says nothing");
    client = (done as { client: string }).client;
    assert.equal(client, "savanna-pay-ltd");
    const [t] = await raw!`select status, checks, markets, country, use_case, kind from tenants where id = ${client}`;
    assert.deepEqual({ ...(await raw!`select address, website from tenants where id = ${client}`)[0] }, { address: "Riverside Drive 14, Nairobi", website: "https://www.savannapay.example" });
    // Starter from the price list in its own currency (Dec 10): Kenya, shillings.
    assert.equal((await raw!`select plan from tenants where id = ${client}`)[0].plan, "Starter");
    assert.deepEqual({ ...(await raw!`select value, unit from rules where tenant_id = ${client} and id = 'billing_platform_fee'`)[0] }, { value: "19500", unit: "KSh " });
    assert.deepEqual({ ...t }, { status: "onboarding", checks: "pending", markets: ["KE"], country: "KE", use_case: "payments_banking", kind: "fintech" });
    const [{ n: rules }] = await raw!`select count(*)::int as n from rules where tenant_id = ${client}`;
    assert.ok(rules > 50);
    const [admin] = await raw!`select role, tenant_id from staff_users where email = 'wanjiru@savannapay.example'`;
    assert.deepEqual({ ...admin }, { role: "operations_admin", tenant_id: client });
    assert.ok((await auth.signIn(sql!, "wanjiru@savannapay.example", "savanna-pass-1", null)).ok, "signs in with the password chosen at sign-up");
    assert.equal((await su.confirmSignup(sql!, token)).ok, false, "the link works once");

    // Before approval: an API key doesn't work, and it can't go live.
    const key = await withTenant(client, () => createApiKey(sql!, "Test key", "Wanjiru"));
    assert.equal(await checkApiKey(sql!, `Bearer ${key.key}`), null);
    assert.match((await ob.goLive(sql!, owner, client)).error!, /company checks must be approved/);
    const c = (await cl.listClients(sql!)).find((x) => x.id === client)!;
    assert.equal(c.checks, "pending");
    // Approved in the back office (only once nothing is missing): the key works.
    const rv = await import("../lib/backoffice/companyReview.ts");
    const cc = await import("../lib/companyChecks.ts");
    assert.match((await rv.decideChecks(sql!, owner, client, "approved", "")).error!, /Still missing/);
    await withTenant(client, async () => {
      await cc.saveDetails(sql!, "Tomi Owner (Orkestra)", { registeredName: "Savanna Pay Limited", registrationNumber: "PVT-1", registeredAddress: "Nairobi", regulator: "CBK", licenceNumber: "L1", people: [{ name: "Wanjiru Kamau", role: "director" }] });
      for (const d of (await cc.companyChecks(sql!)).required) assert.ok((await cc.markSeen(sql!, "Tomi Owner", d.id, "Seen on the registry's website")).ok);
    });
    assert.equal((await rv.decideChecks(sql!, owner, client, "approved", "")).ok, true);
    // Still exploring with sample data (lib/sampleData.ts): its real channels stay closed until that goes.
    assert.equal(await checkApiKey(sql!, `Bearer ${key.key}`), null, "closed while sample data is on");
    assert.match((await ob.goLive(sql!, owner, client)).error!, /sample data/);
    const sd = await import("../lib/sampleData.ts");
    assert.deepEqual(await withTenant(client, () => sd.removeSampleData(sql!, "Wanjiru Kamau")), { ok: true, removed: true });
    assert.ok(await checkApiKey(sql!, `Bearer ${key.key}`));
    assert.equal((await rv.decideChecks(sql!, owner, client, "approved", "")).ok, false, "only once");

    // Someone signing up again with an email that has an account: the same answer, a reminder to sign in, no account.
    assert.deepEqual(await su.requestSignup(sql!, form({ company: "Other Co" }), "v2", fetcher), { ok: true, practice: false });
    assert.match(sent.at(-1)!.text, /already have one/);
    const [again] = await raw!`select id from signups where company = 'Other Co'`;
    assert.match(((await su.createSignupAccount(sql!, owner, again.id)) as { error: string }).error, /already has an account/);

    // Limits: sign-ups an hour from one address, and in all.
    for (let i = 0; i < 3; i++) assert.ok((await su.requestSignup(sql!, form({ email: `p${i}@limit.example` }), "v9", fetcher)).ok);
    assert.match((await su.requestSignup(sql!, form({ email: "p9@limit.example" }), "v9", fetcher) as { error: string }).error, /Too many sign-ups from here/);
    assert.ok((await su.saveSignupSettings(sql!, owner, { perHour: 5 })).ok);
    assert.match((await su.requestSignup(sql!, form({ email: "q@limit.example" }), "v10", fetcher) as { error: string }).error, /busy/);

    // The blocked domains are a setting: changed in the back office.
    assert.ok((await su.saveSignupSettings(sql!, owner, { blockedDomains: "limit.example\ngmail.com", perHour: 100 })).ok);
    assert.match((await su.requestSignup(sql!, form({ email: "r@limit.example" }), "v11", fetcher) as { error: string }).error, /work email/);
    assert.equal((await su.saveSignupSettings(sql!, owner, { blockedDomains: "not a domain" })).ok, false);

    // Practice mode (no Postmark): not sent; the Orkestra team creates the account from the back office.
    delete process.env.RESEND_API_KEY;
    assert.deepEqual(await su.requestSignup(sql!, form({ company: "Protea Pay", market: "ZA", useCase: "insurance", email: "thabo@proteapay.example", name: "Thabo Nkosi" }), "v12"), { ok: true, practice: true });
    const w = (await su.waitingSignups(sql!)).find((x) => x.email === "thabo@proteapay.example")!;
    assert.equal(w.practice, true);
    const made = await su.createSignupAccount(sql!, owner, w.id);
    assert.ok(made.ok);
    const [p] = await raw!`select kind, use_case, checks, country from tenants where id = ${(made as { client: string }).client}`;
    // A use case without company checks (Dec 10): nothing waits for Orkestra's approval.
    assert.deepEqual({ ...p }, { kind: "other", use_case: "insurance", checks: "not_needed", country: "ZA" });
    assert.equal(made.ok && made.checks, false);
    assert.doesNotMatch((await ob.goLive(sql!, owner, "protea-pay")).error ?? "", /company checks/);
    const [log] = await raw!`select who from ops_access_log where action = 'created a signed-up company''s account' order by id desc limit 1`;
    assert.equal(log.who, "Tomi Owner");
    await raw!`delete from staff_users where email = 'thabo@proteapay.example'`;
    for (const tb of ["audit_log", "rule_changes", "rule_overrides", "rules", "ins_actions", "ins_claims", "ins_premiums", "ins_documents", "ins_wording", "ins_policies", "ins_customers", "ins_holders"]) await raw!`delete from ${raw!(tb)} where tenant_id = 'protea-pay'`;
    await raw!`delete from tenants where id = 'protea-pay'`;
  } finally {
    docs.CHECKED_USE_CASES.length = 0;
    delete process.env.RESEND_API_KEY;
    delete process.env.ORCHESTRA_NOTIFY_FROM;
    await raw!`delete from signups`;
    await raw!`delete from app_meta where key = 'signup_settings'`;
    if (client) {
      await raw!`delete from staff_sessions where tenant_id = ${client}`;
      await raw!`delete from staff_users where tenant_id = ${client}`;
      for (const tb of ["audit_log", "api_keys", "company_checks", "rule_changes", "rule_overrides", "rules"]) await raw!`delete from ${raw!(tb)} where tenant_id = ${client}`;
      await raw!`delete from ops_access_log where tenant_id in (${client}, 'protea-pay')`;
      await raw!`delete from tenants where id = ${client}`;
    }
    await raw!`delete from login_attempts where email like '%savannapay.example'`;
    await seed(raw!, new Date());
  }
});
