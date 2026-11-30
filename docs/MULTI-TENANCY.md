# Clients on one platform (Phase 1 of the back office plan)

Decision (Tomi, Dec 1): one shared platform for many clients (option A), with a dedicated copy per client as an
enterprise feature (option B). The back office (preview: Clients, onboarding, figures, issues, usage and billing, access
log) comes after this phase. See `docs/BACKLOG.md`, "Shared platform and back office".

## The rule

Every record Orchestra keeps belongs to one client (`tenant_id`, a row in `tenants`). Every query that reads or changes
a client's records names its client. No client can ever see or change another's. The simulated bank (businesses,
transfers, cards…) is the demo client's stand-in for a real bank's systems; a real client's records stay in their own
systems behind their Bank Connector.

## Steps (each one leaves the live site working as before)

1. **Foundation** (built Dec 1): `tenants` (the demo client "Demo bank"), `tenant_id` on the 31 tables Orchestra keeps,
   defaulting to `demo`; `lib/tenant.ts` (`withTenant`, `tenantId`, AsyncLocalStorage). Behaviour unchanged.
2. **Resolve the client on every way in** (built Dec 1): every route handler is wrapped in `tenantRequest` (a test checks
   all of them), which starts each request as the demo client; what identifies the caller names its client from its own
   record with `useTenant`: the console sign-in (`staff_users.tenant_id`; new accounts and sessions take it), an API key
   (new keys take the maker's client), the widget key, the support email's inbound secret, a connector's webhook token,
   the email form link (the conversation's client). The customer app, the sample customers and the simulated bank's
   reference API stay the demo client's. A request that would name two different clients is refused.
3. **Scope every query** (built Dec 1), module by module, each with a two-client test that the other client's rows never appear:
   rules and rule changes (primary key becomes client + rule); conversations, the audit log and Messages; cases, routing
   and team members; actions (recalls, disputes, reversals, waivers, deferrals, proofs, claims, watches, outbox);
   channels (widget and email: one row per client instead of one in all); API keys, webhooks, events, CRM; usage and
   billing; data protection (retention and deletion per client).
   - Rules (built Dec 1): `rules` keyed by client + rule, `rule_overrides` by client + rule + market (pointing at its
     client's rule); every read and change in `lib/rules.ts`, `ruleChanges.ts`, `ruleEdit.ts`, `policyExtract.ts`, the
     routing teams and `/api/rules` names `tenantId()`; rules a new version adds reach every client. Reset demo still
     reloads the rules of all clients until step 6.
   - Conversations, the audit log and Messages (built Dec 1): every query on `conversations`, `audit_log` and
     `conversation_reviews` names its client (inserts carry `tenant_id`; joins match on it), including the Cases list,
     a case's activity, take-over, team replies, reviews, drafts, staff actions, listen mode, proactive messages, email
     threading, the widget's per-visitor limit, retention and erasure. The email form link alone looks across clients,
     because it is how a request's client is found (step 2).
   - Cases, routing and team members (built Dec 1): every query on `escalations` and `staff_users` names its client
     (the Cases list and a case, decisions, pick up, assign, move, overdue, auto-assign, members, the Team page, the
     last-admin check, the sample team). Sign-in, sessions, login attempts, the email-taken check and first-time setup
     look across clients: an email is one account on the whole platform, and they are how a request's client is found.
   - Actions (built Dec 1): every query on recalls, disputes, reversals, waivers, deferral requests, proofs, claim drafts,
     card replacements, case watches and the outbox names its client; "one per record" (a payout's recall or proof, a
     transaction's dispute, a payment's reversal, a fee's waiver, a case's watch) holds within each client. These tables
     still point at the simulated bank's records (transfers, businesses…); step 4 removes those links for real clients.
   - Channels (built Dec 1): `chat_widget` and `email_channel` are keyed by client (one website chat and one support
     email each, upgraded in place); every read and change names the client, practice emails carry it. `liveWidget` (by
     the public key) and `inboundSecretOk` (by the secret in the inbound address, unique) look across clients: they are
     how a widget or email request's client is found.
   - API keys, webhooks, events and CRM (built Dec 1): every query on api_keys, webhook_endpoints, webhook_deliveries,
     api_events_received, crm_connectors, crm_records and crm_sandbox_calls names its client; one connector per product
     per client (`crm_connectors` keyed by client + kind) and a bank's event id applied once per client
     (`api_events_received` keyed by client + id). `checkApiKey` (by key id) and `webhookTokenOk` (by kind + token,
     unique) look across clients. `later()` runs after-response work inside the requesting client's scope.
   - Usage, billing and data protection (built Dec 1): `ai_usage` rows carry the client and the bill counts only its own;
     retention's hourly marker is per client (`retention_ran_at:<client>` in app_meta); erasure was scoped with
     conversations. All 31 client tables are now scoped; what still looks across clients is only what finds a request's
     client (sign-in, sessions, login attempts, first setup, API keys, widget key, email inbound secret, connector
     webhook token, email form link) and the schema upgrade (new rules reach every client).
4. **Per-client Bank Connector** (built Dec 1): `bank_connectors` (one row per client: base address, the key sealed with
   AES-256-GCM, last 4, who connected it, last check), set on the API page → Bank Connector (operations and IT admins:
   a public https address only, checked with one harmless read before it's stored; Check the connection; Disconnect).
   `bank(sql)` (lib/bank/clientBank.ts `lazyBank`) works out the current client's bank on each call: its own connector;
   for the demo client only, otherwise BANK_API_URL + BANK_API_KEY, otherwise the simulated bank; any other client
   without a connector is refused ("not connected"), never shown the simulated bank. Orchestra's own records no longer
   have database links to the simulated bank's tables (24 dropped). Still to come for real clients: names in Messages
   and the proof download read the customer from the simulated bank's tables (they come back empty for a real client).
5. **A second wall in the database** (built Dec 1): row-level security on the 32 client tables (policy `client_wall`
   for the role `orchestra_tenant`: rows whose tenant_id equals the transaction's `orchestra.tenant`; a row written
   without a client takes it). `db()` is `walled(postgres(...))` (lib/wall.ts): each top-level query runs in a short
   transaction that sets the request's client and switches to that role (nested fragments still work; `sql.begin` and
   `sql.unsafe` too). `acrossClients(fn)` (lib/tenant.ts) skips it, only for the lookups that find a request's client
   (sign-in, sessions, login attempts, first setup, the email-taken check, API keys, widget key, email inbound secret,
   connector webhook token, email form link) and for setup / Reset demo; a query must be awaited inside it. If the
   database won't let the app use the role (a restricted host), the wall stays off, says so once in the logs, and the
   app works as before. Tests: the whole suite runs behind the wall; a wall test; a code scan of every string and
   template literal that touches a client table without naming tenant_id (with a short list of the lookups above).
   Found on the way: `lib/tools/watching.ts` read a case's owner with plain SQL strings that named no client (fixed).
6. **The demo stays the demo** (built Dec 1): Reset demo resets the demo client only. With no other client on the
   platform it does what it always did (empty the tables, restart the numbering). With others, it deletes the demo
   client's rows from Orchestra's tables, empties the simulated bank's tables (the demo client's alone) and keeps every
   number counting. References of cases and actions (escalations, proofs, recalls, disputes, card replacements,
   reversals, waivers, deferral requests, claim drafts) are unique within a client (primary key client + reference).

Phase 1 is complete (Dec 1).

Then Phase 2 (the back office; previewed in `docs/BACK-OFFICE.md`, waiting for Tomi's agreement) and Phase 3 (dedicated
copies reporting to it).
