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

      // Details: saved as a draft; a director and owners' shares.
      assert.ok((await cc.saveDetails(sql!, "Wanjiru", { registeredName: "Savanna Check Limited", registrationNumber: "PVT-ABC123", registeredAddress: "1 Riverside Drive, Nairobi",
        regulator: "Central Bank of Kenya", licenceNumber: "CBK/PSP/001", people: [{ name: "Wanjiru Kamau", role: "director_owner", share: 60 }, { name: "Otieno Odhiambo", role: "owner", share: 70 }, { name: "", role: "director" }] })).ok);
      c = await cc.companyChecks(sql!);
      assert.equal(c.details.people.length, 2, "an empty row is dropped");
      assert.ok(c.missing.includes("Owners' shares that add up to 100% or less"));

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
      assert.deepEqual((await cc.companyChecks(sql!)).missing, []);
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
