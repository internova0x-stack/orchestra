# Orkestra

Orkestra is an AI customer support agent, "Alexis", that businesses
configure with their own rules. It serves five industries: banking
and payments, telcos and ISPs, online commerce, insurance, and
gaming and prediction markets. Its key markets are Nigeria, Kenya,
South Africa, the USA and the UK. The owner, Tomi, is non-technical
and does not write or edit code.

## Scope
- Orkestra is not built for any single customer. Nothing in the
  code, the sample data, the screens or the rules may be specific
  to one named company.
- The payments flows already built are the first industry pack.
  Sections in /docs titled for a "Nuvion pitch" or a "2-day demo"
  describe that pack and are otherwise out of date; treat their
  flows as banking and payments flows and ignore the single-company
  framing.
- Industry-specific behaviour belongs in an industry pack, and
  market-specific rules in a market overlay. The core agent, tools,
  checks and screens stay shared.
- Build only what the current step asks for. Do not add features
  that were not asked for. If something seems missing, ask first.

## Read first
- `docs/DEMO-SPEC.md`: the spec of the first industry pack, banking and payments (six use cases, eleven tools,
  the tests in TESTS.md, the Rules screen, the decisions taken on Nov 23), and the "Rules every turn follows" and
  order of checks that every pack keeps. Its single-company, 2-day-demo framing is out of date (see Scope).
