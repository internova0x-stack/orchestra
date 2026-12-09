// Sandbox and Live (Dec 9, Tomi: "Sandbox as a mode"; lib/sandbox.ts): a signed-up company exploring with sample data sees
// one side of its console at a time; the Demo bank and clients without sample data have one side, and nothing is left out.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import postgres from "postgres";
import { walled } from "../lib/wall.ts";
import { seed } from "../lib/seed.ts";

const url = process.env.TEST_DATABASE_URL;
const raw = url ? postgres(url, { prepare: false, onnotice: () => {} }) : null;
const sql = raw ? walled(raw) : null;
const skip = !sql && "TEST_DATABASE_URL not set";
after(async () => { await raw?.end(); });

const T = "sandbox-test-co";
const said = [{ role: "user", content: "Where is my order?" }, { role: "assistant", content: [{ type: "text", text: "Let me look." }] }];
const req = (cookie?: string) => new Request("http://localhost/api/cases", { headers: cookie ? { cookie } : {} });

test("sandbox: sample conversations show only on the Sandbox side, real ones only on Live; one-sided clients see everything", { skip }, async () => {
  const { withTenant, consoleView, DEMO_TENANT } = await import("../lib/tenant.ts");
  const { createConversation } = await import("../lib/session.ts");
  const { listCases } = await import("../lib/cases.ts");
  const { viewFor, useConsoleView } = await import("../lib/sandbox.ts");
  const { forgetSampleCache } = await import("../lib/sample.ts");
  await seed(raw!, new Date());
  await raw!`delete from conversations where tenant_id = ${T}`;
  await raw!`delete from tenants where id = ${T}`;
  await raw!`insert into tenants (id, name, status, use_case, kind, markets, country, sample_data) values (${T}, 'Sandbox Test Co', 'onboarding', 'commerce', 'other', '{ZA}', 'ZA', true)`;
  forgetSampleCache();
  try {
    await withTenant(T, async () => {
      // A conversation opened while the company has sample data is a sandbox one.
      const s = await createConversation(sql!, randomUUID(), null);
      assert.equal((s as unknown as { sandbox: boolean }).sandbox, true);
      await raw!`update conversations set messages = ${raw!.json(said as never)} where tenant_id = ${T} and id = ${s.id}`;
      // A real one (as after going live): not a sandbox one.
      const real = randomUUID();
      await raw!`insert into conversations (tenant_id, id, messages, sandbox) values (${T}, ${real}, ${raw!.json(said as never)}, false)`;

      assert.equal(await viewFor(sql!, req()), "sandbox", "starts on Sandbox");
      assert.equal(await viewFor(sql!, req("a=1; console_view=live")), "live");
      assert.equal(await viewFor(sql!, req("console_view=nonsense")), "sandbox");

      await useConsoleView(sql!, req("console_view=sandbox"), T);
      assert.equal(consoleView(), "sandbox");
      assert.deepEqual((await listCases(sql!)).map((r) => r.id), [s.id]);
      await useConsoleView(sql!, req("console_view=live"), T);
      assert.deepEqual((await listCases(sql!)).map((r) => r.id), [real]);
    });

    // Sample data removed: one side again, everything shown.
    await raw!`update tenants set sample_data = false where id = ${T}`;
    forgetSampleCache();
    await withTenant(T, async () => {
      assert.equal(await useConsoleView(sql!, req("console_view=live"), T), null);
      assert.equal((await listCases(sql!)).length, 2);
    });
    // The Demo bank has one side whatever the cookie says.
    await withTenant(DEMO_TENANT, async () => assert.equal(await viewFor(sql!, req("console_view=live")), null));
  } finally {
    await raw!`delete from conversations where tenant_id = ${T}`;
    await raw!`delete from tenants where id = ${T}`;
    forgetSampleCache();
  }
});
