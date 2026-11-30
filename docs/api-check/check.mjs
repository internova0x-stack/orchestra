// End-to-end check of the Orchestra API (/api/v1) and its webhooks against a running app.
import { readFileSync, writeFileSync, existsSync, rmSync } from "node:fs";
import { randomUUID } from "node:crypto";

const B = process.env.ORCHESTRA_URL ?? "http://localhost:3100";
const HOOK = "https://hooks.orchestra-test.example:8443";
const DIR = "/var/tmp/orch-hooks";
const cookie = (f) => readFileSync(f, "utf8").split("\n").map((l) => l.split("\t")).filter((p) => p.length >= 7).map((p) => `${p[5]}=${p[6]}`).join("; ");
const BAYO = cookie(process.env.BAYO_COOKIES ?? "/var/tmp/bayo.jar");
const ADMIN = cookie(process.env.ADMIN_COOKIES ?? "/var/tmp/admin.jar");

const results = [];
const check = (area, name, pass, detail = "") => { results.push({ area, name, pass: !!pass, detail }); console.log(`${pass ? "PASS" : "FAIL"} [${area}] ${name}${detail ? " — " + detail : ""}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function req(method, path, { key, ck, body } = {}) {
  const headers = { "content-type": "application/json", origin: B };
  if (key) headers.authorization = `Bearer ${key}`;
  if (ck) headers.cookie = ck;
  const res = await fetch(B + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch {}
  return { status: res.status, json, text };
}
const deliveries = () => existsSync(`${DIR}/deliveries.jsonl`) ? readFileSync(`${DIR}/deliveries.jsonl`, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
async function waitFor(pred, ms = 20000) { const t = Date.now(); while (Date.now() - t < ms) { const d = deliveries().find(pred); if (d) return d; await sleep(500); } return null; }

// ---- Setup in the console, as a supervisor would on the API page
rmSync(`${DIR}/deliveries.jsonl`, { force: true }); rmSync(`${DIR}/healed`, { force: true });
await req("POST", "/api/reset", { ck: ADMIN });
// Start clean: remove endpoints left by earlier runs (they survive Reset demo, like a bank's own settings).
for (const e of (await req("GET", "/api/admin/webhooks", { ck: ADMIN })).json?.endpoints ?? []) await req("DELETE", `/api/admin/webhooks/${e.id}`, { ck: ADMIN });
const RUN = randomUUID().slice(0, 6);
const k = await req("POST", "/api/admin/keys", { ck: ADMIN, body: { name: "API check" } });
check("Keys", "an admin creates an API key (shown once)", k.status === 200 && /^orc_/.test(k.json?.key ?? ""), k.json?.prefix);
const KEY = k.json.key;
const ALL = ["case.created", "case.updated", "conversation.taken_over", "conversation.handed_back", "conversation.reviewed", "message.created", "customer.notified", "interaction.analyzed"];
const good = await req("POST", "/api/admin/webhooks", { ck: ADMIN, body: { url: `${HOOK}/good-${RUN}`, events: ALL } });
const bad = await req("POST", "/api/admin/webhooks", { ck: ADMIN, body: { url: `${HOOK}/fail-${RUN}`, events: ["case.created"] } });
check("Webhooks", "endpoints added; signing secret returned once", good.json?.ok && /^whsec_/.test(good.json?.secret ?? "") && bad.json?.ok);
writeFileSync(`${DIR}/secrets.json`, JSON.stringify({ [`/good-${RUN}`]: good.json.secret, [`/fail-${RUN}`]: bad.json.secret }));
for (const [url, why] of [["http://hooks.orchestra-test.example/x", "plain http"], ["https://localhost/x", "this machine"], ["https://10.0.0.5/x", "private network"]]) {
  const r = await req("POST", "/api/admin/webhooks", { ck: ADMIN, body: { url, events: ["case.created"] } });
  check("Webhooks", `refuses an endpoint on ${why}`, r.status === 400, r.json?.error);
}
const noPerm = await req("POST", "/api/admin/webhooks", { body: { url: `${HOOK}/x`, events: ["case.created"] } });
check("Webhooks", "adding an endpoint needs a console sign-in", noPerm.status === 401 || noPerm.status === 403, `HTTP ${noPerm.status}`);

// ---- Test event from the console
const t = await req("POST", `/api/admin/webhooks/${good.json.id}`, { ck: ADMIN, body: { action: "test" } });
check("Webhooks", "Send a test event: delivered", t.json?.delivery?.status === "delivered", JSON.stringify(t.json?.delivery));
const td = await waitFor((d) => d.path === `/good-${RUN}` && d.type === "test");
check("Webhooks", "test event arrives with a valid, fresh signature", td?.verified && td?.fresh, td ? `ua ${td.ua}` : "not received");

// ---- Authentication
check("Auth", "no key → 401", (await req("POST", "/api/v1/conversations", { body: {} })).status === 401);
check("Auth", "wrong key → 401", (await req("POST", "/api/v1/conversations", { key: "orc_nope_123", body: {} })).status === 401);

// ---- Channel API: a customer the bank's app already signed in
const c1 = await req("POST", "/api/v1/conversations", { key: KEY, body: { channel: "whatsapp", verified_user_id: "ada", external_ref: "wa:+447700900123" } });
check("Channel", "open a conversation for a signed-in customer → 201 with greeting", c1.status === 201 && c1.json?.conversation_id && c1.json?.greeting, (c1.json?.greeting ?? "").slice(0, 60));
const C1 = c1.json.conversation_id;
const m1 = await req("POST", `/api/v1/conversations/${C1}/messages`, { key: KEY, body: { text: "Where is my payment to Lumen Print? I sent $4,200 two days ago." } });
check("Channel", "message → Alexis's reply, no identity form (already verified), payment card", m1.status === 200 && m1.json?.reply && !m1.json.needs.some((n) => n.type === "identity") && m1.json.cards?.some((c) => c.reference === "PO-88190"), (m1.json?.reply ?? "").slice(0, 90));
const mc = await waitFor((d) => d.type === "message.created" && d.body.includes(C1), 8000);
check("Webhooks", "message.created for Alexis's reply, signed", mc?.verified, mc ? "" : "not received (may be sent only for channels that deliver it)");
const g1 = await req("GET", `/api/v1/conversations/${C1}`, { key: KEY });
check("Channel", "GET the conversation so far", g1.status === 200 && JSON.stringify(g1.json).includes("Lumen Print"));
const unknownUser = await req("POST", "/api/v1/conversations", { key: KEY, body: { verified_user_id: "nobody-here" } });
check("Channel", "unknown verified_user_id → 404", unknownUser.status === 404, `HTTP ${unknownUser.status}`);
check("Channel", "message to an unknown conversation → 404", (await req("POST", `/api/v1/conversations/${randomUUID()}/messages`, { key: KEY, body: { text: "hi" } })).status === 404);
check("Channel", "empty message → 400", (await req("POST", `/api/v1/conversations/${C1}/messages`, { key: KEY, body: {} })).status === 400);

// ---- Channel API: identity check, confirmation and a handoff (test 4 over the API)
const c2 = await req("POST", "/api/v1/conversations", { key: KEY, body: { channel: "app", external_ref: "api-check" } });
const C2 = c2.json.conversation_id;
const a1 = await req("POST", `/api/v1/conversations/${C2}/messages`, { key: KEY, body: { text: "I sent $14,500 to the wrong supplier this morning, PO-88213 to Northgate Supplies. Please recall it." } });
check("Channel", "not signed in → reply asks for the identity check (needs: identity)", a1.json?.needs?.some((n) => n.type === "identity"), (a1.json?.reply ?? "").slice(0, 80));
let a2 = await req("POST", `/api/v1/conversations/${C2}/messages`, { key: KEY, body: { identity: { full_name: "Ada Okafor", date_of_birth: "1988-03-14", registration_number: "11482037" } } });
check("Channel", "identity answers → verified and carries on", a2.status === 200 && a2.json?.reply && !a2.json.needs.some((n) => n.type === "identity"), (a2.json?.reply ?? "").slice(0, 80));
if (!a2.json?.needs?.some((n) => n.type === "confirm")) a2 = await req("POST", `/api/v1/conversations/${C2}/messages`, { key: KEY, body: { text: "Yes, that's the one. Please recall it." } });
const conf = a2.json?.needs?.find((n) => n.type === "confirm");
check("Channel", "an action comes back as needs: confirm (Yes/Cancel)", !!conf, conf?.action);
const a3 = await req("POST", `/api/v1/conversations/${C2}/messages`, { key: KEY, body: { confirm: true } });
check("Channel", "confirm: true → recall prepared and handed off with a reference", a3.json?.handoff?.reference, JSON.stringify(a3.json?.handoff));
const cc = await waitFor((d) => d.path === `/good-${RUN}` && d.type === "case.created");
check("Webhooks", "case.created delivered with the handoff, signed", cc?.verified && cc.body.includes(a3.json?.handoff?.reference ?? "??"), cc ? JSON.parse(cc.body).data?.urgency : "not received");
check("Webhooks", "case.created carries no full account numbers", cc && !/\b\d{8,}\b/.test(JSON.parse(cc.body).data ? JSON.stringify(JSON.parse(cc.body).data).replace(/\d{4}-\d{2}-\d{2}T[\d:.]+Z/g, "") : ""));

// ---- Retries: the failing endpoint
const f1 = await waitFor((d) => d.path === `/fail-${RUN}` && d.type === "case.created");
check("Retries", "a failing receiver gets the delivery (and answers 500)", f1?.status === 500 && f1.verified);
const list1 = await req("GET", "/api/admin/webhooks", { ck: ADMIN });
const failed = list1.json?.deliveries?.find((d) => d.endpoint_id === bad.json.id && d.event === "case.created");
check("Retries", "the console shows it as not delivered, with the error", failed && failed.status !== "delivered", failed ? `${failed.status}, last status ${failed.last_status}` : "missing");
writeFileSync(`${DIR}/healed`, "1");
const rt = await req("POST", `/api/admin/webhooks/${bad.json.id}`, { ck: ADMIN, body: { action: "retry" } });
await sleep(3000);
const list2 = await req("GET", "/api/admin/webhooks", { ck: ADMIN });
const after = list2.json?.deliveries?.find((d) => d.id === failed?.id);
check("Retries", "Retry in the console → delivered once the receiver is back", after?.status === "delivered", `retried ${rt.json?.retried}, now ${after?.status}`);
const sameEvent = deliveries().filter((d) => d.path === `/fail-${RUN}` && d.type === "case.created").map((d) => JSON.parse(d.body).id);
check("Retries", "the retry resends the same event id (receiver can de-duplicate)", sameEvent.length >= 2 && new Set(sameEvent).size === 1, `${sameEvent.length} attempts`);

// ---- Team replies from a CRM
const tr = await req("POST", `/api/v1/conversations/${C1}/team-replies`, { key: KEY, body: { name: "Ife Adeyemi", text: "Hi Ada, I've checked with the intermediary bank and will update you by 3pm." } });
check("Team replies", "a CRM agent's reply → taken over in their name", tr.status === 200 && tr.json?.handled_by === "Ife Adeyemi", JSON.stringify(tr.json));
const to = await waitFor((d) => d.type === "conversation.taken_over" && d.body.includes(C1));
check("Webhooks", "conversation.taken_over delivered, signed", to?.verified);
const mc2 = await waitFor((d) => d.type === "message.created" && d.body.includes("intermediary bank and will update"));
check("Webhooks", "message.created for the team's reply, signed", mc2?.verified);
const paused = await req("POST", `/api/v1/conversations/${C1}/messages`, { key: KEY, body: { text: "Thanks, anything else?" } });
check("Team replies", "while the team has it, Alexis stays quiet (reply null, handled_by set)", paused.json?.reply === null && paused.json?.handled_by === "Ife Adeyemi");
const hb = await req("POST", `/api/v1/conversations/${C1}/team-replies`, { key: KEY, body: { name: "Ife Adeyemi", hand_back: true } });
check("Team replies", "hand_back: true → back to Alexis", hb.status === 200 && !hb.json?.handled_by, JSON.stringify(hb.json));
const hbw = await waitFor((d) => d.type === "conversation.handed_back" && d.body.includes(C1));
check("Webhooks", "conversation.handed_back delivered, signed", hbw?.verified);
check("Team replies", "no name → 400", (await req("POST", `/api/v1/conversations/${C1}/team-replies`, { key: KEY, body: { text: "x" } })).status === 400);
const secretReply = await req("POST", `/api/v1/conversations/${C1}/team-replies`, { key: KEY, body: { name: "Ife Adeyemi", text: "Your card 4539 1488 0343 6467 is fine" } });
await sleep(1500);
const leaked = deliveries().some((d) => d.body.includes("4539 1488 0343 6467"));
check("Team replies", "a card number in a team reply is masked before it goes anywhere", secretReply.status === 200 && !leaked);
await req("POST", `/api/v1/conversations/${C1}/team-replies`, { key: KEY, body: { name: "Ife Adeyemi", hand_back: true } });

// ---- The team decides on the Cases screen (Bayo, supervisor) → case.updated
const ESC = a3.json?.handoff?.reference;
const dec = await req("POST", `/api/staff/${ESC}`, { ck: BAYO, body: { decision: "approve", note: "Checked with the customer." } });
check("Cases", `Bayo approves ${ESC} on the Cases screen`, dec.status === 200, dec.text.slice(0, 100));
const cu = await waitFor((d) => d.type === "case.updated" && d.body.includes(ESC ?? "??"), 10000);
check("Webhooks", "case.updated after the supervisor's approval, signed", cu?.verified && /approve/.test(cu.body), cu ? JSON.parse(cu.body).data?.status : "not received");

// ---- Events API
const recallRef = (await req("GET", `/api/v1/conversations/${C2}`, { key: KEY })).text.match(/REC-\d+/)?.[0] ?? "REC-5001";
const evId = `bank-evt-${randomUUID().slice(0, 8)}`;
const e1 = await req("POST", "/api/v1/events", { key: KEY, body: { id: evId, type: "recall.updated", data: { reference: recallRef, status: "approved" } } });
check("Events", `recall.updated (${recallRef} approved) → 202`, e1.status === 202, e1.text.slice(0, 120));
const e2 = await req("POST", "/api/v1/events", { key: KEY, body: { id: evId, type: "recall.updated", data: { reference: recallRef, status: "approved" } } });
check("Events", "the same event id again → 200, applied once", e2.status === 200, e2.text.slice(0, 80));
check("Events", "unknown type → 400", (await req("POST", "/api/v1/events", { key: KEY, body: { id: "x1", type: "payout.exploded", data: {} } })).status === 400);
check("Events", "unknown reference → 404", (await req("POST", "/api/v1/events", { key: KEY, body: { id: "x2", type: "recall.updated", data: { reference: "REC-9999", status: "approved" } } })).status === 404);
const cn = await waitFor((d) => d.type === "customer.notified", 10000);
check("Webhooks", "customer.notified (the proactive text to the customer), signed", cn?.verified, cn ? JSON.parse(cn.body).data?.kind ?? "" : "not received");
const v1 = await req("POST", "/api/v1/events", { key: KEY, body: { id: `bank-evt-${randomUUID().slice(0, 8)}`, type: "verification.updated", data: { holder_id: "harbour", status: "approved" } } });
check("Events", "verification.updated (Harbour and Vine approved) → 202", v1.status === 202, v1.text.slice(0, 100));

// ---- Listen mode
const li = await req("POST", "/api/v1/interactions", { key: KEY, body: { source: "zendesk", external_id: `ZD-${Date.now()}`, subject: "Payment still not received", customer: { email: "ada@brightline.example.com" }, messages: [{ id: "m1", from: "customer", text: "My transfer to Castellan GmbH still hasn't arrived and it's been a week. Ref PO-88102." }] } });
check("Listen", "a helpdesk ticket → 202 with category, routing and a draft", li.status === 202 && li.json?.analysis, li.status === 409 ? "listen mode is switched off on the Rules screen" : JSON.stringify(li.json?.analysis ?? {}).slice(0, 140));
const ia = await waitFor((d) => d.type === "interaction.analyzed", 15000);
check("Webhooks", "interaction.analyzed delivered, signed", ia?.verified, ia ? "" : "not received");
check("Listen", "missing messages → 400", (await req("POST", "/api/v1/interactions", { key: KEY, body: { source: "zendesk", external_id: "x" } })).status === 400);

// ---- The team reviews a conversation in Messages → conversation.reviewed
const rvw = await req("POST", `/api/cases/${C1}`, { ck: BAYO, body: { action: "review", rating: "good", note: "Clear and correct." } });
check("Messages", "Bayo reviews the conversation (good)", rvw.status === 200, rvw.text.slice(0, 100));
const rw = await waitFor((d) => d.type === "conversation.reviewed" && d.body.includes(C1), 10000);
check("Webhooks", "conversation.reviewed delivered, signed", rw?.verified, rw ? JSON.parse(rw.body).data?.rating ?? "" : "not received");

// ---- Revoking the key
const rv = await req("DELETE", `/api/admin/keys/${k.json.id}`, { ck: ADMIN });
check("Keys", "Revoke → the key stops working at once", rv.status === 200 && (await req("GET", `/api/v1/conversations/${C1}`, { key: KEY })).status === 401);

// ---- Every delivery signed
const all = deliveries().filter((d) => d.path.endsWith(RUN));
check("Webhooks", "every delivery carried a valid signature", all.length && all.every((d) => d.verified), `${all.length} deliveries, ${all.filter((d) => !d.verified).length} unverified`);
writeFileSync(`${DIR}/results.json`, JSON.stringify(results, null, 2));
console.log(`\n${results.filter((r) => r.pass).length} of ${results.length} checks pass`);