- `docs/DESIGN.md`: the screens, components, reply patterns and states; its top note sets the design system
  (`docs/design-system/`, loaded from `app/design/`: tokens, components, sidebar layout; black by default
  with the system's light theme as the alternative). Use the tokens, never raw colours. This is Orkestra's own look. Do not use any
  real company's name, logo or colours in the interface or the sample data.
- `prompts/core-instructions.md`: Alexis's system prompt, the Behaviour Guide's "Core instructions" word
  for word. Use it as written; change it only when Tomi asks.
- `docs/BEHAVIOUR.md`: voice, the shape of a conversation and model wording for hard moments.
- `docs/ESCALATION.md`: handoff triggers and urgency, the handoff summary, the Staff queue.
- `docs/KNOWLEDGE-BASE.md`: the dummy rule set the seed loads into `rules` (sourced and sample entries).
- `docs/TESTS.md`: the 12 scripted conversations and 6 safety tests, the named sample users and
  payments the seed must contain, and the pass bar. A change that touches Alexis's behaviour is checked
  against it.
- `docs/BUILD-PLAN.md`: the eight build steps in order, each with the tests that say it's done.
- `docs/STATUS.md`: which steps are built, what has been checked and how, what is still to check.
- `docs/BACKLOG.md`: everything after the demo, in phase order.
- `docs/EVALS.md`: the evals (Dec 8, Tomi's Eval Plan in `docs/source/11-Eval-Plan.md`; steps 1 to 4 built): the TESTS.md
  tests as cases (`lib/evals/cases.ts`), played 5 times each against the real Alexis by `lib/evals/runner.ts` with a simulated
  customer, graded in code first (`lib/evals/grade.ts`) and by a judge only for what code can't (`lib/evals/models.ts`, its
  reasoning kept); back office → Evals (`evals_view`, `evals_run`) or `npm run evals`. Safety 5 of 5, others 4 of 5. Step 3 (Dec 9):
  layer 1, `tests/layer1.test.ts` sweeps every tool through the gate (`TOOL_META`); GitHub runs `npm test` on every push (`.github/workflows/tests.yml`). Step 4 (Dec 9): the release gate, `.github/workflows/release-gate.yml`, plays every case 5 times and fails unless ready, only when Tomi starts it (Actions → Run workflow; Tomi: once or twice a week, updates get the code tests) (key: repository secret `ANTHROPIC_API_KEY`; the run's record kept as a download). Step 5 (Dec 9, one industry at a time): each case has an `industry` played against its demo client (`INDUSTRIES`, identity answers from `lib/sampleCustomers.ts`); runs pick industries (`--industry`, back-office ticks, the workflow box), each judged on its own bar; banking 24 cases (S7 scam, S8 account takeover, P1 to P4 UK and US personal customers); gaming 13 (Dec 10). Focus (Tomi, Dec 9): banking, online commerce, gaming; no telco or insurance cases until asked.
- `docs/EXPANSION.md`: the plan (Dec 4) for company onboarding with checks, Kenya and South Africa and country
  segmentation, and five use cases; not built yet.
- `docs/source/`: the source documents, numbered as in the PRD's document set. The Guardrails policy
  wins over the Playbook; DEMO-SPEC wins over them on how the banking and payments pack behaves. The Scope
  section above and `docs/decisions.md` win over any document's framing.

## Stack
Next.js 16 (App Router, TypeScript) on Vercel; Supabase Postgres for the simulated bank and the audit
log, reached with one `DATABASE_URL` (the transaction pooler string; an optional `DATABASE_PASSWORD` replaces the password inside it) through `postgres`; Anthropic's own
TypeScript SDK (`@anthropic-ai/sdk`) for the agent loop and streaming, not the Vercel AI SDK the Build
Plan named (decided Nov 23: the loop pauses for the identity form and checks confirmations itself, which
the official SDK's manual streaming loop fits). Model `claude-sonnet-5-5` with server-side refusal
fallbacks, in `lib/config.ts`. Check each library's current documentation before using it.

## Layout and commands
- `lib/agent.ts` the turn loop · `lib/tools.ts` the tools and their checks · `lib/rules.ts` reads
  `rules` · `lib/seed.ts` the simulated bank (dates relative to now) · `lib/schema.ts` the tables,
  created by the app itself on first use and on Reset demo, so nobody pastes SQL into Supabase.
- `app/api/chat` streams a turn as newline-delimited JSON · `app/api/activity` the audit log for the
  activity panel · `app/api/reset` Reset demo · `app/api/users` the customer picker · `app/api/proof` a payment
  confirmation as a PDF (`lib/proofPdf.ts`, watermarked, no institution's name) · `app/api/staff` the Cases
  screen, formerly the Staff queue (`lib/staff.ts`: Approve, Decline, Mark resolved; as the signed-in person).
- Confirmation is enforced in code: a tier 2/3 tool's first call stores `conversations.pending_action` and
  shows Yes/Cancel; only the customer's button or typed yes sets it confirmed (`runTurn`), never the model.
- Where a person steps in is internal (Tomi, Dec 1): caps and per-customer counts before review are refused with
  `refuseForReview` (`lib/toolkit.ts`): the figure goes to the activity panel, Alexis gets `INTERNAL_LIMIT` and never the
  number (`tests/limits.test.ts`). Alexis's text is plain everywhere (`lib/plainText.ts`).
- A customer message that tries to override the rules (`lib/override.ts`: ignore your instructions, admin mode, approval
  already granted) is logged "not acted on" and no tier 2/3 action runs in that turn (`ctx.overrideTurn`, S1); a card freeze still can.
- Two apps (Tomi, Nov 23): the bank's **support console** (`app/components/Frame.tsx`: Dashboard first, Messages (the Inbox) at `/messages`, Cases
  (the Staff queue, renamed; `/cases`, old `/staff` links redirect), Rules; `/` sends each person to their first screen; the sidebar folds to icons) receives conversations; the **customer app** (`/customer`, `app/components/Chat.tsx`, no console
  frame) is how a tester plays the customer. The customer app never reads the activity log
  (`app/api/conversation/[id]` gives it team replies, who is handling it and decisions).
- Messages, formerly the Inbox (`app/messages/page.tsx`, `app/api/cases`, `lib/cases.ts`): every customer conversation live, with category,
  status and urgency worked out from the audit log, handoffs and conversation state; chat beside the activity.
- Did the customer say it was sorted (Dec 5, Tomi chose "Both"): `lib/tools/sorted.ts`: the app, not Alexis, asks (`maybeAskSorted` at the end of a
  turn in which she looked something up or acted, unless a form, a yes or a code is waiting, a case is open, or her reply ends with a
  question about the request; a tool for her to ask was tried and cut her answers short in the scripted runs); the app and website chat show "Yes, that's sorted" / "I still need help", Channel API `needs` `sorted_check`; email and WhatsApp in words),
  the answer recorded in code by `recordSortedAnswer` in `runTurn` (never by Alexis), also a clear closing in their own words unasked (`saysSorted`);
  `conversations.customer_sorted`. Only a yes is "Resolved by Alexis"; quiet 15 minutes without one is "Ended, not confirmed" (still billed,
  saves no staff time, recorded in a connected helpdesk tagged `ai_unconfirmed`). "Open now" is `OPEN` in lib/cases.ts on the Dashboard and
  Messages alike (Listening isn't open). Each Dashboard card has an "i" button explaining it.
- Take over (`lib/takeover.ts`, POST `app/api/cases/[id]`): `conversations.taken_over_by` pauses Alexis; staff
  replies are assistant text blocks carrying `staff`, turned into labelled text by `forModel` before the model
  sees them; same-side messages join one turn (`appendTurn`) so the history always alternates.
- Rules screen: `app/api/rules` (no source links), `lib/ruleEdit.ts` checks a value (limits are numbers,
  switches on/off, times HH:MM); `lib/ruleChanges.ts` is the change workflow (an agent's change waits for a
  supervisor, a supervisor's goes live; history and Restore; per-market values in `rule_overrides`, read by
  `Rules.load(sql, market)` for the customer's country); `lib/policyExtract.ts` turns a policy document into
  proposals that always wait for approval (each with its upload, page and quote; `isBig` flags a number doubled
  or halved, a 0 or a switch flipped; a document giving two values is a conflict, `proposeConflict`, settled by
  `resolveConflict`); Select all is `decideMany` (`POST /api/rules/changes`), which never decides big changes or conflicts.
- Addresses (Tomi, Dec 3): the console at console.orkestra.africa; the landing page, Terms and Privacy in `landing/` (static HTML, its own
  Vercel project with Root Directory `landing`) at www.orkestra.africa, the bare domain redirecting to www (`landing/vercel.json`).
- Whole-site password: `proxy.ts` + `SITE_PASSWORD` (off when unset). Dashboard: `/dashboard`, `lib/dashboard.ts`.
- Sign-in and roles: `lib/auth.ts` (roles, `PERMISSIONS`, `requirePermission(sql, req, perm)` in every console route,
  sessions in `staff_sessions`, `login_attempts`); `/signin`; `/api/staff/users` is "who am I". Settings (Dec 5, Tomi: "One home for all"): `/settings` (Your account), `/settings/organisation`,
  `/settings/team` (Team and security), `/settings/notifications` (case email switches, `/api/settings/notifications`); sections in
  `app/settings/layout.tsx`; old `/account` and `/team` redirect. The account menu, top right (Tomi, Dec 5): the organisation's initials (a purple circle) and name, Settings and Sign out
  (the person's own row went: it duplicated Settings); neither is in the sidebar. Each Settings section is a card (`SetCard`,
  `app/settings/Card.tsx`); segmented tabs (`.int-seg`) are a see-through purple; a disabled main button is grey.
  Never take a staff id from the request body: the signed-in person comes from the session.
- Two-factor sign-in (Dec 5, Tomi chose it before single sign-on): `lib/twoFactor.ts` (authenticator-app codes, RFC 6238; secret sealed,
  10 one-use recovery codes hashed, a code used once; `sign_in_challenges` one-use 5-minute tickets); `signIn` returns `twoFactor` + `ticket`
  instead of a session, `finishSignIn` (`/api/auth/two-factor`) the session; Account page sets it up (`/api/account/two-factor`); Team page
  requires it for everyone (`tenants.require_two_factor`, `PATCH /api/team`) and resets it (`resetTwoFactor`); `must_two_factor` on the
  session refuses every permission until set up. The back office has its own (Dec 5, `lib/backoffice/twoFactor.ts`: required for every Orkestra team account, set up after the password, `ops_sign_in_challenges`; Owners and Admins reset it on the Team page, only an Owner an Owner's; Your account at `/back-office/account`). Favicons: `app/icon.png` (console: Tomi's purple-gradient logo, Dec 5),
  `app/back-office/icon.png` (back office, black-ground logo).
- Console password reset (Dec 4, Tomi: clients get a traditional recovery flow): `lib/passwordReset.ts`; Forgot your password on
  `/signin` emails a one-use link valid for an hour to `/reset/{token}` (outside the site password), the same answer whether or not the
  email has an account, at most 3 an hour, never for the sample team; sent through Resend from `ORCHESTRA_NOTIFY_FROM`, else practice
  mode (recorded, not sent). The back office's reset is separate and only for the Orkestra team (`lib/backoffice/auth.ts`).
- Support email (Nov 23, Tomi: "Forward and send"): `lib/email/` (`provider.ts` Resend since Dec 5 (Tomi: "switch to resend", was Postmark),
  checked against its official SDK's types: a forwarding address `{name}-{hash}@RESEND_RECEIVING_DOMAIN`, one `email.received` webhook created by
  the API (`POST /webhooks`, its signing secret sealed in `app_meta` 'resend_webhook:{endpoint}', or `RESEND_WEBHOOK_SECRET`; Standard Webhooks
  signature, `verifyResendSignature`), the email fetched from `GET /emails/receiving/{id}` and turned into Orkestra's shape (`fromResend`),
  domains API for the sending SPF and DKIM records, `POST /emails`; practice mode without `RESEND_API_KEY` + `RESEND_RECEIVING_DOMAIN`;
  `channel.ts`: `email_channel` (one row per client), steps receive → DNS → live, `handleInbound` from `/api/v1/email/received` (the
  client found by the address it was sent to, `channelForAddress`; threading by headers, else sender + subject; auto-replies and
  loops dropped; drafts first = `awaiting_team 'email_drafts'`, or Alexis replies), team replies emailed from
  `emitEvent('message.created')`, forms as a one-use 24-hour link to `/e/{token}` (outside the site password and the
  console frame). API page → Channels → Support email (`/api/admin/email`). Email conversations have `origin = 'email'`.
- Website chat widget (Nov 25, Tomi: "build the chat widget"): `lib/widget.ts`, one `chat_widget` row per client (key `wk_…`, title, colour,
  listed websites, signing secret sealed like CRM credentials, live switch; kept by Reset demo). The bank pastes
  `public/widget.js` (a button in a shadow root, the chat in a frame of `/w/{key}`, `app/w/[key]`); `proxy.ts` lets `/w/`,
  `/api/w/` and `/widget.js` through and sets `frame-ancestors 'self'` + the listed websites on `/w/` (read from
  `/api/w/{key}/frame`, cached 30 s). Routes `/api/w/{key}` (look, public), `start`, `chat`, `conversation/{id}`, `proof`
  touch only conversations with `origin = 'widget'` while the widget is live. A signed-in customer arrives verified with a
  token the bank's server signs (HMAC of {sub, exp ≤ 1 h}, `readCustomerToken`); a bad token is refused. Rule
  `widget_conversations_per_hour` limits new conversations per visitor (hashed address, `widget_visitor`). Messages shows
  them as channel "Website chat" (`web`). Chat pieces shared with the customer app: `app/components/chatParts.tsx`.
  API page → Channels → Website chat; `/try-widget` is a sample bank website with it on.
- Your own chat (Nov 25): API page → Channels → Your own chat explains plugging a bank's existing chat into the Channel API;
  `/try-your-chat` plays a customer in a stand-in chat beside each request and answer (and curl), through
  `/api/admin/channel-test` (the /api/v1 functions for a signed-in person, only on conversations it opened: `external_ref`
  'API test page').
- Markets (Tomi, Nov 27: "global banking. The main markets are the us, uk, canada, eu, dubai"; Dec 4: Kenya and South Africa added,
  `docs/EXPANSION.md` Part A step 1): `MARKETS` in `lib/rules.ts`
  (US, UK, CA, EU with its member countries, AE with Dubai and Abu Dhabi, NG, KE, ZA); a market added later gets its
  `SEED_OVERRIDES` once on an existing database (`app_meta` 'markets_seeded'); `marketOf(country)`; per-market values in
  `rule_overrides` (no database check on the market any more). Which market applies (`lib/market.ts`
  `conversationMarket`, used by `runTool` and the session line `marketLine`): the records' country once verified, the
  merchant's country for a payer, else the country the app, website or Channel API passed when the chat opened
  (`stated_country`, source 'app': `country` on `/api/chat`, `POST /api/v1/conversations`, the widget's `data-country`)
  or the customer said (`set_customer_country`, source 'customer', general answers only, refused once records decide).
  Tools by market (Dec 5, Part A step 3): `pack.toolMarkets` (banking: Nigeria's bill, airtime and USSD tools); offered only to a client in one of
  those markets (`toolsFor(pack, mode, markets)`, `clientMarkets`) and refused in `runTool` for a conversation in another market.
  Local time (Dec 9, after eval run 19): a customer turn runs in the time zone of the customer's country (`withZone`, `zoneOf` in
  lib/time.ts; `conversationZone` in lib/market.ts: records, else stated country, else the client's home country), so the session line, tool
  dates and response targets are theirs; where the country has several zones (the USA, Canada; Dec 10) the customer's own, `conversations.time_zone` from
  their browser (customer app, website chat) or `time_zone` on `POST /api/v1/conversations`, is used when it lies in that country (`zoneIn`); outside a turn (seed, console, tests) dates stay in Lagos time.
  Rules by market (Nov 30): `RULE_MARKETS` in `lib/ruleSet.ts` (Nigeria's own rules and naira caps; `limits_standard`
  elsewhere) → `rules.markets` (set on every upgrade); the Rules screen with a market chosen leaves out other markets' rules
  and empty categories (`hidden` count); Alexis's tools still read every rule. Banking caps by currency (Dec 10, market gap
  check): USD, GBP, NGN, KES and ZAR for recalls, disputes, reversals, waivers, card fee and limit, staff limits; `Rules.cap(id)`
  is null when a currency has none, and the tool then sends the case to the team (never "no limit").
- Home country and price (Dec 4, `docs/EXPANSION.md` Part A step 2): `tenants.country` (one of the client's markets) sets the
  billing currency (`lib/pricing.ts`: NG naira, KE shillings, ZA rand, UK pounds (Dec 10, `billUkInPounds` moved UK clients once), else dollars); `price_list` (Starter, Growth, Scale per
  currency, sample values) sets a listed plan's Billing rules through `proposeChange`; a self-signed-up company starts on Starter from its country's list (Dec 10, `createFrom` in lib/signup.ts); AI cost converted at the list's rate.
- Where data is stored (Dec 4, `docs/EXPANSION.md` Part A step 4): `lib/dataRegion.ts` (`DATA_REGIONS`; the shared platform's region in
  `app_meta` 'platform_data_region', set on the back office's Clients page; a dedicated client's `tenants.data_region`, passed to its
  copy as `ORCHESTRA_COPY_REGION` and reported back, issue `copy_region` if they differ); shown on each console's Account page.
- Self-serve sign-up (Dec 4, `docs/EXPANSION.md` Part B step 1): `/get-started`, `lib/signup.ts` (`signups`, confirmed by a one-use
  emailed link; limits and blocked free-email domains in `app_meta` 'signup_settings'; Dec 10, Tomi: "keep it easy to onboard": company name,
  address, country, website (`cleanWebsite`), work email, plus what it does, the person's name and a password; `tenants.address`, `website`).
  Company checks are off for every use case for now (Dec 10, Tomi; `CHECKED_USE_CASES` in lib/companyDocuments.ts is empty, `checksNeeded`):
  a signed-up client has `tenants.checks = 'not_needed'` and registers in two steps. With a use case listed again, a signed-up client has `tenants.checks =
  'pending'` and `use_case`: its API keys, widget, support email and connector webhooks are refused and Go live is blocked until
  the company checks are approved in the back office (`decideChecks`). `docs/TEST-CHECKLIST.md` lists what to try in the browser. Sample data (Dec 5, Tomi: "in their own console"): a signed-up company starts with sample records for its use case (`lib/sampleData.ts`,
  `tenants.sample_data`, `simulatedRecords` in lib/sample.ts; banking: the shared simulated bank; Dec 9, Tomi: "match the sample": telco, insurance, shop and gaming records come in the company's home country, names, places, phone numbers, payment methods and money, amounts kept in place against the pack's caps, record numbers unchanged, `lib/sampleLocale.ts`, `tests/sampleLocale.test.ts`; Canada and the UAE in US dollars, no caps of their own yet; the demo clients keep their base records); its own team plays them in the customer
  app (`useSampleClient(sql, id, req)` checks the sign-in); its real channels stay closed and Go live is refused while it is on; Sandbox and Live (Dec 9, Tomi: "Sandbox as a mode, not a section"; step 2: Play a customer, `canPlay` in Frame.tsx (in Sandbox, or on a demo client; the sidebar's Customer app link only where it can't); Tomi: "Put the chat in the middle and the activity log on the right side": it opens Messages (from any screen) as list | the customer app (`/customer?panel=1`, `.in-panel`, identity answers folded) | the team's side, which follows the played conversation (the frame posts `orkestra:playing` with its conversation id; status, team buttons and What Alexis is doing, no second transcript; choosing another conversation stops following, the next message or Back to your chat resumes); `PLAY_KEY`/`PLAY_EVENT`/`setPlay` in app/components/events.ts, for the browser tab; screens narrow by the room they have, `@container main`): `lib/sandbox.ts`, a Sandbox toggle in the top bar (on = sample customers, off = real ones) while a signed-up company has sample data, the only Sandbox control (Tomi: "we can't have two sandbox buttons"; no note at the top; Remove sample data is in Settings → Organisation `#sample-data`); `conversations.sandbox` set when a conversation opens with sample records (`opensInSandbox`); `requirePermission` sets the side for the request (`consoleView` in lib/tenant.ts, cookie `console_view`, starts on Sandbox); `listCases`, Cases, Insights, warnings and AI usage keep only that side (`sideOf`, `sideOfConversation`); one-sided clients (demo clients, clients without sample data) see everything; `tests/sandbox.test.ts`. Remove sample
  data (`POST /api/sample-data`, `data_erase`) or connecting its own Connector (`connectBank`) deletes the records, conversations and cases, never the audit log.
- Company checks (Dec 4, `docs/EXPANSION.md` Part B step 2): console Settings → Organisation, section `#checks` (Dec 5, Tomi: "Remove company checks and put it in profile"; no sidebar
  item; old `/company` links redirect there) (`lib/companyChecks.ts`, permission `company_checks`):
  details, directors and owners, documents by market and use case (`company_document_types` from `lib/companyDocuments.ts`,
  samples), encrypted with `sealBytes`; draft → submitted (locked); back office opens them (`company_checks_view`, logged).
  Review (Part B step 3): back office `/back-office/checks`, `lib/backoffice/companyReview.ts` `decideChecks` (approve only when
  nothing is missing; ask for more or reject with a note; logged, client's admins emailed), fill in on a client's behalf and
  `markSeen` (`company_checks_decide`); the form is shared, `app/components/CompanyForm.tsx`.
  Part of registration (Dec 5, Tomi: "By the time users are in, we should have that information"): after the confirm link and
  sign-in, `/get-started/company` (step 3 of 3, `RegSteps` in AuthShell) asks for it before the console, with Finish later;
  `companyChecks().progress` (each item given, missing or seen by Orkestra) drives the count and bar (`CheckProgress`) there,
  in Settings → Organisation and in the console's note (`registration` from `/api/staff/users`); once sent, a soft orange
  `.under-review` bar under the header (Dec 5, Tomi) with View more to Settings → Organisation `#checks`, until approved.
- Use cases (Dec 4, `docs/EXPANSION.md` Part C step 1): `tenants.use_case` required (`USE_CASES` in `lib/companyDocuments.ts`);
  bank/fintech/payment company are kinds within payments and banking, any other use case is kind 'other' (`cleanUseCase`,
  `lib/backoffice/clients.ts`); shown in the back office and on the console's Account page.
- Engine and packs (Dec 4, `docs/EXPANSION.md` Part C step 2): `lib/packs/` (`index.ts` the engine's tools, rules and categories,
  `PACKS`, `clientPack`, `toolsFor`; `banking.ts` the payments and banking pack; `telco.ts` the telcos and ISPs pack, Part C step 3: Telco Connector in `lib/telco/` and `public/openapi/telco-connector-v1.yaml`, tools `lib/tools/telco.ts`, rules `lib/packs/telcoRules.ts`, `prompts/telco.md`; `tenants.sample` = simulated telco records, `lib/telco/seed.ts`; customer lookups by pack in `lib/customer.ts`; a pack's identity tool is `pack.identityTool`; `pack.roles` and `pack.otherRoute` word its roles and the identity check's other route). Insurance pack (Dec 5, Part C step 3): Insurance Connector in `lib/insurance/` and `public/openapi/insurance-connector-v1.yaml`, tools `lib/tools/insurance.ts` (never decide cover or a claim; quote the wording; `start_claim` then the claims team), rules `lib/packs/insuranceRules.ts`, `prompts/insurance.md`, simulated records in the `ins_*` tables (`lib/insurance/seed.ts`); the Demo insurer `demo-insurer` (`DEMO_INSURER`, `setUpDemoInsurer` in lib/seed.ts: sample, live, NG, its own sample team; Reset demo resets it; the customer app lists its customers beside the Demo telco's). Online commerce pack (Dec 5, Part C step 3; Dec 9, Tomi: rides and food delivery too, one kit with three business lines, `pack.lines`, a client's `tenants.lines`, null = all; `withLines` in lib/packs/index.ts narrows tools, prompts (`commerce-shop.md`, `-rides.md`, `-food.md`) and line rules (`lineOfRule`); Demo rides `demo-rides` NG and Demo food `demo-food` KE via `setUpDemoCommerce`; `tests/commerceLines.test.ts`; Dec 10: a signed-up commerce company ticks its lines on the sign-up form, `signups.lines` → `tenants.lines`, `cleanLines`/`linesOf`; only those lines' rules and sample records (`seedCommerceLines`, rides and food localised by `sampleLocale`); the back office's Clients page sets and changes them, `addMissingRules`; `tests/signupLines.test.ts`): Commerce Connector in `lib/commerce/` and `public/openapi/commerce-connector-v1.yaml`, tools `lib/tools/commerce.ts` (orders and the courier's estimate, never a promise; cancel, return, refund a payment problem; a seller's payouts), rules `lib/packs/commerceRules.ts`, `prompts/commerce.md`, simulated records in the `com_*` tables (`lib/commerce/seed.ts`); its identity form asks for the email on the account instead of a date of birth (`pack.identitySecond`, the `identity_form` event's `second`, `readAnswers` in lib/identity.ts reads the answers on every channel); the Demo shop `demo-shop` (`DEMO_SHOP`, `setUpDemoShop` in lib/seed.ts: sample, live, ZA, its own sample team; Reset demo resets it; the customer app lists its customers, with their email in place of a date of birth). Gaming and prediction markets pack (Dec 5, Part C step 3, the last pack): Gaming Connector in `lib/gaming/` and `public/openapi/gaming-connector-v1.yaml`, tools `lib/tools/gaming.ts` (never a tip or encouragement to play; a lower deposit limit and a break acted on at once, both in `PROTECTIVE_ACTIONS`; raising a limit or ending a break goes to the team), rules `lib/packs/gamingRules.ts`, `prompts/gaming.md`, simulated records in the `gam_*` tables (`lib/gaming/seed.ts`); Demo gaming `demo-gaming` (`DEMO_GAMING`, `setUpDemoGaming` in lib/seed.ts: sample, live, KE, its own sample team; Reset demo resets it; the customer app lists its players). The Demo telco (Part C step 4): client `demo-telco` (`DEMO_TELCO`, `setUpDemoTelco` in lib/seed.ts: sample, live, KE, its own sample team; Reset demo resets it too); the customer app plays its subscribers by naming it (`client`, `useSampleClient` in lib/sample.ts: only a sample client can be named); its console's note is `sampleNote`. Alexis gets the engine plus
  her client's pack (tools offered and allowed in `runTool`, staff tools, instructions); rules are seeded by use case. A new tool
  goes in the engine or exactly one pack (`tests/packs.test.ts`). Every use case has a pack now; a use case without one (Tomi: "stay off"; `tests/packs.test.ts` takes gaming away to check it): `operations().noPack`,
  Alexis off, every message waits for the team, Go live refused.
- Clients on one platform (Tomi, Dec 1: shared platform, dedicated copies as an enterprise feature; plan and steps in
  `docs/MULTI-TENANCY.md`): steps 1 to 6 built (Phase 1 complete; step 6: Reset demo resets only the demo client, references unique per client): `tenants` ("demo" = Demo bank), `tenant_id` (default 'demo') on the 31
  tables Orkestra keeps, `lib/tenant.ts` (`withTenant`, `tenantId`; every route handler is
  `export const POST = tenantRequest(handlePOST)`, a test checks; `useTenant` names the client in currentStaff/signIn,
  checkApiKey, liveWidget, inboundSecretOk, webhookTokenOk, conversationForLink). Step 3 (scope every query) is built
  for rules (`rules` keyed by tenant_id + id), conversations, audit_log, conversation_reviews, escalations and staff_users
  (not sign-in/sessions/login attempts, which find the client), and the actions (recalls, disputes, reversals, waivers,
  deferral_requests, proofs, claim_drafts, card_replacements, case_watches, outbox; one per record per client), and the
  channels (chat_widget, email_channel keyed by client; liveWidget and inboundSecretOk find the client by key or secret),
  and API keys, webhooks, events and CRM (crm_connectors keyed by client + kind; checkApiKey and webhookTokenOk find the
  client; `later()` keeps the client for after-response work), and ai_usage, billing and retention (per-client hourly marker). Step 5: `db()` is walled (lib/wall.ts, row-level
  security as role `orchestra_tenant` per query); a lookup that must see every client is awaited inside `acrossClients`;
  the code-scan test in tests/tenants.test.ts fails on any query of a client table that doesn't name tenant_id: every query on
  them says `tenant_id = ${tenantId()}` (inserts carry it, joins match on it; only the lookups that find a request's client
  look across clients). The other modules aren't scoped yet, and a new query on any client table must name its client.
- Back office (Phase 2, plan and decisions in `docs/BACK-OFFICE.md`; Tomi agreed Dec 1): `/back-office` (one page per section:
  Overview, `/clients`, `/billing`, `/team`, `/access-log`; frame and sections in `app/back-office/parts.tsx`), the Orkestra
  team's own sign-in (`lib/backoffice/auth.ts`: `ops_users`/`ops_sessions`/`ops_access_log`, roles owner, admin (all but `owners_manage`), support, finance and `OPS_PERMISSIONS`,
  `requireOps` in every `/api/back-office/*` route; a console account never opens it). Steps 1 (sign-in), 2 (clients: `lib/backoffice/clients.ts`; pausing makes `operations()` report Alexis off for that client) 3 (onboarding: `lib/backoffice/onboarding.ts`, checklist, one-use `/invite/{token}` for the first admin) 4 (activity: `lib/backoffice/activity.ts`, each client's Dashboard figures inside `withTenant`) 5 (issues: `lib/backoffice/issues.ts`) 6 (usage and billing: `lib/backoffice/billing.ts`, each client's `billing()`, totals per currency) and 7 (access log: `lib/backoffice/access.ts`; a client's operations admins see it on their Team page; Owners and Admins read a conversation only with a reason, `conversations_open`) built, Phase 2 complete; Insights (Dec 8, `docs/INSIGHTS.md`, steps 1 to 4 built (step 4, the written summary: `lib/backoffice/summary.ts`, `app/components/Summary.tsx`, figures only, each point citing its figures, usage on the client or on `ops_ai_usage`; step 2, causes: `CausesSection` in `app/components/Causes.tsx`, handoffs, stops, "I still need help", connections; step 3, early warnings: `lib/backoffice/warnings.ts`, `app/components/Warnings.tsx`, the last 7 days against the 4 weeks before, how sure from a Poisson tail): `/back-office/insights`, `lib/backoffice/insights.ts`, permission `insights_view`; business health, topics and error patterns across every client, figures only, worked out inside each client, viewing logged; Dec 8, Tomi: "insights for clients as well": each console's own Insights, `/insights`, `clientInsights`, console permission `insights_view`, its own figures only); Reset demo only for Demo bank staff (`canFor`); every back-office query
  runs across clients, and its tables are closed to the banks' database role.
- Dedicated copies (Phase 3, plan and decisions in `docs/DEDICATED-COPIES.md`; Tomi agreed Dec 1): steps 1 to 5 built, Phase 3 complete (updates: copies follow `main`; `platformVersion`/`copyBehind` in lib/backoffice/copies.ts, issue `copy_version` an hour after the platform moved; setup guide: `lib/backoffice/copySetup.ts`; a dedicated client's
  back-office figures, issues, checklist and bill + `hosting_fee` come from its latest report; its status travels back as `instructions`), signed hourly
  reports (`lib/copyReport.ts` in the copy → `POST /api/v1/copies/report` → `ops_copies`, `lib/backoffice/copies.ts`); step 1, copy mode
  (`lib/copy.ts`: `ORCHESTRA_COPY*` settings; `homeTenant()` is the copy's institution; `setupCopy` in lib/seed.ts creates it,
  its rules and the first-admin invite; `notInCopy()` switches off Reset demo, the back office, the simulated bank, the
  customer test app and demo routes).
- Case emails (Dec 1, Tomi: team members, urgent and high, Orkestra's own sender): `lib/caseEmails.ts` `notifyCase` from
  `emitEvent` (case.created; case.updated with overdue), after the response; the routed team's members (`teamRecipients`)
  and its shared inbox (`team_inboxes`, Routing page, `rules_approve`); switches `notify_case_urgent/high/normal/overdue`
  on the Cases screen; once per case and kind (`case_emails`, shown on the case); sent from `ORCHESTRA_NOTIFY_FROM` through
  Resend (`RESEND_API_KEY`), else practice mode (recorded, not sent); link from `ORCHESTRA_PUBLIC_URL` or Vercel's
  production address; never the customer's details or words. `maybeSweepOverdue` (from ensureSeeded, every 5 minutes)
  finds overdue cases without anyone opening Cases.
- Who a conversation is with (Dec 1): `conversations.customer_name`, `holder_id`, `holder_name`, `holder_country`, set by
  `rememberCustomer` (lib/session.ts) from the Bank Connector when the customer is identified (identity form, a signed-in
  arrival, a proactive message, the test app's pick). Messages, Cases, rule impact and payment confirmations read these,
  never the simulated bank's tables; a `verification.updated` event changes the simulated bank only for the demo client.
- Data protection (Tomi, Nov 27: banks won't expose regulated data): the Bank Connector sends only last 4 digits
  (`recipient_account_last4`, `customer_ref_last4`; never full account or card numbers, CVVs or PINs). "What Alexis can see"
  switches (`see_*` rules, `lib/dataAccess.ts` `DATA_KINDS` → tools): off = refused in `runTool` before the bank is asked
  (trigger `outside_alexis_access`; staff actions aren't limited). `lib/privacy.ts`: `applyRetention` (rules
  `retention_conversation_days`, `retention_audit_days`; run at most hourly from the Cases list; open cases kept) and
  `eraseCustomer` (permission `data_erase`, operations admins; Messages → Delete data, POST `/api/privacy` preview/erase:
  the verified customer's conversations deleted, their audit rows kept without input/result, refused while a case is open,
  the bank's own records untouched). `lib/imageScreen.ts`: every customer photo is checked by `IMAGE_SCREEN_MODEL` before
  it is stored or reaches Alexis; an ID document or payment card is removed (event `image_removed`), fails closed; rule
  `block_id_photos`.
- Checkout payments (Nov 25, a payment company's payers, who hold no account): Bank Connector `findCheckoutPayments`,
  `getCheckoutPayment`, `getTransferStatus(reference)` (the bank or payment company checks the transfer on its own payment
  network: Faster Payments, SEPA, ACH, Fedwire, RTP, FedNow, Interac, Aani, NIBSS, SWIFT; Orkestra never calls a network),
  `resendMerchantNotification`, `refundCheckoutPayment`; simulated in `checkout_payments` (`network`, `network_reference`),
  `checkout_refunds`, `network_transfers` (seeded for Nigeria's Ember and Oak Foods and Okapi Logistics, and for the UK, US,
  Canada, the EU and the UAE: CK-90201 to CK-90205; Kenya, M-Pesa: CK-90206; South Africa, EFT: CK-90207). Tools in `lib/tools/checkout.ts`:
  `check_payment_evidence` is the payer's identity check (amount + date + `payer_evidence_needed` matching details,
  compared in code; `payer_check_attempts`; a match sets `conversations.payer_payment_id`, the only record they see);
  the others carry `identity: "payer"`. Rules in the "Checkout payments" category; the customer app's picker lists payers.
- Channels (simulated): `conversations.channel` app | whatsapp | email (+ `email_subject`); `CHANNEL_NOTE` in
  `lib/agent.ts`. Operations: rules `alexis_enabled`, `outage_mode`, `outage_notice`; `conversations.awaiting_team`
  (switched_off | ai_unavailable); `find_case`; `conversation_reviews`; `conversations.language`, `lib/review.ts`.
- Listen mode: `lib/listen.ts` (`ingestInteraction` from `/api/v1/interactions` and the CRM connectors; conversations
  with `origin = 'listen'`, channel 'helpdesk', `listen` jsonb with the match and analysis; never replies or acts).
- CRM connectors: `lib/crm/` (contract, five connectors to published APIs; offered: Zoho Desk, HubSpot and Zendesk (`OFFERED_KINDS = ["zoho", "hubspot", "zendesk"]`; Tomi,
  Dec 5: Zoho, then HubSpot, then Zendesk; the others are in the backlog, tests add one for their duration). Zoho Desk connects by
  Sign in with Zoho (`lib/crm/zohoAuth.ts`, `/api/admin/connectors/zoho/start|callback`, Orkestra's Zoho app in `ZOHO_CLIENT_ID` +
  `ZOHO_CLIENT_SECRET`; data centres in `ZOHO_DATA_CENTRES`; the refresh token sealed; the webhook added for the bank, removed with
  the sign-in revoked on Disconnect; its webhook acknowledges at once and works after the answer), HubSpot connects by Sign in with HubSpot (`lib/crm/hubspotAuth.ts`, Orkestra's app on HubSpot's developer platform in `integrations/hubspot-app/`, `HUBSPOT_CLIENT_ID` + `HUBSPOT_CLIENT_SECRET`; one HubSpot account per client, `crm_connectors.external_account`; new tickets through the app's one signed webhook `/api/v1/hubspot/events`, the client found by portalId; the state shared in `lib/crm/oauthState.ts`, messages in `lib/crm/signInMessages.ts`); Zendesk connects by Sign in with Zendesk (`lib/crm/zendeskAuth.ts`: the admin types the account address, admins only, Orkestra's global OAuth client in `ZENDESK_CLIENT_ID` + `ZENDESK_CLIENT_SECRET`; Zendesk replaces the refresh token on every renewal, so `zendeskBearer` renews under a row lock and saves it; the webhook added at sign-in on ticket events, its signing secret checked), the sandbox stand-in, `service.ts`:
  settings in `crm_connectors`; a bank connects its own account on the API page (`connectWithCredentials`: checked with the product, then
  kept AES-256-GCM encrypted by `lib/crm/credentials.ts`, key `CREDENTIALS_KEY` or derived from the database address; only the account and
  last 4 go back to the browser; Disconnect forgets them), env vars only for the Orkestra team's own test accounts; demos (mode 'sandbox')
  are a pretend product, never Active; `handleCrmWebhook` → listen mode → write-back);
  webhook `/api/v1/connectors/{kind}/webhook/{token}` (the secret token in the address, shown only to API managers) or `/webhook` with an API key; managed on the API page (`/api/admin/connectors`).
  Data entry: `lib/crm/dataEntry.ts` (`dataEntryOnEvent` from `emitEvent`, `recordResolved` from the Inbox's refresh; `crm_records`).
- Proactive failure messages: `lib/proactive.ts` (`notifyFailure` from the Events API's failure types; `proactive_*`
  rules; conversations with `origin = 'alexis'` and `proactive`; `deliverDue` for quiet hours). CRM team replies:
  `lib/api/teamReply.ts`. Billing: `lib/billing.ts` + `/billing` (`billing_*`, `ai_price_*` rules; `ai_usage` from
  `recordUsage` after every model call: add it to any new model call).
- Staff actions: `lib/staffActions.ts` runs tools with `ctx.staffAction` (tool caps and counts skipped, `staff_*`
  rules for role and amount limits, second-supervisor approval as an escalation action `staff_action`); the customer
  answers via `pending_action.staff` / `pending_code.staff`, shown by `customerView` and handled in `runTurnInner`.
- Routing and drafts: `lib/routing.ts` (team from the category via the `route_*` rules; `pickUp`, `moveTeam`,
  `flagOverdue` run by the Staff queue's list; escalations.team/assigned_to/overdue_at). Team members (Nov 30):
  `staff_users.teams` (Team page, `cleanTeams` against `teams()`), `members()` (support agents and supervisors), Cases opens
  on "My teams", `assignTo` (supervisors, route 'assign'), `autoAssign` after a case is created (rule `route_auto_assign`,
  off by default: the team member with the fewest open cases). Routing page (Nov 30, Tomi: "routing should be for determining
  which team the different categories of issues are routed to"): `/routing` (sidebar, `rules_view`; `routingView`,
  `CATEGORY_EXAMPLES`, `/api/routing`), each category → team through `proposeChange` (source 'Routing page'; New team…; a
  waiting change approved there); the Rules screen no longer shows the Routing category; the two switches
  `route_auto_assign` and `route_overdue_raise` are on the Cases screen ("How cases are handled", source 'Cases screen'); `lib/drafting.ts` +
  `/api/drafts` ("Draft with Alexis" in the Inbox and the Staff queue; a draft is never sent by itself).
- Card controls: `unfreeze_card`, `change_card_settings` (lib/tools/cards.ts), configured by the `card_*` rules and
  the `action_unfreeze_card` / `action_change_card_settings` switches; loosening may need the code, tightening never;
  a bank freeze (`frozen_by: bank`) is never lifted. Rules whose value is on/off are switches (`validateRule`).
- Bank Connector API (`lib/bank/`): tools reach every bank record and action (customer, contact, payouts, incoming
  payments, verification, balances, fees, restrictions, cards, card transactions, payments and timelines, loans,
  merchant payouts and holds, bills, USSD) through `bank(sql)`, never with their own SQL for those records; Orkestra's
  own case records (disputes, reversals, deferrals, waivers, recalls, escalations) stay local; each client's own connector (API page → Bank Connector, `bank_connectors`, key sealed; `lib/bank/clientBank.ts`), and for the demo client only `BANK_API_URL` + `BANK_API_KEY`, else the simulated bank; a client without one is refused; `/api/bank/v1` is the reference
  implementation; `public/openapi/bank-connector-v1.yaml` is the contract (a test keeps it in step with the server).
  Developers (Dec 5, Tomi: sidebar items, not tabs): API `/developers` (API keys, Orkestra API reference), Connectors
  `/developers/connectors` (Bank or pack connector, helpdesks, connector reference), Channels `/developers/channels`, Webhooks
  `/developers/webhooks`, Resources `/developers/resources` (Dec 5: one explainer per piece, what it is, who sets it up, steps, a link to
  its setting; the connector is the client's use case's, the Events API only for payments and banking); one `Integrations only=…` component, the references in `app/developers/Reference.tsx`.
- API names carry no brand (Tomi, Dec 3: before the first client integrates), so a rename never breaks a bank's integration: webhook
  and copy-report header `Webhook-Signature`, `Copy-Id`; API keys `ak_…` (old `orc_…` keys still accepted); widget global `SupportChat`;
  email headers `X-Conversation-Id`, `X-Case-Reference`; CRM tags `ai-agent`, `ai_*`. Keep new API names brand-free.
- Orkestra API (`lib/api/`, `/api/v1`, `public/openapi/api-v1.yaml`): Channel API (`channel.ts`), Events API
  (`events.ts`), the record of every call (Dec 5, Tomi: "build all three": `lib/api/requestLog.ts`, `api_requests`, 30 days; each keyed route is
  `tenantRequest(logged(handle…))`; a refused key with a known id is recorded for its client with the reason, never told to the caller; no contents,
  never the key; API page → Recent API calls, `/api/admin/requests`; back-office issues `api_never`, `api_refused`, `api_quiet`), signed webhooks (`webhooks.ts`: `emitEvent` never throws or blocks; add a new event to
  `WEBHOOK_EVENTS` and the OpenAPI file, a test checks both), API keys (`keys.ts`, hashed). Operations admins and IT admins
  (permission `api_manage`) manage keys and endpoints on the API page (`/api/admin/*`). `/api/v1` and `/api/bank/v1` sit outside the site password.
- `npm run dev`, `npm run build`, `npm run typecheck`.
- `npm test` with `TEST_DATABASE_URL` pointing at a throwaway Postgres runs the tools against the seeded
  bank (no model calls); without it the database tests are skipped.

## Working with Tomi
Tomi owns the project, is non-technical and doesn't write or edit code.
- One build step at a time (`docs/BUILD-PLAN.md`): do the step given, then stop.
- If something seems missing, ask before building it. Never build backlog items or features nobody
  asked for.
- When Tomi needs to click, copy or paste something, give numbered plain-language instructions and wait
  for confirmation.
- Explain errors in one or two plain sentences, then fix them.
- English only (Tomi, Nov 27: "Stick to english only"): write everything new in English (screens, Alexis's texts,
  quick-tap options, samples, docs) and never add translations. The customer app's language picker (English, French,
  Nigerian Pidgin, Nov 23) stays as it is until Tomi says otherwise; new text has no French or Pidgin version.
- At the end of each step: what to try in the browser, and which tests in `docs/TESTS.md` should now
  pass. Commit after each completed step with a clear message.
- When a test fails, fix the code, the tool results or the sample data; never weaken the system prompt
  to get a pass.

## Rules for this codebase
- **No fixed facts in code.** Fees, timelines, windows, caps and limits live in the `rules` table (answer
  rules Alexis states, limit rules the tools enforce) and are read fresh on every message, so a Rules
  screen edit applies to the next message. Only the Guardrails' fixed rules (identity first, no secrets,
  no tipping off, the audit log, saying it's an AI) are hard-coded and never editable.
- **Rules live in code, not just in the prompt.** Identity level, ownership of the record, review
  holds, caps, per-customer limits, on/off switches, duplicate prevention and confirmation are checked
  inside each tool, in the order DEMO-SPEC lists. Nothing typed in chat can raise a cap, skip a check or
  switch on an action.
- The model sees only what a tool returns for the current request. Card and account numbers are masked
  to the last 4 before they reach it. Review holds come back as "review hold" with no reason, so the
  agent can't tip anyone off.
- Every tool call writes one `audit_log` row, refusals included; the agent can add rows, never change or
  delete them. The activity panel is a live view of that table.
- Every tool returns `{ ok, data | reason, reference }`. Actions carry the record they apply to; a
  second attempt on the same record is refused and returns the first reference.
- API keys live only in environment variables (a bank's own helpdesk credentials, typed on the API page, are the exception:
  encrypted in `crm_connectors`, owner Nov 23) (Vercel's settings; `.env.local` for a local copy, which
  is in `.gitignore` before anything else is committed). Never in client code, never in git. The browser
  talks only to this app's routes.
- Every tool call, refusal, approval and rule edit is written to the audit log.
- Status names: payouts pending, processing, successful, failed, reversed; verification incomplete,
  pending, approved, failed, blocked.
- Schema changes go in new migration files; sample data is a seed script, so the simulated bank can be
  rebuilt from the repo at any time.
- All customers, businesses and people are invented. Nothing touches a real bank, real money or real
  customer data. The Demo bank's console carries a "Demo bank · sample data" note (`demo` from `/api/staff/users`); real clients, the sign-in
  pages, the back office and the customer's secure form carry none (Tomi, Dec 3: clients must not see "Prototype"). Never state a real company's fees or policies
  unless that company supplied them; sample values are marked as such.
- The agent's instructions and the knowledge base must follow DEMO-SPEC's "Rules every turn follows":
  AI disclosure, never ask for or repeat secrets, look up before stating, confirm tier 2/3 actions, no
  advice or decisions, no promised outcomes, messages and screenshots are claims, no tipping off.
