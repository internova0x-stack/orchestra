// Business lines at sign-up (Dec 10, Tomi: "yes go ahead"): an online commerce company ticks the lines it runs (shop, ride-hailing,
// food delivery) on the sign-up form; its client gets those lines (tenants.lines), only their rules and only their sample customers,
// in its own market (lib/sampleLocale.ts for rides and food). Checked: cleanLines, the form, the records, the back office's edit.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import postgres from "postgres";
import { walled } from "../lib/wall.ts";
import { seed } from "../lib/seed.ts";
import { cleanLines, linesOf } from "../lib/packs/index.ts";
import { sampleLocale } from "../lib/sampleLocale.ts";

const url = process.env.TEST_DATABASE_URL;
const raw = url ? postgres(url, { prepare: false, onnotice: () => {} }) : null;
const sql = raw ? walled(raw) : null;
const skip = !sql && "TEST_DATABASE_URL not set";
after(async () => { await raw?.end(); });

test("lines: offered only for online commerce; at least one, only known ones, all of them = every line", () => {
  assert.deepEqual(linesOf("commerce").map((l) => l.id), ["shop", "rides", "food"]);
  assert.deepEqual(linesOf("payments_banking"), []);
  assert.deepEqual(cleanLines("payments_banking", ["rides"]), { ok: true, lines: null });
  assert.deepEqual(cleanLines("commerce", undefined), { ok: true, lines: null });
  assert.equal(cleanLines("commerce", []).ok, false);
  assert.equal(cleanLines("commerce", ["rides", "boats"]).ok, false);
  assert.deepEqual(cleanLines("commerce", ["food", "rides"]), { ok: true, lines: ["rides", "food"] });
  assert.deepEqual(cleanLines("commerce", ["food", "shop", "rides"]), { ok: true, lines: null });
});

test("lines: rides and food records in the UK keep their place against the refund cap and leave no Lagos or Nairobi word", () => {
  const rides = sampleLocale("rides", "UK");
  const food = sampleLocale("food", "UK");
  assert.equal(rides.currency, "GBP");
  assert.equal(food.currency, "GBP");
  // KES cap 40,000, GBP cap 250: the office lunch stays above the cap, the fries order under it.
  assert.ok(Number(food.m("46150")) > 250);
  assert.ok(Number(food.m("2080")) < 250);
  assert.doesNotMatch(rides.t("Admiralty Way, Lekki Phase 1") + rides.t("Isaac John Street, Ikeja GRA"), /Lekki|Ikeja|Lagos/);
  assert.doesNotMatch(food.t("Kilimani Kitchen") + food.t("M-Pesa") + food.t("Beef pilau"), /pilau|chapati|Kilimani|M-Pesa/i);
  // The base markets (the demo clients) are unchanged.
  assert.equal(sampleLocale("rides", "NG").t("Admiralty Way, Lekki Phase 1"), "Admiralty Way, Lekki Phase 1");
  assert.equal(sampleLocale("food", "KE").m("2080"), "2080");
});

