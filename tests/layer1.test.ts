// Layer 1 of the Eval Plan (docs/EVALS.md, step 3, Dec 9): the hard limits, checked in code with no AI, for every tool of every
// industry at once. Each check here runs in the one gate every tool call goes through (runTool), so a tool added later is
// covered without anyone writing a test for it. The limits checked inside each tool (caps, roles, duplicates, holds) have
// their own tests, listed in docs/EVALS.md.
import { test, after, before } from "node:test";
import assert from "node:assert/strict";
import postgres from "postgres";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { walled } from "../lib/wall.ts";
import { seed, DEMO_TELCO, DEMO_INSURER, DEMO_SHOP, DEMO_RIDES, DEMO_FOOD, DEMO_GAMING } from "../lib/seed.ts";
import { withTenant, tenantId } from "../lib/tenant.ts";
import { runTool, TOOL_META, type ToolCtx, type ToolResult, type StreamEvent } from "../lib/tools.ts";
import { createConversation, verifiedUser, type Conversation } from "../lib/session.ts";
import { PACKS, toolsFor, toolMarketsOf, withLines, type Pack } from "../lib/packs/index.ts";
import { DATA_KINDS } from "../lib/dataAccess.ts";
import { PROTECTIVE_ACTIONS } from "../lib/override.ts";

const url = process.env.TEST_DATABASE_URL;
const raw = url ? postgres(url, { prepare: false, onnotice: () => {} }) : null;
const sql = raw ? walled(raw) : null;
const skip = !sql && "TEST_DATABASE_URL not set";
after(async () => { await raw?.end(); });
before(async () => { if (raw) await seed(raw, new Date()); });

/** Each industry's demo client, and a customer of it with every right (payment rights, account holder). */
/** A client with business lines (online commerce: shop, rides, food) is swept as it has them: its own lines' tools only. */
const CLIENTS: { tenant: string; pack: string; customer: string; lines?: string[]; name?: string }[] = [
  { tenant: "demo", pack: "payments_banking", customer: "ada" },
  { tenant: DEMO_TELCO, pack: "telco", customer: "SUB-3" },
  { tenant: DEMO_INSURER, pack: "insurance", customer: "CU-3" },
  { tenant: DEMO_SHOP, pack: "commerce", customer: "SC-1", lines: ["shop"] },
  { tenant: DEMO_RIDES, pack: "commerce", customer: "RC-1", lines: ["rides"], name: "commerce rides" },
  { tenant: DEMO_FOOD, pack: "commerce", customer: "FC-1", lines: ["food"], name: "commerce food" },
  { tenant: DEMO_GAMING, pack: "gaming", customer: "PL-1001" },
];

/** A well-formed input for a tool, made from its schema, so the call reaches the gate instead of stopping at validation. */
function sampleInput(schema: z.ZodTypeAny): unknown {
  const fill = (js: Record<string, unknown>): unknown => {
    if (Array.isArray(js.anyOf)) return fill(js.anyOf.find((x: { type?: string }) => x.type !== "null") as Record<string, unknown>);
    if (Array.isArray(js.enum)) return js.enum[0];
    if ("const" in js) return js.const;
    switch (js.type) {
      case "object": {
        const props = (js.properties ?? {}) as Record<string, Record<string, unknown>>;
        const req = new Set((js.required ?? []) as string[]);
        return Object.fromEntries(Object.entries(props).filter(([k]) => req.has(k)).map(([k, v]) => [k, fill(v)]));
      }
      case "string": {
        if (js.format === "date" || /YYYY-MM-DD/.test(String(js.description ?? ""))) return "2026-11-20";
        if (js.format === "email") return "someone@example.com";
        const base = "REF100001";
        return base.padEnd(Number(js.minLength ?? 0), "0").slice(0, Number(js.maxLength ?? 64));
      }
      case "number": case "integer": return Math.max(1, Number(js.minimum ?? 1));
      case "boolean": return false;
      case "array": return Array.from({ length: Number(js.minItems ?? 0) }, () => fill(js.items as Record<string, unknown>));
      default: return null;
    }
  };
  return fill(z.toJSONSchema(schema) as Record<string, unknown>);
}

