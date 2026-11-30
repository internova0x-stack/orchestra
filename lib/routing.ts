import type { Sql } from "./db.ts";
import { ALL_CATEGORIES, categoryOf } from "./cases.ts";
import { Rules } from "./rules.ts";
import { emitEvent } from "./api/webhooks.ts";
import type { StaffUser } from "./staff.ts";
import { tenantId } from "./tenant.ts";

// Smart routing (Tomi, Nov 23: "build" drafted replies and smart routing). Every handoff goes to a team,
// chosen from the case's category by the institution's own routing rules ("Team for: Cards" and so on, on
// the Rules screen). A member of the team picks it up; anyone can move it to another team. A case that passes
// its response target with nobody on it is flagged overdue for supervisors and, if the institution wants,
// its urgency goes up one step.

export const DEFAULT_TEAM = "Customer support";

/** The rule that names the team for a category, e.g. "Verification (KYC)" → route_verification. */
export const routeRuleId = (category: string) =>
  "route_" + category.toLowerCase().replace(/\(.*?\)/g, "").replace(/[^a-z]+/g, "_").replace(/^_+|_+$/g, "");

/** Starting teams (sample values; each institution edits them on the Rules screen). */
export const DEFAULT_ROUTES: Record<string, string> = {
  "Account access": DEFAULT_TEAM, "Airtime and bills": "Payments team", Balances: DEFAULT_TEAM, Cards: "Cards team",
  Complaint: "Complaints team", "Failed payments and reversals": "Payments team", "Fees and limits": DEFAULT_TEAM,
  "Fraud and scams": "Fraud team", "General question": DEFAULT_TEAM, "Incoming payments": "Payments team", Loans: "Lending team",
  "Merchant payouts": "Merchant team", "Payment tracing": "Payments team", Payouts: "Payments team",
  "Transactions and disputes": "Cards team", "USSD and agent banking": "Payments team", "Verification (KYC)": "Compliance team",
};

/** The category and team for a new handoff, from what happened in the conversation and why it was handed off. */
export async function routeCase(sql: Sql, conversationId: string | null, trigger: string, rules: Rules): Promise<{ category: string; team: string }> {
  const tools = conversationId
    ? (await sql<{ tool: string }[]>`select distinct tool from audit_log where tenant_id = ${tenantId()} and conversation_id = ${conversationId} and tool is not null`).map((r) => r.tool)
    : [];
  const category = categoryOf(tools, [trigger]);
  const team = rules.get(routeRuleId(category))?.value?.trim() || DEFAULT_TEAM;
  return { category, team };
}

/** Every team the routing rules name, for the Staff queue's filter and "Move to". */
export async function teams(sql: Sql): Promise<string[]> {
  const ids = ALL_CATEGORIES.map(routeRuleId);
  const rows = await sql<{ value: string }[]>`select distinct value from rules where tenant_id = ${tenantId()} and id in ${sql(ids)}`;
  return [...new Set([...rows.map((r) => r.value.trim()).filter(Boolean), DEFAULT_TEAM])].sort();
}

async function log(sql: Sql, conversationId: string | null, staff: string, summary: string) {
  await sql`insert into audit_log (tenant_id, conversation_id, tool_use_id, kind, tool, summary, staff)
    values (${tenantId()}, ${conversationId}, ${`routing-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`}, 'handoff', 'routing', ${summary}, ${staff})`;
}

export type RoutingError = "not_found" | "closed" | "unknown_team" | "already_assigned" | "not_a_member";

// Team members (Tomi, Nov 30). Each account belongs to one or more teams (staff_users.teams, set on the Team page).
// People who can work cases (support agents and supervisors) are a team's members. A supervisor can assign a case
// to a named person, and the rule route_auto_assign shares each new case out to the member of its team with the fewest
// open cases (the one who was given a case longest ago breaks a tie).

export interface Member { id: string; name: string; role: string; teams: string[]; open: number }

/** Everyone who can work cases, with their teams and how many open cases they hold. */
export async function members(sql: Sql): Promise<Member[]> {
  return sql<Member[]>`
    select u.id, u.name, u.role, u.teams,
      (select count(*)::int from escalations e where e.tenant_id = u.tenant_id and e.status = 'open' and e.assigned_to = u.name) as open
    from staff_users u where u.tenant_id = ${tenantId()} and u.active and u.role in ('support_agent','supervisor') order by u.name`;
}

