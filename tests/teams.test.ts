// Team members (Nov 30): accounts belong to teams; supervisors assign cases; new cases can be shared out automatically.
// The database tests need TEST_DATABASE_URL, e.g. postgres://postgres@localhost:54329/postgres
import { test, after } from "node:test";
import assert from "node:assert/strict";
import postgres from "postgres";
import { walled } from "../lib/wall.ts";
import { seed } from "../lib/seed.ts";
import { cleanTeams, listTeam, updateMember } from "../lib/auth.ts";
import { assignTo, autoAssign, members, teams } from "../lib/routing.ts";
import { staffUser } from "../lib/staff.ts";
import { Rules } from "../lib/rules.ts";

const url = process.env.TEST_DATABASE_URL;
// Behind the database wall (lib/wall.ts), as the app runs: every query sees only the demo client.
const sql = url ? walled(postgres(url, { prepare: false, onnotice: () => {} })) : null;
const skip = !sql && "TEST_DATABASE_URL not set";
after(async () => { await sql?.end(); });

test("teams: only the routing rules' team names, each once, at most 10", () => {
  const known = ["Payments team", "Cards team"];
  assert.deepEqual(cleanTeams(["Payments team", "Payments team", " Cards team "], known), { ok: true, teams: ["Payments team", "Cards team"] });
  assert.equal(cleanTeams(["Settlements team"], known).ok, false);
  assert.equal(cleanTeams("Payments team", known).ok, false);
  assert.deepEqual(cleanTeams([], known), { ok: true, teams: [] });
});

async function openCase(ref: string, team: string) {
  await sql!`insert into escalations (reference, urgency, trigger, summary, team) values (${ref}, 'normal', 'records_missing_or_contradictory', '{}', ${team})`;
}

test("team members: set on the Team page; a supervisor assigns; new cases are shared out by fewest open cases when switched on", { skip }, async () => {
  await seed(sql!, new Date());
  // Team accounts survive a reseed (as Reset demo keeps them): start from the sample team's own teams.
  await sql!`update staff_users set teams = '{"Customer support","Payments team"}' where id = 'ife'`;
  await sql!`update staff_users set teams = '{"Payments team","Cards team"}' where id = 'bayo'`;
  // The admin making changes is signed in, so has a password ("keep at least one admin" counts only those); without this the
  // test leaned on accounts left over from earlier runs.
  await sql!`update staff_users set password_hash = 'scrypt$00$00' where id = 'zainab'`;
  const zainab = { ...(await staffUser(sql!, "zainab"))!, email: null, must_change: false };
  const bayo = (await staffUser(sql!, "bayo"))!;
  const known = await teams(sql!);
  assert.ok(known.includes("Payments team") && known.includes("Cards team"));
  // The sample team starts with Ife in Customer support and Payments, Bayo in Payments and Cards.
  const m = await members(sql!);
  assert.deepEqual(m.find((x) => x.id === "ife")?.teams, ["Customer support", "Payments team"]);
  assert.ok(!m.some((x) => x.id === "zainab"), "only people who can work cases are members");
  // An admin changes Ife's teams; an unknown team is refused and changes nothing.
  assert.equal((await updateMember(sql!, zainab, "ife", { teams: ["Settlements team"] }, known)).ok, false);
  assert.equal((await updateMember(sql!, zainab, "ife", { teams: ["Payments team"] }, known)).ok, true);
  assert.deepEqual((await listTeam(sql!)).find((x) => x.id === "ife")?.teams, ["Payments team"]);

  // Sharing out is off by default.
  await openCase("ESC-7001", "Payments team");
  assert.equal(await autoAssign(sql!, "ESC-7001", "Payments team", await Rules.load(sql!)), null);
  // Switched on: the member with the fewest open cases gets it, then the next one.
  await sql!`update rules set value = 'on' where id = 'route_auto_assign'`;
  const rules = await Rules.load(sql!);
  const first = await autoAssign(sql!, "ESC-7001", "Payments team", rules);
  await openCase("ESC-7002", "Payments team");
  const second = await autoAssign(sql!, "ESC-7002", "Payments team", rules);
  assert.deepEqual([first, second].sort(), ["Bayo Martins", "Ife Adeyemi"]);
  // A team with no members stays unassigned, for anyone to pick up.
  await openCase("ESC-7003", "Fraud team");
  assert.equal(await autoAssign(sql!, "ESC-7003", "Fraud team", rules), null);

  // A supervisor assigns a case to a named person; someone who can't work cases is refused.
  assert.equal(await assignTo(sql!, "ESC-7003", "ife", bayo), null);
  const [c] = await sql!<{ assigned_to: string }[]>`select assigned_to from escalations where reference = 'ESC-7003'`;
  assert.equal(c.assigned_to, "Ife Adeyemi");
  assert.equal(await assignTo(sql!, "ESC-7003", "zainab", bayo), "not_a_member");
  const [log] = await sql!`select summary from audit_log where tool = 'routing' and summary like 'ESC-7003 assigned%' order by id desc limit 1`;
  assert.match(log.summary, /assigned to Ife Adeyemi by Bayo Martins/);
  await sql!`update rules set value = 'off' where id = 'route_auto_assign'`;
});