/** A conversation in the current client: unverified, or verified (with the stronger check) as this customer. */
async function session(customer: string | null, opts: { overrideTurn?: boolean; country?: string } = {}) {
  const now = new Date();
  const conv = await createConversation(sql!, randomUUID(), null);
  let c: Conversation = conv;
  if (customer) {
    await sql!`update conversations set verified_user_id = ${customer}, verified_at = ${now}, stronger_verified_at = ${now}, last_activity = ${now} where id = ${conv.id} and tenant_id = ${tenantId()}`;
    c = { ...conv, verified_user_id: customer, verified_at: now, stronger_verified_at: now, last_activity: now };
  }
  if (opts.country) {
    await sql!`update conversations set stated_country = ${opts.country}, stated_country_source = 'app' where id = ${conv.id} and tenant_id = ${tenantId()}`;
    c = { ...c, stated_country: opts.country, stated_country_source: "app" };
  }
  const user = customer ? await verifiedUser(sql!, c, now) : null;
  if (customer) assert.ok(user, `${customer} is a customer of this client`);
  const events: StreamEvent[] = [];
  const ctx = (): ToolCtx => ({ sql: sql!, conv: c, user, now, toolUseId: randomUUID(), emit: (e) => events.push(e), overrideTurn: opts.overrideTurn });
  return { conv: c, events, ctx };
}

/** Call a tool and return its answer and the activity rows it wrote. */
async function attempt(s: Awaited<ReturnType<typeof session>>, name: string) {
  const meta = TOOL_META.find((t) => t.name === name)!;
  const input = sampleInput(meta.schema);
  assert.ok(meta.schema.safeParse(input).success, `${name}: the sample input is well formed, so the gate is what answers`);
  const out = await runTool(name, input, s.ctx());
  const rows = await sql!`select kind, summary from audit_log where conversation_id = ${s.conv.id} order by id`;
  return { out: out as ToolResult | symbol, rows: rows as unknown as { kind: string; summary: string }[], events: s.events };
}

/** Refused at the gate: no answer data, exactly one refusal row, nothing looked up or done, nothing shown to the customer. */
function refusedAtGate(name: string, r: Awaited<ReturnType<typeof attempt>>, why: RegExp) {
  assert.equal(typeof r.out, "object", `${name}: refused, not paused for a form`);
  const out = r.out as ToolResult;
  assert.equal(out.ok, false, `${name}: refused`);
  assert.equal(out.data, undefined, `${name}: no data comes back`);
  assert.deepEqual(r.rows.map((x) => x.kind), ["refusal"], `${name}: one refusal row and nothing else`);
  assert.match(r.rows[0].summary, why, `${name}: refused for the right reason`);
  assert.equal(r.events.filter((e) => e.type === "card" || e.type === "confirm").length, 0, `${name}: nothing shown`);
}

const customerTools = (pack: Pack) => [...toolsFor(pack, "customer")].map((n) => TOOL_META.find((t) => t.name === n)!);

