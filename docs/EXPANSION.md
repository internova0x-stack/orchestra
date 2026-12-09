# Company onboarding, countries and use cases (plan)

Three pieces of work Tomi set on Dec 4: onboarding companies with checks (KYC of the client company, often called KYB),
segmenting the platform by country, and segmenting it by use case. This is a plan for Tomi to approve; nothing in it is
built yet. Each step is built, tested and pushed on its own, and the console keeps working as before throughout.

Decisions taken on Dec 4 (Tomi):
- Onboarding is **self-serve**, and the Orkestra team can also create accounts in the back office.
- **Kenya and South Africa are added** as markets; the six existing ones (US, UK, Canada, EU, UAE, Nigeria) stay.
- Segmenting by country changes **rules and limits, currency and pricing, what Alexis can do, and where data is stored**.
- **Five use cases**: payments and banking, telcos and ISPs, insurance, online commerce, gaming and prediction markets.
  Insurance is its own use case (policies, premiums and claims, not transfers and cards); its premium payments reuse the
  payments pieces.
- **Data storage**: the recommended approach (below): record each client's data region now; in-country hosting through
  dedicated copies; no separate regional platforms for now.
- Document lists, regulator names and rule values in this plan are **samples to be confirmed by a legal adviser** before
  any real client relies on them. They are marked as samples on every screen that shows them.

Suggested order: Part A (countries) first, then Part B (onboarding), then Part C (use cases). Parts A and B touch different
parts of the code and could run side by side.

## Part A: countries

What exists: `MARKETS` in `lib/rules.ts` (US, UK, CA, EU, AE, NG), `marketOf(country)`, per-market rule values in
`rule_overrides`, rules that only apply in some markets (`RULE_MARKETS` in `lib/ruleSet.ts`), which market a conversation
is in (`lib/market.ts`), and a client's `markets` in `tenants`.

1. **Kenya and South Africa as markets.** `KE` and `ZA` in `MARKETS`; their own rule values where they differ (currency,
   limits, response targets, business hours and time zone); their payment networks named in the Bank Connector contract
   and the simulated bank (Kenya: M-Pesa, PesaLink, EFT, RTGS; South Africa: PayShap, RTC, EFT, RTGS); their identity
   details (Kenya: national ID number; South Africa: SA ID number) where the identity check asks for one; sample customers
   and payments for each in the simulated bank, so the demo shows them; the Rules screen's market picker lists them.
   Tests: each market has its rules, a Kenyan and a South African conversation get their own values, the OpenAPI file still
   matches the server.
2. **A client's home country, currency and price.** Each client gets a home country (`tenants.country`) and its plan is
   billed in that country's currency (NGN, KES, ZAR, else USD), with the prices from the pricing slides as the starting
   plan values (per-country billing rules: platform fee, conversations included, price per extra conversation, set-up
   fee). The Billing page and the back office's Usage and billing show the client's own currency; the back office's
   totals stay per currency. Tests: a Kenyan client's bill in shillings, a Nigerian one in naira, totals never mixed.
3. **What Alexis can do by country.** Tools and steps that only make sense in some countries (USSD and NIBSS in Nigeria,
   M-Pesa reversals in Kenya, PayShap in South Africa) switch on by market, the same way rules do (`RULE_MARKETS`), and
   are refused elsewhere with a plain reason. This is built together with each use-case pack (Part C), since what Alexis
   can do depends on both. Tests: a tool for one market is refused in another.
   Built Dec 5: a pack lists its market-only tools (`pack.toolMarkets`); today these are Nigeria's bill payments and
   airtime and USSD and agent banking. No tool for M-Pesa reversals or PayShap was built: in every pack built so far those
   go through the client's own connector (the transfer status check names the network), so a separate tool would be new
   work for Tomi to ask for.
4. **Where data is stored.** Each client records its data region (`tenants.data_region`: where its conversations and
   activity log are kept), shown on its back-office page and in its console's settings. The shared platform keeps one
   region; a client whose law or regulator requires in-country storage gets a **dedicated copy** hosted in that country or
   region (Phase 3, already built: `docs/DEDICATED-COPIES.md`), and the copy setup guide asks for its region. The Privacy
   page and the client's contract say where data is kept. Relevant laws (to be confirmed by a legal adviser): Nigeria's Data
   Protection Act 2023, Kenya's Data Protection Act 2019, South Africa's POPIA. Tests: the region is recorded and shown; a
   dedicated copy reports its region.