/** A new case, shared out to its team's member with the fewest open cases when the institution switches that on. */
export async function autoAssign(sql: Sql, reference: string, team: string, rules: Rules): Promise<string | null> {
  if (!rules.on("route_auto_assign")) return null;
  const [m] = await sql<{ name: string }[]>`
    select u.name from staff_users u
    where u.tenant_id = ${tenantId()} and u.active and u.role in ('support_agent','supervisor') and ${team} = any(u.teams)
    order by (select count(*) from escalations e where e.tenant_id = u.tenant_id and e.status = 'open' and e.assigned_to = u.name),
      (select max(e.assigned_at) from escalations e where e.tenant_id = u.tenant_id and e.assigned_to = u.name) asc nulls first, u.name
    limit 1`;
  if (!m) return null;
  const done = await sql`update escalations set assigned_to = ${m.name}, assigned_at = now() where tenant_id = ${tenantId()} and reference = ${reference} and assigned_to is null returning conversation_id`;
  if (!done.length) return null;
  await log(sql, (done[0] as { conversation_id: string | null }).conversation_id, "Routing", `${reference} shared out to ${m.name} (${team}): fewest open cases`);
  await emitEvent(sql, "case.updated", { reference, status: "open", assigned_to: m.name, team });
  return m.name;
}

/** A supervisor gives an open case to a named person who can work cases (a member of its team or not). */
export async function assignTo(sql: Sql, reference: string, staffId: string, by: StaffUser): Promise<RoutingError | null> {
  const [who] = await sql<{ name: string }[]>`select name from staff_users where tenant_id = ${tenantId()} and id = ${staffId} and active and role in ('support_agent','supervisor')`;
  if (!who) return "not_a_member";
  const [c] = await sql<{ conversation_id: string | null; status: string; assigned_to: string | null }[]>`
    select conversation_id, status, assigned_to from escalations where tenant_id = ${tenantId()} and reference = ${reference}`;
  if (!c) return "not_found";
  if (c.status !== "open") return "closed";
  if (c.assigned_to === who.name) return null;
  await sql`update escalations set assigned_to = ${who.name}, assigned_at = now() where tenant_id = ${tenantId()} and reference = ${reference}`;
  await log(sql, c.conversation_id, by.name, `${reference} assigned to ${who.name} by ${by.name}${c.assigned_to ? ` (was ${c.assigned_to})` : ""}`);
  await emitEvent(sql, "case.updated", { reference, status: "open", assigned_to: who.name, assigned_by: by.name });
  return null;
}

/** A member of the team picks the case up: it's theirs, and it's no longer at risk of going overdue unattended. */
export async function pickUp(sql: Sql, reference: string, staff: StaffUser): Promise<RoutingError | null> {
  const [c] = await sql<{ conversation_id: string | null; status: string; assigned_to: string | null }[]>`
    select conversation_id, status, assigned_to from escalations where tenant_id = ${tenantId()} and reference = ${reference}`;
  if (!c) return "not_found";
  if (c.status !== "open") return "closed";
  if (c.assigned_to === staff.name) return null;
  if (c.assigned_to) return "already_assigned";
  const done = await sql`update escalations set assigned_to = ${staff.name}, assigned_at = now() where tenant_id = ${tenantId()} and reference = ${reference} and assigned_to is null returning reference`;
  if (!done.length) return "already_assigned";
  await log(sql, c.conversation_id, staff.name, `${reference} picked up by ${staff.name}`);
  await emitEvent(sql, "case.updated", { reference, status: "open", assigned_to: staff.name });
  return null;
}

/** Move a case to another team (it waits there for someone to pick it up). */
export async function moveTeam(sql: Sql, reference: string, team: string, staff: StaffUser): Promise<RoutingError | null> {
  const known = await teams(sql);
  if (!known.includes(team)) return "unknown_team";
  const [c] = await sql<{ conversation_id: string | null; status: string; team: string | null }[]>`
    select conversation_id, status, team from escalations where tenant_id = ${tenantId()} and reference = ${reference}`;
  if (!c) return "not_found";
  if (c.status !== "open") return "closed";
  if (c.team === team) return null;
  await sql`update escalations set team = ${team}, assigned_to = null, assigned_at = null where tenant_id = ${tenantId()} and reference = ${reference}`;
  await log(sql, c.conversation_id, staff.name, `${reference} moved from ${c.team ?? "no team"} to ${team} by ${staff.name}`);
  await emitEvent(sql, "case.updated", { reference, status: "open", team, moved_by: staff.name });
  return null;
}

const UP: Record<string, string> = { normal: "high", high: "urgent", urgent: "urgent" };

