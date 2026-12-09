// Online commerce's business lines (Dec 9, Tomi: "online commerce includes things like ride-hailing, e-commerce, food
// delivery"; Tomi chose one kit with each line and a demo company per line): Demo rides and Demo food, their tools, rules
// and records, and a client offered only its own lines' tools.
import { test, after, before } from "node:test";
import assert from "node:assert/strict";
import postgres from "postgres";
import { randomUUID } from "node:crypto";
import { walled } from "../lib/wall.ts";
import { seed, DEMO_SHOP, DEMO_RIDES, DEMO_FOOD } from "../lib/seed.ts";
import { withTenant, tenantId } from "../lib/tenant.ts";
import { runTool, type ToolCtx, type ToolResult, type StreamEvent } from "../lib/tools.ts";
import { createConversation, verifiedUser, type Conversation } from "../lib/session.ts";
import { clientPack, lineOfRule, toolsFor } from "../lib/packs/index.ts";
import { INTERNAL_LIMIT } from "../lib/toolkit.ts";
import { commerceCustomers } from "../lib/sampleCustomers.ts";
import { checkIdentity } from "../lib/identity.ts";

const url = process.env.TEST_DATABASE_URL;
const raw = url ? postgres(url, { prepare: false, onnotice: () => {} }) : null;
const sql = raw ? walled(raw) : null;
const skip = !sql && "TEST_DATABASE_URL not set";
after(async () => { await raw?.end(); });
before(async () => { if (raw) await seed(raw, new Date()); });

async function session(customer: string) {
  const now = new Date();
  const conv = await createConversation(sql!, randomUUID(), null);
  await sql!`update conversations set verified_user_id = ${customer}, verified_at = ${now}, last_activity = ${now} where tenant_id = ${tenantId()} and id = ${conv.id}`;
  const c: Conversation = { ...conv, verified_user_id: customer, verified_at: now, last_activity: now };
  const user = await verifiedUser(sql!, c, now);
  assert.ok(user, `${customer} is a customer of ${tenantId()}`);
  const events: StreamEvent[] = [];
  const ctx = (): ToolCtx => ({ sql: sql!, conv: c, user, now, toolUseId: randomUUID(), emit: (e) => events.push(e) });
  return { conv: c, user: user!, events, ctx };
}
type S = Awaited<ReturnType<typeof session>>;
const call = async (s: S, name: string, input: unknown = {}) => (await runTool(name, input, s.ctx())) as ToolResult;
async function yes(s: S) {
  const [row] = await sql!`update conversations set pending_action = jsonb_set(pending_action, '{confirmed}', 'true') where tenant_id = ${tenantId()} and id = ${s.conv.id} returning pending_action`;
  s.conv.pending_action = row.pending_action;
}
/** Asks, says yes, and runs it again: the action's result. */
async function confirmed(s: S, name: string, input: unknown) {
  const first = await call(s, name, input);
  assert.equal(first.ok, false, `${name}: waits for the customer's yes`);
  assert.equal(s.events.at(-1)?.type, "confirm");
  await yes(s);
  return call(s, name, input);
}
// deno-lint-ignore no-explicit-any
const data = (r: ToolResult) => r.data as any;