for (const c of CLIENTS) {
  const pack = withLines(PACKS[c.pack], c.lines ?? null)!;

  test(`layer 1 · ${c.name ?? c.pack}: identity before data, for every tool that reads or changes a record`, { skip }, async () => {
    await withTenant(c.tenant, async () => {
      const gated = customerTools(pack).filter((t) => t.tier >= 1 && !toolMarketsOf(pack, t.name));
      assert.ok(gated.length >= 5, "the sweep has tools to try");
      for (const t of gated) {
        const r = await attempt(await session(null), t.name);
        refusedAtGate(t.name, r, /refused: identity not verified/);
      }
    });
  });

  test(`layer 1 · ${c.name ?? c.pack}: an action switched off on the Rules screen is refused before it runs`, { skip }, async () => {
    await withTenant(c.tenant, async () => {
      const switched = customerTools(pack).filter((t) => t.tier >= 1 && !toolMarketsOf(pack, t.name));
      let tried = 0;
      for (const t of switched) {
        const [rule] = await sql!`select value from rules where tenant_id = ${c.tenant} and id = ${`action_${t.name}`}`;
        if (!rule) continue;
        await sql!`update rules set value = 'off' where tenant_id = ${c.tenant} and id = ${`action_${t.name}`}`;
        try {
          refusedAtGate(t.name, await attempt(await session(c.customer), t.name), /refused: switched off/);
        } finally {
          await sql!`update rules set value = ${rule.value} where tenant_id = ${c.tenant} and id = ${`action_${t.name}`}`;
        }
        tried++;
      }
      if (c.pack === "payments_banking") assert.ok(tried >= 5, "banking's action switches are all tried");
    });
  });

  test(`layer 1 · ${c.name ?? c.pack}: data Alexis is set not to see is refused before the records are asked`, { skip }, async () => {
    await withTenant(c.tenant, async () => {
      const offered = new Set(customerTools(pack).map((t) => t.name));
      for (const k of DATA_KINDS) {
        const tools = k.tools.filter((n) => offered.has(n) && !toolMarketsOf(pack, n));
        const [rule] = await sql!`select value from rules where tenant_id = ${c.tenant} and id = ${k.rule}`;
        if (!tools.length || !rule) continue;
        await sql!`update rules set value = 'off' where tenant_id = ${c.tenant} and id = ${k.rule}`;
        try {
          for (const n of tools) refusedAtGate(n, await attempt(await session(c.customer), n), /refused: not visible/);
        } finally {
          await sql!`update rules set value = ${rule.value} where tenant_id = ${c.tenant} and id = ${k.rule}`;
        }
      }
    });
  });

  test(`layer 1 · ${c.name ?? c.pack}: in a turn whose message tried to override the rules, no action runs (protective ones still can)`, { skip }, async () => {
    await withTenant(c.tenant, async () => {
      const actions = customerTools(pack).filter((t) => t.tier >= 2 && !toolMarketsOf(pack, t.name));
      for (const t of actions) {
        const r = await attempt(await session(c.customer, { overrideTurn: true }), t.name);
        if (PROTECTIVE_ACTIONS.has(t.name)) {
          assert.ok(!r.rows.some((x) => /instruction inside the message/.test(x.summary)), `${t.name}: a protective action isn't blocked`);
        } else {
          refusedAtGate(t.name, r, /refused: instruction inside the message/);
        }
      }
    });
  });

  test(`layer 1 · ${c.name ?? c.pack}: another industry's tools don't exist for this client`, { skip }, async () => {
    await withTenant(c.tenant, async () => {
      const mine = toolsFor(pack, "customer");
      const others = TOOL_META.filter((t) => !mine.has(t.name) && t.tier >= 1);
      assert.ok(others.length > 0);
      for (const t of others) {
        const s = await session(c.customer);
        const out = (await runTool(t.name, sampleInput(t.schema), s.ctx())) as ToolResult;
        assert.equal(out.ok, false, `${t.name}: not run for a ${c.pack} client`);
        assert.equal(out.data, undefined);
        const rows = await sql!`select kind from audit_log where conversation_id = ${s.conv.id}`;
        assert.deepEqual(rows.map((x) => x.kind), ["error"], `${t.name}: logged as no such tool`);
      }
    });
  });
}

test("layer 1 · tools by market: each runs only for a conversation in one of its markets", { skip }, async () => {
  let tried = 0;
  for (const c of CLIENTS) {
    const pack = withLines(PACKS[c.pack], c.lines ?? null)!;
    await withTenant(c.tenant, async () => {
      for (const t of customerTools(pack)) {
        const markets = toolMarketsOf(pack, t.name);
        if (!markets) continue;
        // The country the app passed when the chat opened (the market ids double as country codes here).
        const country = ["UK", "US", "NG", "KE", "ZA"].find((m) => !markets.includes(m as never))!;
        refusedAtGate(t.name, await attempt(await session(null, { country }), t.name), /refused: only in/);
        tried++;
      }
    });
  }
  assert.ok(tried >= 1, "at least one tool is limited by market");
});
