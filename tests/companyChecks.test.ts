// Company checks (Dec 4, docs/EXPANSION.md Part B step 2; lib/companyChecks.ts).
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

const err = (r: unknown) => (r as { error?: string }).error ?? "";
const PDF = Buffer.from("%PDF-1.4\n% sample company document\n");
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("rest")]);

test("company checks: the list follows country and use case; details and documents; sent for review only when complete; never seen by another client", { skip }, async () => {
  const cc = await import("../lib/companyChecks.ts");
  const { withTenant } = await import("../lib/tenant.ts");
  await seed(raw!, new Date());
  const A = "savanna-check", B = "protea-check";
  await raw!`insert into tenants (id, name, kind, status, markets, country, use_case, checks) values
    (${A}, 'Savanna Check Ltd', 'fintech', 'onboarding', '{KE}', 'KE', 'payments_banking', 'pending'),
    (${B}, 'Protea Check', 'other', 'onboarding', '{ZA}', 'ZA', 'commerce', 'pending')`;
  try {
    // The list: Kenya's own documents and, for payments, the Central Bank's licence; South African online commerce needs no
    // licence; a market without its own list uses the general one; insurance in Nigeria needs NAICOM's.
    const names = async (m: string, u: string) => (await cc.requiredDocuments(sql!, m, u)).map((d) => d.name);
    assert.deepEqual(await names("KE", "payments_banking"), ["Certificate of incorporation (Business Registration Service)", "CR12 (directors and shareholders)", "KRA PIN certificate", "Licence from the Central Bank of Kenya (CBK)"]);
    assert.deepEqual(await names("ZA", "commerce"), ["CIPC registration certificate", "List of directors (CIPC)", "SARS tax number confirmation"]);
    assert.deepEqual(await names("UK", "telco"), ["Certificate of incorporation", "Register of directors and owners", "Licence from the communications regulator"]);
    assert.ok((await names("NG", "insurance")).includes("Licence from NAICOM"));
    // The list is data: a change in the database is used at once.
    await raw!`update company_document_types set name = 'KRA PIN certificate (sample)' where market = 'KE' and id = 'kra_pin'`;
    assert.ok((await names("KE", "gaming")).includes("KRA PIN certificate (sample)"));
    await raw!`update company_document_types set name = 'KRA PIN certificate' where market = 'KE' and id = 'kra_pin'`;

    await withTenant(A, async () => {
      let c = await cc.companyChecks(sql!);
      assert.equal(c.status, "draft");
      assert.ok(c.missing.includes("The registered company name") && c.missing.includes("CR12 (directors and shareholders)"));
      assert.match(err(await cc.submitChecks(sql!, "Wanjiru")), /Still needed/);
      // The progress the registration step and the console show (Dec 5): details, people, then each document.
      assert.equal(c.progress.given, 0);
      assert.deepEqual(c.progress.items.slice(0, 2).map((i) => [i.id, i.state]), [["details", "missing"], ["people", "missing"]]);
      assert.equal(c.progress.total, 2 + c.required.length);

      // Details: saved as a draft; a director and owners' shares.
      assert.ok((await cc.saveDetails(sql!, "Wanjiru", { registeredName: "Savanna Check Limited", registrationNumber: "PVT-ABC123", registeredAddress: "1 Riverside Drive, Nairobi",
        regulator: "Central Bank of Kenya", licenceNumber: "CBK/PSP/001", people: [{ name: "Wanjiru Kamau", role: "director_owner", share: 60 }, { name: "Otieno Odhiambo", role: "owner", share: 70 }, { name: "", role: "director" }] })).ok);
      c = await cc.companyChecks(sql!);
      assert.equal(c.details.people.length, 2, "an empty row is dropped");
      assert.ok(c.missing.includes("Owners' shares that add up to 100% or less"));
      assert.deepEqual([c.progress.items[0].state, c.progress.items[1].state], ["given", "missing"]);
      assert.match(c.progress.items[1].note!, /more than 100%/);

      // Uploads: the type is checked from the file itself, the size is limited, the item must be on the list.
      assert.match(err(await cc.uploadDocument(sql!, "Wanjiru", "cr12", { name: "x.pdf", type: "application/pdf", bytes: Buffer.from("not a pdf") })), /PDF, JPEG or PNG/);
      assert.match(err(await cc.uploadDocument(sql!, "Wanjiru", "cr12", { name: "x.pdf", type: "application/pdf", bytes: Buffer.concat([PDF, Buffer.alloc(cc.MAX_DOCUMENT_BYTES)]) })), /over 4 MB/);
      assert.match(err(await cc.uploadDocument(sql!, "Wanjiru", "cipc", { name: "x.pdf", type: "application/pdf", bytes: PDF })), /Choose which document/);
      const ids: number[] = [];
      for (const t of ["incorporation", "cr12", "kra_pin", "licence"]) {
        const up = await cc.uploadDocument(sql!, "Wanjiru", t, { name: `${t}.pdf`, type: "application/pdf", bytes: PDF });
        assert.ok(up.ok);
        ids.push((up as { id: number }).id);
      }
      assert.ok((await cc.uploadDocument(sql!, "Wanjiru", "cr12", { name: "cr12-page2.png", type: "image/png", bytes: PNG })).ok);
      // Kept encrypted: the stored text isn't the file.
      const [stored] = await raw!`select sealed from company_documents where tenant_id = ${A} and id = ${ids[0]}`;
      assert.ok(!stored.sealed.includes("PDF") && stored.sealed.startsWith("v1."));
      const opened = await cc.viewOwnDocument(sql!, "Wanjiru", ids[0]);
      assert.ok(opened!.bytes.equals(PDF));

      // Still the shares: corrected, then sent for review; locked afterwards.
      assert.match(err(await cc.submitChecks(sql!, "Wanjiru")), /Owners' shares/);
      assert.ok((await cc.saveDetails(sql!, "Wanjiru", { ...c.details, people: [{ name: "Wanjiru Kamau", role: "director_owner", share: 60 }, { name: "Otieno Odhiambo", role: "owner", share: 40 }] })).ok);
      const full = await cc.companyChecks(sql!);
      assert.deepEqual(full.missing, []);
      assert.equal(full.progress.given, full.progress.total, "everything given");
      assert.deepEqual(await cc.submitChecks(sql!, "Wanjiru"), { ok: true });
      assert.equal((await cc.companyChecks(sql!)).status, "submitted");
      assert.match(err(await cc.saveDetails(sql!, "Wanjiru", { registeredName: "Changed" })), /sent for review/);
      assert.match(err(await cc.uploadDocument(sql!, "Wanjiru", "cr12", { name: "x.pdf", type: "application/pdf", bytes: PDF })), /sent for review/);
      assert.match(err(await cc.removeDocument(sql!, "Wanjiru", ids[1])), /sent for review/);
    });

    // Every upload, view and the submission are in its activity log.
    const logs = (await raw!`select summary from audit_log where tenant_id = ${A} and tool = 'company_checks' order by id`).map((r) => r.summary as string);
    assert.equal(logs.filter((s) => s.startsWith("document uploaded")).length, 5);
    assert.ok(logs.some((s) => s.startsWith("document opened by Wanjiru")) && logs.some((s) => s.startsWith("company checks sent for review")));

    // Another client never sees them: not its own list, not by id (the wall refuses the row).
    const [doc] = await raw!`select id from company_documents where tenant_id = ${A} limit 1`;
    await withTenant(B, async () => {
      const c = await cc.companyChecks(sql!);
      assert.deepEqual(c.required.flatMap((r) => r.files), []);
      assert.equal(c.details.registeredName, "");
      assert.equal(await cc.viewOwnDocument(sql!, "Thabo", doc.id), null);
      assert.equal(await cc.openDocument(sql!, A, doc.id), null, "even naming the other client, the database wall refuses it");
      assert.match(err(await cc.removeDocument(sql!, "Thabo", doc.id)), /isn't there/);
    });

    // Removing (while a draft) hides the document and drops the file.
    await withTenant(B, async () => {
      const up = await cc.uploadDocument(sql!, "Thabo", "cipc", { name: "cipc.png", type: "image/png", bytes: PNG });
      assert.ok((await cc.removeDocument(sql!, "Thabo", (up as { id: number }).id)).ok);
      assert.equal(await cc.viewOwnDocument(sql!, "Thabo", (up as { id: number }).id), null);
    });
    const [gone] = await raw!`select sealed from company_documents where tenant_id = ${B}`;
    assert.equal(gone.sealed, "");
  } finally {
    for (const t of ["company_documents", "company_checks", "audit_log"]) await raw!`delete from ${raw!(t)} where tenant_id in (${A}, ${B})`;
    await raw!`delete from tenants where id in (${A}, ${B})`;
    await seed(raw!, new Date());
  }
});

test("company checks review: only Owners and Admins decide; approve only when nothing is missing; ask for more reopens; reject keeps everything off; every decision logged and emailed", { skip }, async () => {
  const cc = await import("../lib/companyChecks.ts");
  const rv = await import("../lib/backoffice/companyReview.ts");
  const { opsCan } = await import("../lib/backoffice/auth.ts");
  const { withTenant } = await import("../lib/tenant.ts");
  const { checkApiKey, createApiKey } = await import("../lib/api/keys.ts");
  await seed(raw!, new Date());
  const A = "kilima-review", B = "protea-review";
  const owner = { id: "o", name: "Tomi Owner", email: "t@o.example", role: "owner" as const, must_change: false };
  const sent: { to: string; subject: string; text: string }[] = [];
  const fetcher = (async (_u: string, init: RequestInit) => { const b = JSON.parse(String(init.body)); sent.push({ to: b.To, subject: b.Subject, text: b.TextBody }); return new Response(JSON.stringify({ MessageID: "m" }), { status: 200 }); }) as typeof fetch;
  process.env.POSTMARK_SERVER_TOKEN = "test-token";
  process.env.ORCHESTRA_NOTIFY_FROM = "notify@orkestra.example";
  await raw!`insert into tenants (id, name, kind, status, markets, country, use_case, checks) values
    (${A}, 'Kilima Pay', 'fintech', 'onboarding', '{KE}', 'KE', 'payments_banking', 'pending'),
    (${B}, 'Protea Shop', 'other', 'onboarding', '{ZA}', 'ZA', 'commerce', 'pending')`;
  await raw!`insert into staff_users (tenant_id, id, name, email, role) values (${A}, 'kilima-admin', 'Achieng Otieno', 'achieng@kilima.example', 'operations_admin'),
    (${A}, 'kilima-agent', 'Baraka', 'baraka@kilima.example', 'support_agent')`;
  try {
    // Who decides: Owners and Admins only.
    assert.ok(opsCan("owner", "company_checks_decide") && opsCan("admin", "company_checks_decide"));
    assert.ok(!opsCan("support", "company_checks_decide") && !opsCan("finance", "company_checks_decide"));

    const key = await withTenant(A, () => createApiKey(sql!, "Key", "Achieng"));
    // The queue: both wait; the one sent for review comes first.
    await withTenant(A, async () => {
      await cc.saveDetails(sql!, "Achieng", { registeredName: "Kilima Pay Limited", registrationNumber: "PVT-K1", registeredAddress: "Mombasa Road, Nairobi", regulator: "CBK", licenceNumber: "CBK/1", people: [{ name: "Achieng Otieno", role: "director_owner", share: 100 }] });
      for (const t of ["incorporation", "cr12", "kra_pin"]) assert.ok((await cc.uploadDocument(sql!, "Achieng", t, { name: `${t}.pdf`, type: "application/pdf", bytes: PDF })).ok);
    });
    let q = await rv.checksQueue(sql!);
    const mine = () => q.filter((r) => r.id === A || r.id === B).map((r) => r.id);
    assert.deepEqual(q.find((r) => r.id === A)!.missing, ["Licence from the Central Bank of Kenya (CBK)"]);

    // Approve is refused while something is missing; a note is needed to ask for more or reject; unknown decisions refused.
    assert.match(err(await rv.decideChecks(sql!, owner, A, "approved", "", fetcher)), /Still missing: Licence/);
    assert.match(err(await rv.decideChecks(sql!, owner, A, "more", " ", fetcher)), /Say what/);
    assert.match(err(await rv.decideChecks(sql!, owner, A, "rejected", "", fetcher)), /Say why/);
    assert.match(err(await rv.decideChecks(sql!, owner, A, "maybe", "x", fetcher)), /Unknown/);

    // The licence was checked on the regulator's own register: marked as seen elsewhere, it counts as given.
    await withTenant(A, async () => assert.match(err(await cc.markSeen(sql!, "Tomi Owner", "licence", "")), /Say where/));
    await withTenant(A, async () => assert.ok((await cc.markSeen(sql!, "Tomi Owner", "licence", "CBK's public register of payment service providers")).ok));
    await withTenant(A, async () => { await cc.submitChecks(sql!, "Achieng"); });
    q = await rv.checksQueue(sql!);
    assert.deepEqual(mine(), [A, B], "sent for review comes before a draft");
    assert.deepEqual(q.find((r) => r.id === A)!.missing, []);

    // Ask for more: the note reaches the admin (emailed, on the page), the checks open again, the key still refused.
    const more = await rv.decideChecks(sql!, owner, A, "more", "The CR12 is older than three months: upload a current one.", fetcher);
    assert.deepEqual(more, { ok: true, emailed: 1, practice: false });
    assert.equal(sent.length, 1);
    assert.equal(sent[0].to, "achieng@kilima.example", "the operations admin only, not the support agent");
    assert.match(sent[0].text, /older than three months/);
    await withTenant(A, async () => {
      const c = await cc.companyChecks(sql!);
      assert.equal(c.status, "draft");
      assert.equal(c.approval, "pending");
      assert.equal(c.decision, "more");
      assert.match(c.decisionNote!, /CR12/);
      assert.ok((await cc.uploadDocument(sql!, "Achieng", "cr12", { name: "cr12-new.pdf", type: "application/pdf", bytes: PDF })).ok, "open again for the company");
      assert.deepEqual(await cc.submitChecks(sql!, "Achieng"), { ok: true });
    });
    assert.equal(await checkApiKey(sql!, `Bearer ${key.key}`), null);

    // Approve: the key works, and it can't be decided again.
    const ok = await rv.decideChecks(sql!, owner, A, "approved", "", fetcher);
    assert.equal(ok.ok, true);
    assert.match(sent.at(-1)!.subject, /approved/);
    assert.ok(await checkApiKey(sql!, `Bearer ${key.key}`));
    assert.match(err(await rv.decideChecks(sql!, owner, A, "rejected", "Changed my mind", fetcher)), /already approved/);
    assert.ok(!(await rv.checksQueue(sql!)).some((r) => r.id === A), "an approved company leaves the queue");

    // Reject: locked, stays off, at the end of the queue; asking for more opens it again. Practice mode: recorded, not sent.
    delete process.env.POSTMARK_SERVER_TOKEN;
    await raw!`insert into staff_users (tenant_id, id, name, email, role) values (${B}, 'protea-admin', 'Thabo', 'thabo@protea.example', 'operations_admin')`;
    assert.deepEqual(await rv.decideChecks(sql!, owner, B, "rejected", "We couldn't confirm the company's registration.", fetcher), { ok: true, emailed: 1, practice: true });
    assert.equal(sent.length, 2, "nothing sent in practice mode");
    await withTenant(B, async () => {
      assert.equal((await cc.companyChecks(sql!)).status, "submitted");
      assert.match(err(await cc.saveDetails(sql!, "Thabo", { registeredName: "x" })), /sent for review/);
    });
    assert.equal(q.length > 0 && (await rv.checksQueue(sql!)).find((r) => r.id === B)!.checks, "rejected");
    assert.match(err(await rv.decideChecks(sql!, owner, B, "approved", "", fetcher)), /turned down/);
    assert.ok((await rv.decideChecks(sql!, owner, B, "more", "Send the CIPC certificate again, please.", fetcher)).ok);
    await withTenant(B, async () => assert.equal((await cc.companyChecks(sql!)).status, "draft"));

    // Every decision is in the access log with the person's name, and in the client's own activity log.
    const access = (await raw!`select who, action, detail from ops_access_log where tenant_id = ${A} order by id`).map((r) => `${r.who}: ${r.action}`);
    assert.deepEqual(access, ["Tomi Owner: asked a company for more", "Tomi Owner: approved a company's checks"]);
    const logs = (await raw!`select summary from audit_log where tenant_id = ${A} and tool = 'company_checks' order by id`).map((r) => r.summary as string);
    assert.ok(logs.some((s) => s.startsWith("Licence from the Central Bank of Kenya (CBK) marked as seen elsewhere")));
    assert.ok(logs.some((s) => s.startsWith("company checks returned: more needed by Orkestra")) && logs.some((s) => s.startsWith("company checks approved by Orkestra")));

    // A client the Orkestra team set up (no checks) has nothing to decide.
    assert.match(err(await rv.decideChecks(sql!, owner, "demo", "approved", "", fetcher)), /no company checks waiting/);
  } finally {
    delete process.env.POSTMARK_SERVER_TOKEN;
    delete process.env.ORCHESTRA_NOTIFY_FROM;
    for (const t of ["company_documents", "company_checks", "audit_log", "api_keys", "staff_users"]) await raw!`delete from ${raw!(t)} where tenant_id in (${A}, ${B})`;
    await raw!`delete from ops_access_log where tenant_id in (${A}, ${B})`;
    await raw!`delete from tenants where id in (${A}, ${B})`;
    await seed(raw!, new Date());
  }
});