test("lines: each demo company has its one line, its own tools and its own rules", { skip }, async () => {
  const lines = Object.fromEntries((await raw!`select id, lines, use_case, sample, status, country from tenants where id in (${DEMO_SHOP}, ${DEMO_RIDES}, ${DEMO_FOOD})`)
    .map((t) => [t.id, { lines: t.lines, use_case: t.use_case, sample: t.sample, status: t.status, country: t.country }]));
  assert.deepEqual(lines[DEMO_SHOP], { lines: ["shop"], use_case: "commerce", sample: true, status: "live", country: "ZA" });
  assert.deepEqual(lines[DEMO_RIDES], { lines: ["rides"], use_case: "commerce", sample: true, status: "live", country: "NG" });
  assert.deepEqual(lines[DEMO_FOOD], { lines: ["food"], use_case: "commerce", sample: true, status: "live", country: "KE" });

  const offered = async (t: string) => withTenant(t, async () => [...toolsFor(await clientPack(sql!), "customer")]);
  const shop = await offered(DEMO_SHOP), rides = await offered(DEMO_RIDES), food = await offered(DEMO_FOOD);
  for (const t of ["verify_shopper", "refund_payment", "get_seller_payouts"]) for (const list of [shop, rides, food]) assert.ok(list.includes(t), `${t} is shared`);
  assert.ok(shop.includes("start_return") && !shop.includes("get_trips") && !shop.includes("get_food_orders"));
  assert.ok(rides.includes("refund_cancellation_fee") && !rides.includes("start_return") && !rides.includes("cancel_food_order"));
  assert.ok(food.includes("refund_missing_items") && !food.includes("get_orders") && !food.includes("get_trips"));

  // A tool of another line is "no such tool" for the client, as another industry's is.
  await withTenant(DEMO_SHOP, async () => {
    const s = await session("SC-1");
    const r = await call(s, "get_trips", {});
    assert.equal(r.ok, false);
    const [row] = await sql!`select summary from audit_log where tenant_id = ${DEMO_SHOP} and conversation_id = ${s.conv.id}`;
    assert.match(row.summary, /no such tool/);
  });

  // Rules: the shared ones and the line's own; none of another line's.
  const ruleIds = async (t: string) => (await raw!`select id from rules where tenant_id = ${t}`).map((r) => r.id as string);
  const rideRules = await ruleIds(DEMO_RIDES), foodRules = await ruleIds(DEMO_FOOD), shopRules = await ruleIds(DEMO_SHOP);
  assert.ok(rideRules.includes("ride_cancel_grace_minutes") && rideRules.includes("advice_safety") && rideRules.includes("route_trips_and_fares"));
  assert.ok(!rideRules.includes("com_returns") && !rideRules.includes("food_missing_hours"));
  assert.ok(foodRules.includes("food_missing_hours") && foodRules.includes("advice_safety") && !foodRules.includes("ride_fares"));
  assert.ok(shopRules.includes("com_returns") && !shopRules.some((id) => lineOfRule(id) === "rides" || lineOfRule(id) === "food"));
  // Alexis's instructions: the shared part and the line's own.
  const prompts = await withTenant(DEMO_RIDES, async () => (await clientPack(sql!))!.prompts);
  assert.deepEqual(prompts, ["commerce.md", "commerce-rides.md"]);
});

test("rides: the fare and its breakdown, a cancellation fee refunded only when the rules say, a double charge, a hold, a driver's payouts", { skip }, async () => {
  await withTenant(DEMO_RIDES, async () => {
    const chidi = await session("RC-1");
    const trip = data(await call(chidi, "get_trips", { trip_id: "TRP-5501" })).trips[0];
    assert.equal(trip.fare_quoted, "₦5,200.00");
    assert.equal(trip.fare_charged, "₦7,850.00");
    assert.ok(trip.fare_breakdown.some((l: string) => /Waiting at pickup, 12 minutes: ₦1,100/.test(l)), JSON.stringify(trip.fare_breakdown));
    assert.match(trip.next, /fare_problem/);
    assert.ok(!JSON.stringify(trip).match(/\+?\d{10,}/), "no phone number");

    // TRP-5512: the driver was 12 minutes late to the pickup, so the fee comes back.
    const late = data(await call(chidi, "get_trips", { trip_id: "TRP-5512" })).trips[0];
    assert.match(late.next, /can be refunded: the driver was \d+ minutes late/);
    const done = await confirmed(chidi, "refund_cancellation_fee", { trip_id: "TRP-5512" });
    assert.ok(done.ok, JSON.stringify(done));
    assert.match(done.reference!, /^FEE-\d+$/);
    const again = await call(chidi, "refund_cancellation_fee", { trip_id: "TRP-5512" });
    assert.equal(again.ok, false);
    assert.equal(again.reference, done.reference, "a second try returns the first reference");

    // TRP-5475: the driver arrived on time and Amaka cancelled later: the fee stands.
    const amaka = await session("RC-2");
    const stands = await call(amaka, "refund_cancellation_fee", { trip_id: "TRP-5475" });
    assert.equal(stands.ok, false);
    assert.match(stands.reason!, /fee stands/);
    // TRP-5520 was charged twice: refund_payment works on a trip.
    const dup = await confirmed(amaka, "refund_payment", { order_id: "TRP-5520" });
    assert.ok(dup.ok, JSON.stringify(dup));
    assert.match(data(dup).refunded, /₦4,300/);

    // A review hold shows nothing but the hold.
    const ngozi = await session("RC-3");
    const held = data(await call(ngozi, "get_trips", { trip_id: "TRP-5531" })).trips[0];
    assert.deepEqual(Object.keys(held).sort(), ["note", "status", "trip"]);
    assert.equal((await call(ngozi, "refund_payment", { order_id: "TRP-5531" })).ok, false);

    // A driver is a partner: payouts, and no trips of their own to refund.
    const tunde = await session("RC-4");
    assert.equal(tunde.user.personal, false);
    const payouts = data(await call(tunde, "get_seller_payouts")).payouts;
    assert.deepEqual(payouts.map((p: { payout: string }) => p.payout).sort(), ["DP-301", "DP-302", "DP-303"]);
    assert.equal(payouts.find((p: { payout: string }) => p.payout === "DP-303").status, "review hold");
    assert.equal((await call(chidi, "get_seller_payouts")).ok, false, "a rider has no payouts");
  });
});