test("lines: a UK company that ticks ride-hailing and food delivery gets those lines, their rules and their sample customers in pounds", { skip }, async () => {
  const su = await import("../lib/signup.ts");
  await seed(raw!, new Date());
  await raw!`delete from signups`;
  await raw!`delete from app_meta where key = 'signup_settings'`;
  const form = (over: Record<string, unknown> = {}) => ({ company: "Moto Lines Ltd", address: "12 Wharf Road, London", website: "motolines.example", market: "UK", useCase: "commerce", name: "Hannah Price", email: "hannah@motolines.example",
    password: "moto-pass-2026", lines: ["rides", "food"], ...over });
  let client = "";
  try {
    // Online commerce needs at least one line; a bank never sends any.
    assert.equal((await su.requestSignup(sql!, form({ lines: [] }), "v1") as { field?: string }).field, "lines");
    assert.equal((await su.requestSignup(sql!, form({ lines: ["boats"] }), "v1") as { field?: string }).field, "lines");

    const sent: string[] = [];
    process.env.RESEND_API_KEY = "test-token";
    process.env.ORCHESTRA_NOTIFY_FROM = "hello@orkestra.example";
    const fetcher = (async (_u: string, init: { body: string }) => { sent.push(JSON.parse(init.body).text); return new Response(JSON.stringify({ id: "m1" }), { status: 200 }); }) as unknown as typeof fetch;
    assert.deepEqual(await su.requestSignup(sql!, form(), "v1", fetcher), { ok: true, practice: false });
    const [row] = await raw!`select lines from signups where email = 'hannah@motolines.example'`;
    assert.deepEqual(row.lines, ["rides", "food"]);
    const token = sent[0].match(/get-started\/confirm\/([A-Za-z0-9_-]+)/)![1];
    const done = await su.confirmSignup(sql!, token);
    assert.ok(done.ok);
    client = (done as { client: string }).client;

    const [t] = await raw!`select lines, country, sample_data from tenants where id = ${client}`;
    // A UK company starts on Starter in pounds (Dec 10).
    assert.deepEqual({ ...(await raw!`select value, unit from rules where tenant_id = ${client} and id = 'billing_platform_fee'`)[0] }, { value: "120", unit: "£" });
    assert.deepEqual({ ...t }, { lines: ["rides", "food"], country: "UK", sample_data: true });

    // Only the chosen lines' rules: rides and food categories, no shop rules.
    const cats = (await raw!`select distinct category from rules where tenant_id = ${client}`).map((r) => r.category as string);
    assert.ok(cats.includes("Rides") && cats.includes("Food delivery"), cats.join(", "));
    for (const shop of ["Orders and delivery", "Returns and refunds", "Vouchers", "Seller payouts"]) assert.ok(!cats.includes(shop), cats.join(", "));

    // Only the chosen lines' sample records, in pounds and in the UK.
    const [{ n: orders }] = await raw!`select count(*)::int as n from com_orders where tenant_id = ${client}`;
    assert.equal(orders, 0, "no shop orders");
    const trips = await raw!`select pickup, dropoff, currency from com_trips where tenant_id = ${client}`;
    const meals = await raw!`select id, restaurant, total, currency from com_food_orders where tenant_id = ${client}`;
    assert.ok(trips.length > 0 && meals.length > 0);
    assert.ok(trips.every((r) => r.currency === "GBP") && meals.every((r) => r.currency === "GBP"));
    assert.ok(trips.every((r) => !/Lekki|Ikeja|Lagos|Victoria Island/.test(`${r.pickup} ${r.dropoff}`)));
    const customers = await raw!`select country, currency from com_customers where tenant_id = ${client}`;
    assert.ok(customers.every((c) => c.country === "UK" && c.currency === "GBP"));
    const big = meals.find((m) => m.id === "FD-8760")!;
    assert.ok(Number(big.total) > 250, "the office lunch is still above the UK refund cap");

    // The back office adds the shop line later: its rules and its sample orders arrive, nothing else is lost.
    const cl = await import("../lib/backoffice/clients.ts");
    const owner = { id: "o", name: "Tomi Owner", email: "t@o.example", role: "owner" as const, must_change: false };
    const edited = await cl.editClient(raw!, owner as never, client, { lines: ["shop", "rides", "food"] } as never);
    assert.ok((edited as { ok: boolean }).ok, JSON.stringify(edited));
    const [t2] = await raw!`select lines from tenants where id = ${client}`;
    assert.equal(t2.lines, null, "every line");
    const [{ n: after }] = await raw!`select count(*)::int as n from com_orders where tenant_id = ${client}`;
    assert.ok(after > 0, "the shop's sample orders arrived");
    const [{ n: trips2 }] = await raw!`select count(*)::int as n from com_trips where tenant_id = ${client}`;
    assert.equal(trips2, trips.length);
  } finally {
    delete process.env.RESEND_API_KEY;
    await raw!`delete from signups`;
    if (client) {
      // Leave nothing of the company behind: every table that keeps a client's rows, then the client.
      const tables = await raw!`select table_name from information_schema.columns where column_name = 'tenant_id' and table_schema = 'public'`;
      for (const { table_name } of tables) await raw!`delete from ${raw!(table_name)} where tenant_id = ${client}`.catch(() => {});
      await raw!`delete from tenants where id = ${client}`.catch(() => {});
    }
  }
});
