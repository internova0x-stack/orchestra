# API and webhook check (1 December 2026)

An end-to-end check of the Orchestra API (`/api/v1`) and its webhooks, run against the built app with the real model.
Result: **50 of 50 checks pass**, and every webhook delivery (all eight event types plus the console's test event)
carried a valid, fresh `Orchestra-Signature`.

How it was run:
- The app (`next build`, `next start`) on a local Postgres, after Reset demo.
- `receiver.mjs` stands in for a bank's webhook receiver. It is an HTTPS server under a made-up public name
  (`hooks.orchestra-test.example`, pointed at this machine, with its own certificate, which the app was told to trust).
  It checks the signature of every delivery and can answer 500 until it is "fixed", to test retries. Orchestra's rule
  that webhooks only go to public `https://` addresses was left as it is, and checked.
- `check.mjs` does what a bank's developer would. Signed in as the operations admin, it creates an API key and two
  endpoints (one healthy, one failing). It then calls every `/api/v1` route, including the error cases. Bayo
  (supervisor) approves the case and reviews the conversation. Finally it revokes the key.

Found and fixed during the check: a Yes/Cancel sent without words did nothing. This covered the Channel API's own
documented `{ "confirm": true }` and the email channel's secure-link page. The turn now reads it as the buttons'
words, as the chat app sends them (`lib/agent.ts`, test in `tests/tools.test.ts`).

| Area | Check | Result | Detail |
|---|---|---|---|
| Keys | an admin creates an API key (shown once) | Pass | orc_Vi7DIMiZ_… |
| Webhooks | endpoints added; signing secret returned once | Pass |  |
| Webhooks | refuses an endpoint on plain http | Pass | Use an https:// address. |
| Webhooks | refuses an endpoint on this machine | Pass | Use a public address. |
| Webhooks | refuses an endpoint on private network | Pass | Use a public address, not an IP on a private network. |
| Webhooks | adding an endpoint needs a console sign-in | Pass | HTTP 401 |
| Webhooks | Send a test event: delivered | Pass | {"status":"delivered","last_status":200,"last_error":null} |
| Webhooks | test event arrives with a valid, fresh signature | Pass | ua Orchestra-Webhooks/1 |
| Auth | no key → 401 | Pass |  |
| Auth | wrong key → 401 | Pass |  |
| Channel | open a conversation for a signed-in customer → 201 with greeting | Pass | Hi, I'm Alexis, the AI support assistant. I'm happy to help, |
| Channel | message → Alexis's reply, no identity form (already verified), payment card | Pass | Hi Ada, I've found it. Your $4,200.00 payment to Lumen Print (PO-88190) is still processin |
| Webhooks | message.created for Alexis's reply, signed | Pass |  |
| Channel | GET the conversation so far | Pass |  |
| Channel | unknown verified_user_id → 404 | Pass | HTTP 404 |
| Channel | message to an unknown conversation → 404 | Pass |  |
| Channel | empty message → 400 | Pass |  |
| Channel | not signed in → reply asks for the identity check (needs: identity) | Pass | I'm sorry about the mix-up, and I'll help get this moving. Before I can look at  |
| Channel | identity answers → verified and carries on | Pass | Thanks, Ada, you're verified. I found PO-88213: $14,500.00 to Northgate Supplies |
| Channel | an action comes back as needs: confirm (Yes/Cancel) | Pass | Recall the $14,500.00 payout to Northgate Supplies (PO-88213)? |
| Channel | confirm: true → recall prepared and handed off with a reference | Pass | {"reference":"ESC-1042","urgency":"high","respond":"today by 13:00"} |
| Webhooks | case.created delivered with the handoff, signed | Pass | high |
| Webhooks | case.created carries no full account numbers | Pass |  |
| Retries | a failing receiver gets the delivery (and answers 500) | Pass |  |
| Retries | the console shows it as not delivered, with the error | Pass | pending, last status 500 |
| Retries | Retry in the console → delivered once the receiver is back | Pass | retried 1, now delivered |
| Retries | the retry resends the same event id (receiver can de-duplicate) | Pass | 2 attempts |
| Team replies | a CRM agent's reply → taken over in their name | Pass | {"ok":true,"handled_by":"Ife Adeyemi"} |
| Webhooks | conversation.taken_over delivered, signed | Pass |  |
| Webhooks | message.created for the team's reply, signed | Pass |  |
| Team replies | while the team has it, Alexis stays quiet (reply null, handled_by set) | Pass |  |
| Team replies | hand_back: true → back to Alexis | Pass | {"ok":true,"handled_by":null} |
| Webhooks | conversation.handed_back delivered, signed | Pass |  |
| Team replies | no name → 400 | Pass |  |
| Team replies | a card number in a team reply is masked before it goes anywhere | Pass |  |
| Cases | Bayo approves ESC-1042 on the Cases screen | Pass | {"ok":true,"status":"approved"} |
| Webhooks | case.updated after the supervisor's approval, signed | Pass | approved |
| Events | recall.updated (REC-5001 approved) → 202 | Pass | {"ok":true,"applied":true} |
| Events | the same event id again → 200, applied once | Pass | {"ok":true,"applied":false,"duplicate":true} |
| Events | unknown type → 400 | Pass |  |
| Events | unknown reference → 404 | Pass |  |
| Webhooks | customer.notified (the proactive text to the customer), signed | Pass |  |
| Events | verification.updated (Harbour and Vine approved) → 202 | Pass | {"ok":true,"applied":true} |
| Listen | a helpdesk ticket → 202 with category, routing and a draft | Pass | {"category":"Payment tracing","urgency":"high","summary":"Customer says a transfer to Castellan GmbH (ref PO-8 |
| Webhooks | interaction.analyzed delivered, signed | Pass |  |
| Listen | missing messages → 400 | Pass |  |
| Messages | Bayo reviews the conversation (good) | Pass | {"ok":true} |
| Webhooks | conversation.reviewed delivered, signed | Pass | good |
| Keys | Revoke → the key stops working at once | Pass |  |
| Webhooks | every delivery carried a valid signature | Pass | 19 deliveries, 0 unverified |