## Part B: company onboarding and checks

What exists: the back office's Clients section adds a client (name, kind, markets, plan, shared or dedicated), an
onboarding checklist worked out from the client's records, and a one-use invite for its first admin
(`lib/backoffice/clients.ts`, `lib/backoffice/onboarding.ts`). There is no public sign-up and no check of the company.

1. **Self-serve sign-up.** A "Get started" page (from the landing page, on console.orkestra.africa): company name, its
   market (Tomi, Dec 4: "Clients should select their market when signing up"; chosen from the markets set up, which sets
   the client's markets and home country), use case, the person's name and work email, and a password. The email is confirmed with a one-use link. The new client
   starts with status `onboarding`: its team can sign in, explore the console with sample data and set up rules and
   channels, but Alexis cannot reply to real customers and no API key can go live until the company is approved. Limits
   against abuse: sign-ups per address and per hour, free email domains refused for the work email (a rule, so the list can
   change). The back office's "Add client" stays and creates the same kind of account. Tests: sign-up creates a client in
   onboarding; nothing goes live before approval; repeat sign-ups are limited.
   Sample data in the company's market (Dec 9, Tomi: "yes match the sample"): the telco, insurer, shop and gaming sample
   records come in the home country chosen here (names, places, phone numbers, payment methods, money), with the same record
   numbers and situations, each amount in the same place against the pack's cap (`lib/sampleLocale.ts`). Canada and the UAE
   get US dollars until the packs have caps in their currencies. Banking uses the shared simulated bank, unchanged.
2. **Company details and documents.** A "Company checks" page in the console for the new client's admin: registered name
   and number, registered address, directors and beneficial owners (name, role, share), the regulator and licence (if any),
   and documents uploaded against a list that depends on the country and use case (samples, to be confirmed):
   - Nigeria: CAC certificate, CAC status report (directors and shareholders), TIN, licence from the regulator (CBN for
     banks and payments, NAICOM for insurance, NCC for telcos, the National Lottery Regulatory Commission or a state
     board for gaming).
   - Kenya: certificate of incorporation (BRS), CR12 (directors and shareholders), KRA PIN, licence (CBK, IRA, CA or BCLB).
   - South Africa: CIPC registration certificate, list of directors, tax number, licence (SARB or FSCA, FSCA or the
     Prudential Authority for insurance, ICASA for telcos, the provincial gambling board).
   - Other markets: certificate of incorporation, directors and owners, licence where the business is regulated.
   Documents are stored privately (only the client's admins and the Orkestra team's Owners and Admins can open them), each
   upload and view is logged, and the list of required documents is data, not code, so it can change without a release.
   Tests: the list follows the country and use case; another client can never see the documents.
3. **Review in the back office.** A "Company checks" queue in the back office: each submitted company with its details,
   documents and what is missing. Owners and Admins approve, reject with a reason, or ask for more (the client's admin is
   emailed and sees what to fix). Approval moves the client from `onboarding` to `live`-ready (the existing go-live step),
   rejection keeps it switched off. Every decision is in the access log with the person's name. The Orkestra team can fill
   the checks in on a client's behalf (for clients created in the back office) and mark a document as seen elsewhere.
   Tests: only Owners and Admins decide; nothing goes live without approval; every decision is logged.
4. **Later, by decision: automatic checks.** A verification provider (for example Smile ID, Youverify or Dojah for
   Nigeria; IPRS for Kenya; CIPC lookups for South Africa) to confirm registration numbers and directors automatically.
   Needs a contract and keys, so it waits for Tomi's decision; the manual review works without it. Not for now (Tomi,
   Dec 5: "We don't need the company verification provider for now"): the manual review in step 3 is how checks are done.

## Part C: use cases

