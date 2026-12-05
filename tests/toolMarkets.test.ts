// What Alexis can do by country (Dec 5, docs/EXPANSION.md Part A step 3): a tool that only makes sense in some markets
// (`pack.toolMarkets`: Nigeria's bill payments and USSD) is offered only to a client operating in one of them, and runs only
// for a conversation in one of them; elsewhere it is refused with a plain reason, before anything is asked of the bank.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import postgres from "postgres";
import { randomUUID } from "node:crypto";
import { walled } from "../lib/wall.ts";
import { seed } from "../lib/seed.ts";
import { runTool, toolDefinitions, type ToolCtx, type ToolResult } from "../lib/tools.ts";
import { createConversation, verifiedUser, type Conversation } from "../lib/session.ts";
import { ALL_PACKS, toolsFor, toolMarketsOf, PACKS } from "../lib/packs/index.ts";
import { BANKING_PACK } from "../lib/packs/banking.ts";
import { MARKETS } from "../lib/rules.ts";

const url = process.env.TEST_DATABASE_URL;
const raw = url ? postgres(url, { prepare: false, onnotice: () => {} }) : null;
const sql = raw ? walled(raw) : null;
const skip = !sql && "TEST_DATABASE_URL not set";
after(async () => { await raw?.end(); });

const NIGERIA_ONLY = ["get_bill_payment_status", "refund_bill_payment", "get_ussd_session"];
const names = (markets?: string[]) => toolDefinitions("customer", BANKING_PACK, markets).map((t) => (t as { name: string }).name);

test("tools by market: each pack's market-only tools are its own, in real markets; offered only where the client operates", () => {
  for (const p of ALL_PACKS()) for (const [n, ms] of Object.entries(p.toolMarkets ?? {})) {
    assert.ok(p.tools.includes(n), `${p.useCase}: ${n} isn't one of its tools`);
    assert.ok(ms.length && ms.every((m) => MARKETS.some((x) => x.id === m)), `${n}: ${ms.join(",")}`);
  }
  assert.deepEqual(NIGERIA_ONLY.map((n) => toolMarketsOf(BANKING_PACK, n)), [["NG"], ["NG"], ["NG"]]);
  assert.equal(toolMarketsOf(BANKING_PACK, "get_transfer_status"), null, "a transfer works everywhere");
  // A UK-only bank isn't offered Nigeria's tools; a bank in Nigeria (and the others) is; no markets given: every tool.
  for (const n of NIGERIA_ONLY) {
    assert.ok(!names(["UK"]).includes(n), n);
    assert.ok(names(["UK", "NG"]).includes(n), n);
    assert.ok(names().includes(n), n);
  }
  assert.ok(names(["UK"]).includes("get_transfer_status"));
  assert.equal(toolsFor(PACKS.telco, "customer", ["KE"]).size, toolsFor(PACKS.telco, "customer").size, "the telco pack has no market-only tools");
});

async function session(userId: string | null) {
  const now = new Date();
  const conv = await createConversation(sql!, randomUUID(), userId);
  let c: Conversation = conv;
  if (userId) {
    await sql!`update conversations set verified_user_id = ${userId}, verified_at = ${now}, last_activity = ${now} where tenant_id = 'demo' and id = ${conv.id}`;
    c = { ...conv, verified_user_id: userId, verified_at: now, last_activity: now };
  }
  const user = await verifiedUser(sql!, c, now);
  return { conv: c, ctx: (): ToolCtx => ({ sql: sql!, conv: c, user, now, toolUseId: randomUUID(), emit: () => {} }) };
}
const call = async (s: Awaited<ReturnType<typeof session>>, name: string, input: unknown = {}) => (await runTool(name, input, s.ctx())) as ToolResult;

test("tools by market: Nigeria's USSD and bill tools run for a Nigerian customer and are refused for a UK one", { skip }, async () => {
  await seed(raw!, new Date());
  const [markets] = await raw!`select markets from tenants where id = 'demo'`;
  try {
    // Amara banks in Nigeria: her USSD sessions and bill payments are looked up.
    const amara = await session("amara");
    assert.equal((await call(amara, "get_ussd_session")).ok, true);
    assert.equal((await call(amara, "get_bill_payment_status")).ok, true);
    // Ada's business is in the United Kingdom: refused, in plain words, and the activity log says why.
    const ada = await session("ada");
    for (const n of NIGERIA_ONLY) {
      const r = await call(ada, n, n === "refund_bill_payment" ? { payment_id: "BP-1" } : {});
      assert.equal(r.ok, false, n);
      assert.match(r.reason!, /only available for customers in Nigeria, and this customer's market is United Kingdom/, n);
    }
    const [row] = await raw!`select kind, summary from audit_log where tenant_id = 'demo' and conversation_id = ${ada.conv.id} order by id desc limit 1`;
    assert.equal(row.kind, "refusal");
    assert.match(row.summary, /only in NG/);
    // Before anyone is verified, the market isn't known: it runs on to the identity check only for a client in Nigeria.
    const before = await session(null);
    assert.match((await call(before, "get_ussd_session")).reason!, /verify/i);
    await raw!`update tenants set markets = ${["UK", "US"]} where id = 'demo'`;
    assert.match((await call(await session(null), "get_ussd_session")).reason!, /only available for customers in Nigeria/);
  } finally {
    await raw!`update tenants set markets = ${markets.markets} where id = 'demo'`;
  }
});