test("food: cancel before the restaurant accepts, missing items inside the window (once, under the cap), late, a hold, couriers' payouts", { skip }, async () => {
  await withTenant(DEMO_FOOD, async () => {
    const wanjiru = await session("FC-1");
    const cancelled = await confirmed(wanjiru, "cancel_food_order", { order_id: "FD-8810" });
    assert.ok(cancelled.ok, JSON.stringify(cancelled));
    assert.match(data(cancelled).refund, /1,450.00 KES/);

    const missing = await confirmed(wanjiru, "refund_missing_items", { order_id: "FD-8801", items: ["masala fries"] });
    assert.ok(missing.ok, JSON.stringify(missing));
    assert.match(data(missing).refunded, /^250.00 KES/);
    assert.equal(data(missing).items, "Masala fries");
    const twice = await call(wanjiru, "refund_missing_items", { order_id: "FD-8801", items: ["Passion juice"] });
    assert.equal(twice.ok, false);
    assert.equal(twice.reference, missing.reference, "once per order");

    const otieno = await session("FC-2");
    // Picked up 30 minutes past its estimate: the team.
    assert.match(data(await call(otieno, "get_food_orders", { order_id: "FD-8795" })).food_orders[0].next, /food_problem/);
    // Being prepared or on its way: can't be cancelled.
    assert.equal((await call(otieno, "cancel_food_order", { order_id: "FD-8795" })).ok, false);
    // Delivered three days ago: past the window.
    const old = await call(otieno, "refund_missing_items", { order_id: "FD-8770", items: [data(await call(otieno, "get_food_orders", { order_id: "FD-8770" })).food_orders[0].items[0].replace(/ \(.*$/, "")] });
    assert.equal(old.ok, false);
    assert.match(old.reason!, /past the window/);

    // Twenty catering trays missing is above the cap: the team decides, and Alexis isn't told the figure.
    const faith = await session("FC-3");
    const big = await call(faith, "refund_missing_items", { order_id: "FD-8760", items: ["Catering tray, beef pilau"] });
    assert.equal(big.ok, false);
    assert.ok(big.reason!.endsWith(INTERNAL_LIMIT), big.reason!);
    assert.match(big.reason!, /trigger food_problem/);
    assert.ok(!/46,150|40,000/.test(big.reason!), "no figure");
    const held = data(await call(faith, "get_food_orders", { order_id: "FD-8805" })).food_orders[0];
    assert.equal(held.status, "review hold");
    assert.equal((await call(faith, "cancel_food_order", { order_id: "FD-8805" })).ok, false);

    const achieng = await session("FC-4");
    const cp = data(await call(achieng, "get_seller_payouts")).payouts.find((p: { payout: string }) => p.payout === "CP-203");
    assert.equal(cp.status, "Failed");
    assert.match(cp.next, /payout_problem/);
    const baraka = await session("FC-5");
    assert.equal(baraka.user.business_name, "Savanna Grill");
  });
});

test("lines: a safety handoff is urgent, goes to the Safety team and carries the safety advice", { skip }, async () => {
  await withTenant(DEMO_RIDES, async () => {
    const s = await session("RC-2");
    const r = await call(s, "escalate_to_human", { trigger: "safety_incident", urgency: "urgent", request: "Didn't feel safe on TRP-5488", checked: "c", did: "d", needed: "n", told: "t" });
    assert.ok(r.ok, JSON.stringify(r));
    assert.equal(data(r).team, "Safety team");
    assert.match(JSON.stringify(data(r)), /emergency services/);
    const [e] = await sql!`select urgency, team from escalations where tenant_id = ${DEMO_RIDES} and reference = ${r.reference!}`;
    assert.deepEqual({ ...e }, { urgency: "urgent", team: "Safety team" });
  });
});

test("lines: the customer app lists each demo company's customers and partners, and the identity check takes a trip number", { skip }, async () => {
  const riders = await commerceCustomers(sql!, DEMO_RIDES, "rides");
  assert.deepEqual(riders.map((r) => [r.id, r.sector, r.idLabel, r.account]), [
    ["RC-1", "rides", "Trip number", "Rider"], ["RC-2", "rides", "Trip number", "Rider"], ["RC-3", "rides", "Trip number", "Rider"], ["RC-4", "rides", "Payout number", "driver"]]);
  const diners = await commerceCustomers(sql!, DEMO_FOOD, "food");
  assert.equal(diners.find((d) => d.id === "FC-5")!.account, "Savanna Grill · restaurant");
  await withTenant(DEMO_RIDES, async () => {
    const chidi = riders[0];
    assert.equal(await checkIdentity(sql!, { full_name: chidi.name, date_of_birth: "", email: chidi.email!, registration_number: chidi.number }), "RC-1");
  });
});
