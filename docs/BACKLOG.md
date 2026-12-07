# Backlog

What is still to do, nothing else (tidied Dec 5, Tomi: "yes" to keeping only open items). What has been built, and how it was
checked, is in `docs/STATUS.md`; the PRD's full detail is in `docs/source/`. Nothing here is built until Tomi asks for it.

## Waiting on Tomi or a client

- **Nuvion's real rules**: replace the sample rule set with Nuvion's own fees, limits and timelines (the list at the end of
  `docs/KNOWLEDGE-BASE.md`). Needs Nuvion to supply them.
- **Helpdesk sign-in details**: Orkestra's own app credentials for Zoho Desk (`ZOHO_CLIENT_ID`, `ZOHO_CLIENT_SECRET`), HubSpot
  (`HUBSPOT_CLIENT_ID`, `HUBSPOT_CLIENT_SECRET`) and Zendesk (`ZENDESK_CLIENT_ID`, `ZENDESK_CLIENT_SECRET`), set in Vercel. Until
  then the three "Sign in with…" buttons can't complete.
- **Still to verify (Guardrails)**: Nigeria: whether the 72-hour POS/web rule (CBN 2020) was replaced; current complaint
  timelines under the revised CBN Consumer Protection Regulations; the tipping-off offence's wording and penalties. Whether the
  sample caps suit a bank-executive audience. Legal review before any live use.
- **Landing page hero with a photo** (Dec 7, Tomi: "move the redesign to the backlog"; waiting on an image): the words on the
  left over a full-width photo of a young woman, racially ambiguous, working customer support with a headset (like Casava's hero);
  on phones the photo on top and the words below; the desktop example moved to its own section under the hero; a smaller headline,
  more space and a shorter paragraph (Tomi found the first try crowded). Built and then undone on branch
  `claude/optimistic-einstein-j09tp8` (commits 41ed1f1 and dd9a96a); bring it back with the photo as `landing/hero.jpg`.

## Connections

- **Ready-made connectors for core banking products** (Tomi, Dec 5). Two ways for a bank or payment company to connect, its
  choice:
  - Its core banking product is one Orkestra supports: it enters its system's address and an access key (or signs in) in
    Developers → Connectors, like the helpdesks. Orkestra's ready-made connector translates between that product's own API and
    the Bank Connector contract; nothing to build on the bank's side.
  - Its core banking is custom, or not yet supported: its technical team builds the small service that follows the Bank
    Connector contract, as today.

  Used in Africa (checked Dec 5 from analyst tallies, trade press and vendor pages, not regulator data; confirm with target
  clients):
  - Nigeria: Oracle Flexcube and Infosys Finacle lead (Finacle at GTBank, Fidelity, First Bank, Stanbic IBTC, Wema), Temenos
    T24 third; some banks run custom cores (Sterling moved to its own platform in 2024). The CBN must approve a change of
    core banking system.
  - Kenya: Temenos T24 the most widely deployed in East Africa, Finacle at several large banks, Flexcube at mid-sized ones
    (Co-operative Bank of Kenya).
  - South Africa: Temenos and Finacle at large banks; Mambu at digital banks (TymeBank).
  - Fintechs and digital lenders: Mambu most often.

  Suggested order: Finacle, Flexcube, Temenos T24, then Mambu. Each supported product needs a vendor test account, and banks
  often customise these systems, so every product is a separate piece of work. Decide which products first.
  Sources: dejiolowe.com/2024/10/01/core-banking-software-in-nigeria-as-of-2024/,
  techcabal.com/2024/10/23/nigerias-biggest-banks-on-core-banking-software/,
  www.creodata.com/blog/automate-aml-reporting-east-africa/, finhive.africa/top-10-digital-banking-software-providers-in-africa/.
- **WhatsApp, connected directly** (owner, Nov 23): today a bank's own system relays WhatsApp messages through the Channel API.
  Directly: connect a WhatsApp Business number in Developers → Channels (Meta's Cloud API, or a provider such as Twilio or
  Infobip), receive messages on Orkestra's own webhook, send replies and templates for messages outside the 24-hour window, and
  show forms (identity check, Yes/Cancel, codes) as WhatsApp buttons or a secure link. Needs a Meta business verification per bank.
- **App chat, ready-made** (owner, Nov 23): a chat screen or mobile SDK a bank drops into its app instead of building one on the
  Channel API: sign-in handed over from the app, forms shown natively, push notifications for replies.
- **The other helpdesks: Freshdesk, Salesforce** (Tomi, Dec 5: Zoho Desk, HubSpot and Zendesk first, all built). The code stays
  (`lib/crm/connectors.ts`, tested against the stand-in) but they aren't offered: `OFFERED_KINDS` in `lib/crm/contract.ts` lists
  only Zoho Desk, HubSpot and Zendesk. Each comes back with "Sign in with…", like the three offered. Freshdesk: its API key
  sign-in was confirmed in its docs (Nov 23); its docs also list OAuth scopes, so "Sign in with Freshdesk" through Freshworks'
  developer platform is possible; check Freshworks' marketplace terms first. Salesforce: not verified (its docs load from
  help.salesforce.com, which this workspace couldn't reach); check whether a bank admin's connected app or External Client Apps
  is the way, and plan "Sign in with Salesforce" with Orkestra's own app (AppExchange review if listed).
- **Alexis as her own helpdesk user** (owner, Nov 23; the sign-ins it needs were built Dec 5): the bank creates an "Alexis (AI)"
  agent user with its own role; Orkestra acts as that user through the API (never by driving the helpdesk's screens); tickets
  reach her through the helpdesk's own routing, her replies and notes appear under her name, and handing off is reassigning the
  ticket to a person or queue with her summary as an internal note. Costs the bank a seat.

## Content

- **The Nigeria market pack in full**: local transfer types, KYC tiers, fees, CBN complaint rules (use cases 13, 14 and 16 are
  built).
- **The UK and US market packs in full.**

## Security and records

- **API calls with a key nobody has**: calls whose key Orkestra doesn't recognise at all can't be linked to a client, so they
  aren't recorded (`lib/api/requestLog.ts`). A platform-wide count in the back office would show them.

## Left out by Tomi (only if asked again)

- Voice notes from customers.
- Extra languages (Tomi, Nov 27: "Stick to english only"; the customer app's existing picker stays as it is).

## Reference: the Guardrails' retail caps

Fee waiver $35/£25/₦2,000; dispute $500/£400/₦250,000; recall and reversal $1,000/£800/₦500,000; bill refund
$100/£80/₦50,000. Per customer: 1 goodwill waiver per 12 months, 3 disputes per 90 days, 3 recalls/reversals per 30 days,
2 replacement cards per 12 months, 3 reset links per 24 hours, failed identity checks 2 per conversation and 5 per 24 hours
(then flagged). These are the sample values the rules are seeded with; the Rules screen holds the live ones.