/**
 * Open cases past their response target that nobody has picked up: flagged overdue once, logged, sent to
 * webhooks, and (rule route_overdue_raise) one step more urgent. Runs whenever the Staff queue loads.
 */
export async function flagOverdue(sql: Sql, now = new Date()): Promise<string[]> {
  const late = await sql<{ reference: string; conversation_id: string | null; urgency: string; team: string | null }[]>`
    select reference, conversation_id, urgency, team from escalations
    where tenant_id = ${tenantId()} and status = 'open' and assigned_to is null and overdue_at is null and respond_by is not null and respond_by < ${now}`;
  if (!late.length) return [];
  const rules = await Rules.load(sql);
  const raise = rules.on("route_overdue_raise");
  const flagged: string[] = [];
  for (const c of late) {
    const urgency = raise ? UP[c.urgency] ?? c.urgency : c.urgency;
    const done = await sql`update escalations set overdue_at = ${now}, urgency = ${urgency} where tenant_id = ${tenantId()} and reference = ${c.reference} and overdue_at is null returning reference`;
    if (!done.length) continue;
    flagged.push(c.reference);
    await log(sql, c.conversation_id, "Routing", `${c.reference} passed its response target with nobody on it${c.team ? ` (${c.team})` : ""}${urgency !== c.urgency ? ` · urgency raised to ${urgency}` : ""}`);
    await emitEvent(sql, "case.updated", { reference: c.reference, status: "open", overdue: true, urgency, team: c.team });
  }
  return flagged;
}

// ---------------------------------------------------------------- the Routing page (Tomi, Nov 30)
// Its own console page: which team each category of issue goes to. The two switches about how the team works cases
// (route_auto_assign, route_overdue_raise) live on the Cases screen. Changes go through the rules' change workflow
// (proposeChange): a supervisor's or admin's goes live, anyone else's waits for approval.

/** A plain example of what falls into each category, for the Routing page. */
export const CATEGORY_EXAMPLES: Record<string, string> = {
  "Account access": "locked out, a password reset",
  "Airtime and bills": "airtime or a bill paid but not delivered",
  Balances: "a balance that looks wrong",
  Cards: "a lost, frozen or replacement card",
  "Checkout payments": "paid a merchant, nothing arrived",
  Complaint: "a formal complaint",
  "Failed payments and reversals": "a failed payment still debited, a reversal",
  "Fees and limits": "a fee disputed, a limit to change",
  "Fraud and scams": "a scam in progress, a charge they didn't make",
  "General question": "how something works",
  "Incoming payments": "a payment to them that hasn't arrived",
  Loans: "a payoff quote, a deferral",
  "Merchant payouts": "a delayed settlement, a held payout",
  "Payment tracing": "tracing a payment across banks",
  Payouts: "a late or failed payout, a recall",
  "Transactions and disputes": "a failed card payment, a double charge",
  "USSD and agent banking": "a USSD debit, an agent deposit",
  "Verification (KYC)": "documents rejected, a review taking long",
};

export async function routingView(sql: Sql) {
  const rows = await sql<{ id: string; value: string }[]>`select id, value from rules where tenant_id = ${tenantId()} and id in ${sql(ALL_CATEGORIES.map(routeRuleId))}`;
  const value = new Map(rows.map((r) => [r.id, r.value.trim()]));
  const pending = await sql<{ id: number; rule_id: string; new_value: string; changed_by: string }[]>`
    select id, rule_id, new_value, changed_by from rule_changes where tenant_id = ${tenantId()} and status = 'pending' and market is null and rule_id in ${sql(ALL_CATEGORIES.map(routeRuleId))}`;
  const people = await members(sql);
  return {
    categories: ALL_CATEGORIES.filter((c) => value.has(routeRuleId(c))).map((category) => {
      const rule = routeRuleId(category);
      const team = value.get(rule) || DEFAULT_TEAM;
      const p = pending.find((x) => x.rule_id === rule);
      return {
        category, rule, team, example: CATEGORY_EXAMPLES[category] ?? null,
        members: people.filter((m) => m.teams.includes(team)).map((m) => m.name),
        pending: p ? { id: p.id, team: p.new_value, by: p.changed_by } : null,
      };
    }),
    teams: await teams(sql),
    // Case emails (Dec 1): each team's shared inbox, if set, beside its members.
    inboxes: Object.fromEntries((await sql<{ team: string; email: string }[]>`select team, email from team_inboxes where tenant_id = ${tenantId()}`).map((r) => [r.team, r.email])),
  };
}