test("rules by market: every market-specific rule exists; the Rules screen leaves out other markets' rules", { skip }, async () => {
  const { RULE_MARKETS, RULE_SET } = await import("../lib/ruleSet.ts");
  const ids = new Set(RULE_SET.map((r) => r.id));
  for (const id of Object.keys(RULE_MARKETS)) assert.ok(ids.has(id), id);
  await seed(sql!, new Date());
  const inMarket = async (m: string) => (await sql!<{ id: string; category: string }[]>`select id, category from rules where markets is null or ${m} = any(markets)`);
  const us = await inMarket("US");
  const ng = await inMarket("NG");
  assert.ok(!us.some((r) => r.category === "USSD and agents" || r.id === "tier_1" || r.id === "settle_nip"), "Nigeria's own rules hidden in the US");
  assert.ok(us.some((r) => r.id === "limits_standard") && !ng.some((r) => r.id === "limits_standard"));
  assert.ok(ng.some((r) => r.category === "USSD and agents") && us.some((r) => r.id === "settle_swift") && ng.some((r) => r.id === "settle_swift"), "routes everyone can use stay");
});

test("routing page: every category with its team, an example and the team's people; a change applies to the next case", { skip }, async () => {
  const { routingView, routeRuleId } = await import("../lib/routing.ts");
  const { proposeChange } = await import("../lib/ruleChanges.ts");
  await seed(sql!, new Date());
  await sql!`update staff_users set teams = '{"Customer support","Payments team"}' where id = 'ife'`;
  const v = await routingView(sql!);
  const disputes = v.categories.find((c) => c.category === "Transactions and disputes")!;
  assert.equal(disputes.team, "Cards team");
  assert.match(disputes.example!, /failed card payment/);
  // A supervisor sends it to a new Payments team member's team; an agent's change waits.
  const bayo = (await staffUser(sql!, "bayo"))!;
  const ife = (await staffUser(sql!, "ife"))!;
  assert.equal((await proposeChange(sql!, { ruleId: routeRuleId("Transactions and disputes"), market: null, value: "Payments team", staff: bayo, source: "Routing page" })).ok, true);
  const after = (await routingView(sql!)).categories.find((c) => c.category === "Transactions and disputes")!;
  assert.equal(after.team, "Payments team");
  assert.ok(after.members.includes("Ife Adeyemi"));
  assert.equal((await proposeChange(sql!, { ruleId: routeRuleId("Merchant payouts"), market: null, value: "Settlements team", staff: ife, source: "Routing page" })).ok, true);
  const waiting = (await routingView(sql!)).categories.find((c) => c.category === "Merchant payouts")!;
  assert.equal(waiting.team, "Merchant team");
  assert.equal(waiting.pending?.team, "Settlements team");
});

test("the sample team gets its sign-in emails back on a database from before them, never taking one in use", { skip }, async () => {
  const { ensureSchema } = await import("../lib/schema.ts");
  await seed(sql!);
  // As on the live database: the sample accounts were created before emails existed.
  await sql!`update staff_users set email = null where tenant_id = 'demo' and demo and id in ('bayo', 'ife')`;
  // Someone has since taken Ife's address for an account of their own: it must not be touched.
  await sql!`insert into staff_users (tenant_id, id, name, role, email) values ('demo', 'ife2', 'Ife Two', 'support_agent', 'ife@yourbank.example')`;
  try {
    // The app runs its setup as the database's owner, not the walled per-client role the tests use.
    const owner = postgres(url!, { prepare: false, onnotice: () => {} });
    try { await ensureSchema(owner as never); } finally { await owner.end(); }
    const rows = await sql!`select id, email from staff_users where tenant_id = 'demo' and id in ('bayo', 'ife', 'ife2') order by id`;
    assert.deepEqual(rows.map((r) => [r.id, r.email]), [["bayo", "bayo@yourbank.example"], ["ife", null], ["ife2", "ife@yourbank.example"]]);
  } finally {
    await sql!`delete from staff_users where id = 'ife2'`;
    await sql!`update staff_users set email = id || '@yourbank.example' where tenant_id = 'demo' and demo and id in ('bayo', 'ife') and email is null`;
  }
});

test("supervisors see the team read-only; only operations and IT admins manage it; agents see neither", { skip }, async () => {
  const auth = await import("../lib/auth.ts");
  await seed(sql!);
  const owner = postgres(url!, { prepare: false, onnotice: () => {} });
  try {
    await owner`update staff_users set password_hash = ${await auth.hashPassword("console-pass-1")}, must_change = false, active = true where id in ('bayo', 'ife', 'zainab')`;
  } finally { await owner.end(); }
  const cookie = async (email: string) => {
    const s = await auth.signIn(sql!, email, "console-pass-1", null);
    assert.ok(s.ok, email);
    return new Request("https://orc.example/api/team", { headers: { cookie: `${auth.SESSION_COOKIE}=${(s as { token: string }).token}` } });
  };
  const allowed = async (email: string, perm: "team_view" | "team_manage") => !((await auth.requirePermission(sql!, await cookie(email), perm)) instanceof Response);
  assert.equal(await allowed("bayo@yourbank.example", "team_view"), true, "a supervisor sees the team");
  assert.equal(await allowed("bayo@yourbank.example", "team_manage"), false, "but can't change it");
  assert.equal(await allowed("ife@yourbank.example", "team_view"), false, "a support agent doesn't see it");
  assert.equal(await allowed("zainab@yourbank.example", "team_view"), true);
  assert.equal(await allowed("zainab@yourbank.example", "team_manage"), true);
  assert.equal(auth.can("it_admin", "team_view"), true);
});
