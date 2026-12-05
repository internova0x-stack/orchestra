# Backlog

Everything after the 2-day demo (`docs/DEMO-SPEC.md`), in the PRD's phase order. Full detail is in
`docs/source/`.

## Added Nov 23

- **Stronger identity check (one-time code)** (built since: `send_one_time_code` and the stronger check are in the app): `send_one_time_code` (tier 0, session only) sends a
  simulated code to the contact on file and marks the session stronger-verified. Once it lands, every
  tier 3 tool and all of account access and recovery require it. Rules: the code only goes to contact
  details already on file, never to a number or address given in chat; the agent never asks the
  customer to read back a code the bank didn't just send for this purpose. Left out of the first demo
  (owner, Nov 23); the demo runs `initiate_recall` on the standard check plus payment rights.
- **A dedicated "Alexis (AI)" helpdesk user** (owner, Nov 23; Sign in with Zoho, HubSpot and Zendesk built Dec 5). Connect as a dedicated staff account (Tomi, Nov 23: a
  friend's fintech agent works this way): the bank creates an "Alexis (AI)" agent user with its own role,
  Orchestra signs in as that user through the API (never by driving the CRM's screens), tickets reach
  her through the CRM's own routing, her replies and notes appear under her name, and handing off is
  reassigning the ticket to a person or queue with her summary as an internal note. Costs the bank a seat.
- **WhatsApp, connected directly** (owner, Nov 23): today a bank's own system relays WhatsApp messages
  through the Channel API. Directly: connect a WhatsApp Business number on the API page (Meta's Cloud
  API, or a provider such as Twilio or Infobip), receive messages on Orchestra's own webhook, send
  replies and templates for messages outside the 24-hour window, and show forms (identity check,
  Yes/Cancel, codes) as WhatsApp buttons or a secure link. Needs a Meta business verification per bank.
- **App chat, ready-made** (owner, Nov 23): a chat widget or mobile SDK a bank drops into its app
  instead of building the screen on the Channel API: sign-in handed over from the app, forms shown
  natively, push notifications for replies.
- **The other CRM connectors: Freshdesk, Salesforce** (owner, Nov 23: Freshdesk and
  Salesforce moved to the backlog, then Zendesk and HubSpot too; Tomi, Dec 5: Zoho Desk first (built, with
  Sign in with Zoho), then HubSpot (built, with Sign in with HubSpot), then Zendesk (built, with Sign in with Zendesk)). The others come back with
  "Sign in with…" above; the typed-details connect, step 2's webhook address and the demos are built and
  tested, ready for when one is offered again. The code stays
  (`lib/crm/connectors.ts`, tested against the stand-in) but they aren't offered: `OFFERED_KINDS` in
  `lib/crm/contract.ts` lists only Zoho Desk, HubSpot and Zendesk, so the API page doesn't show them, their webhooks
  answer 404 and data entry skips them. To bring one back: add it to `OFFERED_KINDS` after checking it.
  Freshdesk: its API key sign-in and where the key is were confirmed in its docs (Nov 23); its docs also
  list OAuth scopes, so "Sign in with Freshdesk" through Freshworks' developer platform is possible;
  check Freshworks' marketplace terms before offering it to many banks. Salesforce: not verified (its
  docs load from help.salesforce.com, which this workspace can't reach); check whether a bank admin's
  connected app is still the way, or External Client Apps, and plan "Sign in with Salesforce" with
  Orchestra's own app for many banks (AppExchange review if listed).

- **Tell the team when a case arrives** (Tomi, Nov 25; **built Dec 1**, see `lib/caseEmails.ts` and docs/STATUS.md): today a new case shows only on the Cases screen,
  or reaches the company's own tools if they set up the "case created" webhook. Add a simple option:
  email the routed team (or a chosen address) when a case opens, at least for high urgency, and again
  when one goes overdue. Settings on the Rules screen (which urgencies, which address per team). Send
  through the support email provider (Postmark); the email carries the summary's headline and a link to
  the case, never account numbers or other customer details beyond what the team's role may see.
- **Team members**: built Nov 30 (Team page teams, My teams in Cases, Assign to, automatic sharing out). Emailing a
  team when a case arrives (the item above) can now use each team's members.

- **Shared platform and back office** (Tomi, Dec 1: "Lets go with option A and option B as an enterprise feature"):
  Orchestra becomes one shared platform for many clients (option A), with a dedicated copy per client (its own site and
  database, or in the client's cloud) as an enterprise feature (option B). Three phases, each previewed and agreed first:
  1. **Clients on one platform:** a `tenants` table and a client on every Orchestra table and query (conversations, rules,
     cases, audit log, team accounts, API keys, webhooks, channels, usage), the Bank Connector's address and key per client
     (stored encrypted, not in Vercel), sign-in, API keys, the widget key and the email address each resolving to one
     client, Postgres row-level security as a second wall, and tests that no client can ever see another's data. Today's
     data becomes the "Demo bank" client.
  2. **The back office** for the Orchestra team (its own sign-in and roles): clients, onboarding checklist and first-admin
     invite, activity and performance per client and overall, issues (AI errors, Bank Connector errors, failing
     webhooks, outage mode, overdue cases), usage and billing per client, and a log of Orchestra staff access (figures
     only; customer conversations hidden by default).
  3. **Dedicated copies (enterprise):** a setup script for a client's own copy (database, app, address), each copy
     reporting its figures to the back office through a signed API, shown beside shared clients.

## Built on Nov 23 (after the demo)

Items 2, 4 (hours-saved dashboard), 5 and 8 below, and channels as simulated email and WhatsApp (item 6):
see `docs/STATUS.md`. Still open from this list: Nuvion's real rules (1), real WhatsApp and email
connections, voice notes (left out by Tomi), and the country packs' content.

## After the demo (Build Plan order, Nov 23)

The order that follows best from a successful pitch; detail in the phases below.

1. Replace the dummy rule set with Nuvion's real rules (the list at the end of KNOWLEDGE-BASE.md).
2. Password protection for the live link.
3. Cards and card disputes.
4. Staff time savers: proactive updates, claim and evidence drafting, staff mode with support agent and
   supervisor roles.
5. Rules from an uploaded policy document, with approval and version history.
6. More channels: in-app, then WhatsApp.
7. The retail bank pack: loans, failed ATM and POS reversals, airtime and bills, USSD, with the Nigeria
   market rules.
8. Operations: outage mode, resuming a case by reference, fallback when the AI service is down, the
   hours-saved dashboard.

## Ready-made connectors for core banking products (Tomi, Dec 5)

Two ways for a bank or payment company to connect, its choice:
- **Its core banking product is one Orkestra supports**: it enters its system's address and an access key (or signs in) in
  Developers → Connectors, like the helpdesks. Orkestra's ready-made connector translates between that product's own API and the
  Bank Connector contract; nothing to build on the bank's side.
- Used in Africa (checked Dec 5 from analyst tallies, trade press and vendor pages, not regulator data; confirm with target
  clients):
  - Nigeria: Oracle Flexcube and Infosys Finacle lead (Finacle at GTBank, Fidelity, First Bank, Stanbic IBTC, Wema), Temenos
    T24 third; some banks run custom cores (Sterling moved to its own platform in 2024). The CBN must approve a change of
    core banking system.
  - Kenya: Temenos T24 the most widely deployed in East Africa, Finacle at several large banks, Flexcube at mid-sized ones
    (Co-operative Bank of Kenya).
  - South Africa: Temenos and Finacle at large banks; Mambu at digital banks (TymeBank).
  - Fintechs and digital lenders: Mambu most often.
  Suggested order: Finacle, Flexcube, Temenos T24, then Mambu.
  Sources: dejiolowe.com/2024/10/01/core-banking-software-in-nigeria-as-of-2024/,
  techcabal.com/2024/10/23/nigerias-biggest-banks-on-core-banking-software/,
  www.creodata.com/blog/automate-aml-reporting-east-africa/, finhive.africa/top-10-digital-banking-software-providers-in-africa/.
- **Its core banking is custom, or not yet supported**: its technical team builds the small service that follows the Bank
  Connector contract, as today.
Each supported product needs a vendor test account, and banks often customise these systems, so every product is a separate
piece of work. Not built; decide which products first.

## Phases (PRD)

1. **Core retail use cases 1-4**: cards (`get_card`, `freeze_card`, `order_replacement`), transactions
   and disputes (`list_transactions`, `open_dispute`), transfers (`get_transfer_status`,
   `initiate_recall`), account access (`verify_identity`, `send_reset_link`, `unlock_account`).
2. **Use cases 5, 6, 12, 15 (retail)**: `get_balance`, `get_fees`, `waive_fee`, `get_kyc_status`,
   `explain_rejection`, `find_payments`, `get_reversal_status`, `request_reversal`,
   `get_account_limits`, `get_account_restrictions`; `log_complaint`; 20 planted retail cases.
3. **Payment tracing, loans, merchants**: use cases 9, 10 (screenshot upload), 11 (timeline root-cause:
   authorized-not-captured → merchant's integration; captured-not-settled → processor/acquirer;
   settled-no-payout → platform or bank hold; declined → card issuer; conflicting timeline → escalate),
   then 7 (loans) and 8 (merchant payouts). Tables `payment_events`, `loans`, `merchants`, `payouts`,
   `holds`.
4. **Staff time savers**: 17 proactive updates (`watch_case`, `send_status_update`), 18 claim drafting
   (`draft_claim_pack`), 19 staff mode (`summarise_case`, `draft_reply`, `draft_case_notes`); roles
   support agent and supervisor; the hours-saved dashboard (`handling_times`, placeholder minutes).
5. **Configuration**: the Rules screen's basic edit-in-place is in the demo (Knowledge Base, Nov 23).
   Later: upload a policy document and have rules extracted for review; approval before a change goes
   live; version history with rollback; separate rule sets per market; test a change against saved
   conversations before publishing; the off switch for the agent or any single action.
6. **Nigeria completion**: use cases 13, 14 and 16 are built (Nov 23); still to do: the market pack (local transfer types, KYC tiers,
   fees, CBN complaint rules).
7. **Channels**: in-app chat in a phone frame, then WhatsApp.
8. **Operations**: outage mode, case continuity by reference, fallback when the AI is down,
   conversation review, extra languages, voice notes.

Retail caps (Guardrails): fee waiver $35/£25/₦2,000; dispute $500/£400/₦250,000; recall and reversal
$1,000/£800/₦500,000; bill refund $100/£80/₦50,000. Per-customer: 1 goodwill waiver per 12 months,
3 disputes per 90 days, 3 recalls/reversals per 30 days, 2 replacement cards per 12 months, 3 reset
links per 24 hours, failed identity checks 2 per conversation and 5 per 24 hours (then flagged).

## Still to verify (Guardrails)

Nigeria: whether the 72-hour POS/web rule (CBN 2020) was replaced; current complaint timelines under
the revised CBN Consumer Protection Regulations; the tipping-off offence's wording and penalties. UK and
US market packs in full. Whether the demo caps suit a bank-executive audience. Legal review before any
live use.
