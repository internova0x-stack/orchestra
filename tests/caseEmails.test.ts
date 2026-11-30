// Case emails (Dec 1, Tomi: "Email the team on new cases"): the routed team is emailed when an urgent or high case opens
// and when a case goes overdue with nobody on it. The database tests need TEST_DATABASE_URL.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import postgres from "postgres";
import { walled } from "../lib/wall.ts";
import { seed } from "../lib/seed.ts";
import { notifyCase, setTeamInbox, teamRecipients, caseEmailsFor } from "../lib/caseEmails.ts";
import { flagOverdue } from "../lib/routing.ts";

const url = process.env.TEST_DATABASE_URL;
const sql = url ? walled(postgres(url, { prepare: false, onnotice: () => {} })) : null;
const skip = !sql && "TEST_DATABASE_URL not set";
after(async () => { await sql?.end(); });

const open = (ref: string, urgency: string, team: string, extra: { respondBy?: Date; assigned?: string } = {}) =>
  sql!`insert into escalations (reference, urgency, trigger, summary, team, respond_by, assigned_to)
    values (${ref}, ${urgency}, 'records_missing_or_contradictory', ${sql!.json({ why: "Records missing or contradictory", request: "SECRET-REQUEST-TEXT", customer: { user: "Ada Okafor" } } as never)}, ${team}, ${extra.respondBy ?? null}, ${extra.assigned ?? null})`;

test("case emails: the team's members and shared inbox, at the urgencies switched on, once per case; practice mode records them", { skip }, async () => {
  await seed(sql!, new Date());
  await sql!`update staff_users set teams = '{"Customer support","Payments team"}', active = true where id = 'ife'`;
  await sql!`update staff_users set teams = '{"Payments team","Cards team"}', active = true where id = 'bayo'`;
  delete process.env.ORCHESTRA_NOTIFY_FROM;
  try {
    assert.deepEqual(await teamRecipients(sql!, "Payments team"), ["bayo@yourbank.example", "ife@yourbank.example"]);
    // A shared inbox: a known team and a real address only; supervisors set it (the route checks rules_approve).
    assert.equal((await setTeamInbox(sql!, "Nowhere team", "x@y.example", { name: "Bayo" })).ok, false);
    assert.equal((await setTeamInbox(sql!, "Payments team", "not an email", { name: "Bayo" })).ok, false);
    assert.ok((await setTeamInbox(sql!, "Payments team", " Payments@YourBank.example ", { name: "Bayo" })).ok);
    assert.ok((await teamRecipients(sql!, "Payments team")).includes("payments@yourbank.example"));

    await open("ESC-E1", "high", "Payments team");
    assert.deepEqual(await notifyCase(sql!, "ESC-E1", "opened"), { sent: true });
    assert.deepEqual(await notifyCase(sql!, "ESC-E1", "opened"), { sent: false, why: "already_sent" }, "once per case");
    const [m] = await sql!<{ recipients: string[]; subject: string; body: string; practice: boolean }[]>`select recipients, subject, body, practice from case_emails where reference = 'ESC-E1'`;
    assert.equal(m.practice, true, "no Postmark settings: recorded, not sent");
    assert.equal(m.recipients.length, 3);
    assert.equal(m.subject, "High case ESC-E1 for the Payments team");
    assert.match(m.body, /cases\?case=ESC-E1/);
    assert.match(m.body, /Why it was handed over: Records missing or contradictory/);
    assert.ok(!/SECRET-REQUEST-TEXT|Ada Okafor/.test(m.body), "never what the customer wrote or who they are");
    assert.equal((await caseEmailsFor(sql!, "ESC-E1")).length, 1);
    assert.ok((await sql!`select 1 from audit_log where tool = 'case_email' and summary like 'ESC-E1 · new case email to the Payments team (3 people) · practice%'`).length);

    // Normal cases: off by default; on when switched on.
    await open("ESC-E2", "normal", "Payments team");
    assert.deepEqual(await notifyCase(sql!, "ESC-E2", "opened"), { sent: false, why: "switched_off" });
    await sql!`update rules set value = 'on' where id = 'notify_case_normal'`;
    assert.deepEqual(await notifyCase(sql!, "ESC-E2", "opened"), { sent: true });

    // A team with nobody to email: recorded with the reason, and the activity log says so.
    await open("ESC-E3", "urgent", "Lending team");
    assert.deepEqual(await notifyCase(sql!, "ESC-E3", "opened"), { sent: false, why: "nobody" });
    assert.match((await caseEmailsFor(sql!, "ESC-E3"))[0].error!, /Nobody to email/);

    // Overdue: found by flagOverdue, emailed (after the response, so wait for it); never when someone has it.
    await open("ESC-E4", "high", "Cards team", { respondBy: new Date(Date.now() - 60_000) });
    await open("ESC-E5", "high", "Cards team", { respondBy: new Date(Date.now() - 60_000), assigned: "Bayo Adewale" });
    assert.deepEqual(await flagOverdue(sql!), ["ESC-E4"]);
    for (let i = 0; i < 50 && !(await caseEmailsFor(sql!, "ESC-E4")).length; i++) await new Promise((r) => setTimeout(r, 20));
    const [over] = await caseEmailsFor(sql!, "ESC-E4");
    assert.deepEqual([over.kind, over.recipients], ["overdue", ["bayo@yourbank.example"]]);
    assert.deepEqual(await notifyCase(sql!, "ESC-E5", "overdue"), { sent: false, why: "someone_on_it" });

    // Sent for real: from Orchestra's notifications address through Postmark, one email per person.
    process.env.POSTMARK_SERVER_TOKEN = "test-server-token";
    process.env.ORCHESTRA_NOTIFY_FROM = "notifications@orchestra.example";
    const sent: { From: string; To: string; Subject: string }[] = [];
    const stub = (async (_u: unknown, init?: RequestInit) => { sent.push(JSON.parse(String(init!.body))); return new Response(JSON.stringify({ MessageID: "m" }), { status: 200 }); }) as typeof fetch;
    await open("ESC-E6", "urgent", "Payments team");
    assert.deepEqual(await notifyCase(sql!, "ESC-E6", "opened", stub), { sent: true });
    assert.deepEqual(sent.map((s) => [s.From, s.To]), [
      ["notifications@orchestra.example", "bayo@yourbank.example"], ["notifications@orchestra.example", "ife@yourbank.example"], ["notifications@orchestra.example", "payments@yourbank.example"],
    ]);
    assert.equal((await caseEmailsFor(sql!, "ESC-E6"))[0].practice, false);
  } finally {
    delete process.env.POSTMARK_SERVER_TOKEN;
    delete process.env.ORCHESTRA_NOTIFY_FROM;
    await sql!`delete from team_inboxes`;
    await seed(sql!, new Date());
  }
});