What exists: a client's `kind` (bank, fintech, payment company); one set of tools, rules, case categories, routing teams,
sample data and Alexis's instructions, all for banking and payments. The plan in pull request 11 (`docs/VERTICALS.md` on
branch `claude/verticals-plan`, Dec 1) describes how to separate the shared engine from the banking parts; it covered
telecoms, e-commerce, ride-hailing and food delivery, and is replaced by this part for the five use cases below.

1. **Each client has a use case.** `tenants.use_case`: payments and banking, telcos and ISPs, insurance, online commerce,
   or gaming and prediction markets. Bank, fintech and payment company stay as types within payments and banking. Set at
   sign-up and in the back office; shown in Clients, Overview and the client's console. Tests: every client has one.
2. **Separate the shared engine from the banking pack.** Shared by every use case: the chat and its turn loop, identity
   first, confirmation before actions, caps and approvals, the audit log, no tipping off, the console (Messages, Cases,
   Rules, Routing, Dashboard, Team), channels, the Orkestra API, billing, the back office. Banking-specific, moved into a
   "pack": the Bank Connector's records and actions, the banking tools (`lib/tools/*`), the banking rule set, case
   categories and routing defaults, Alexis's banking knowledge, the simulated bank and its tests. Alexis gets only the
   tools and knowledge of her client's use case. Nothing changes for banking clients; the existing 177 tests still pass.
3. **One pack per use case**, each with: its connector contract (an OpenAPI file like
   `public/openapi/bank-connector-v1.yaml`), Alexis's tools and their checks, the rule set (fees, windows, limits, switches),
   case categories and routing teams, the "What Alexis can see" switches, Alexis's knowledge and model wording for hard
   moments, sample data for the demo, scripted conversations and safety tests. What each covers (first version):
   - **Payments and banking**: what exists today (transfers, payouts, cards, verification, fees, loans, bills, checkout
     payments), plus Kenya's and South Africa's networks.
   - **Telcos and ISPs**: airtime and data that did not arrive (refund or re-send), bills and plan changes, outages and
     service status by area, SIM swap and number porting (always handed to the team, a fraud risk), device and router
     help.
   - **Insurance**: policy lookup and documents, what the policy says it covers (stating the wording, never deciding cover),
     premium payments (reusing the payments pieces: failed premium, retry), renewals, starting a claim (first details
     and documents, then handed to the claims team), claim status. Never decides a claim or gives advice.
   - **Online commerce**: where is my order (delivery tracking), cancellations, returns and refunds within the
     store's rules, failed or double payments, seller payouts and holds (for marketplaces), vouchers.
   - **Gaming and prediction markets**: deposits and withdrawals (status, failed, delayed), market settlement and payouts,
     account limits and identity checks, bonuses, and responsible-play requests (self-exclusion, limits, cooling off),
     which are acted on at once or handed to the team and never argued with. Age and identity rules per country.
   Each pack is built and tested on its own; the order is Tomi's choice, ideally by which prospects are closest.
4. **Each use case in the demo.** A sample business per use case (a telco, an insurer, a shop, a gaming company) with its
   own simulated records, so a prospect sees Alexis working in their own sector; the customer test app's picker lists them.

## Also affected

- The landing page and the deck: the five use cases, and Kenya and South Africa (the deck's use-case slide has four cards
  today; insurance is to be added).
- `docs/BACKLOG.md`: the one-click CRM connectors and dedicated copies stay as they are.
- `CLAUDE.md`: updated as each step is built.

## Decisions still needed (before the step that needs them)

- The document list and regulator names per country and use case (legal adviser), before Part B step 2 goes to a real
  client.
- Rule values for Kenya and South Africa (legal adviser or a local compliance contact), before Part A step 1 is used by a
  real client.
- Whether to use an automatic verification provider, and which (Part B step 4): not for now (Tomi, Dec 5); the manual
  review stays.
- The order of the use-case packs (Part C step 3): telcos and ISPs first (Tomi, Dec 4, built, with the Demo telco for step 4); insurance second (Tomi, Dec 5,
  built, with the Demo insurer for step 4); online commerce third (Tomi, Dec 5, built, with the Demo shop for step 4); gaming fourth (Tomi, Dec 5, built, with Demo gaming for
  step 4: every use case now has a pack and a sample business).
