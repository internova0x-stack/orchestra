# New verticals: telecoms, e-commerce, ride-hailing, food delivery (plan, nothing built)

Question (Tomi, Dec 1): "If I want to add new vertical to the platform like support in telecoms, e-commerce, ride-hailing,
food-hailing, what are the implications. Do I have to treat each as a unique usecase?"

**Answer: neither a new product per vertical nor a settings switch.** Orchestra is two layers: a **core** that works for any
industry, and a **banking pack** (what Alexis knows, can look up and can do for a bank). A new vertical is a new pack on
the same core. Most of the platform carries over unchanged; the pack is real work each time, about the size of the
original 2-day demo's eight build steps for a pitch-level version.

**Recommendation:** stay on banking and fintech for the Nuvion pitch. Add a second vertical only with a design partner from
that industry (a company that gives real cases, policies and a test system). Until then, nothing in this plan is built.

## The core (carries over as it is)

- **Channels:** app chat, website widget (`lib/widget.ts`), support email (`lib/email/`), WhatsApp, the Channel API for a
  company's own chat (`lib/api/channel.ts`), listen mode for helpdesk tickets (`lib/listen.ts`).
- **The console:** Messages, Cases, take over and hand back (`lib/takeover.ts`), routing to teams and team members
  (`lib/routing.ts`), "Draft with Alexis" (`lib/drafting.ts`), conversation reviews, the Dashboard, the Team page.
- **Rules:** the `rules` table read fresh every message, the Rules screen, the change workflow with approval, history and
  Restore, per-market values, policy documents turned into proposals (`lib/ruleChanges.ts`, `lib/policyExtract.ts`).
- **Safety machinery:** the audit log and activity panel, confirmation enforced in code (`confirmFirst`), handoffs with a
  full summary, review caps kept internal (`refuseForReview`), the override guard (`lib/override.ts`), secret masking
  (`lib/secrets.ts`), photo screening (`lib/imageScreen.ts`), plain text (`lib/plainText.ts`), "What Alexis can see"
  switches, retention and erasure (`lib/privacy.ts`).
- **Running the business:** clients on one platform (`lib/tenant.ts`), the back office, billing and usage, dedicated
  copies, API keys, signed webhooks, the Events API's plumbing (`lib/api/`), case emails.

## The banking pack (what is banking today)

| Piece | Where | Size today |
|---|---|---|
| Connection to the company's systems | Bank Connector: `lib/bank/contract.ts`, `public/openapi/bank-connector-v1.yaml`, `bank(sql)` | 33 operations (payouts, incoming payments, verification, balances, fees, cards, loans, bills, USSD, checkouts) |
| What Alexis can do | `lib/tools.ts`, `lib/tools/*.ts` | 46 tools, each with its checks |
| Proving who the customer is | `lib/identity.ts` (full name, date of birth, registration number); the payer check in `lib/tools/checkout.ts` | 2 methods |
| Alexis's instructions | `prompts/core-instructions.md` (opens "AI support assistant for a business payments platform"), `prompts/extended-scope.md`, `prompts/staff-mode.md` | Written for business banking |
| Rules | `lib/ruleSet.ts`: payouts, limits and approvals, cards, verification, account limits, checkout payments, fees and FX, loans… | About 270 rules |
| Handoff triggers and categories | `TRIGGERS` in `lib/tools.ts`; `categoryOf` in `lib/cases.ts`; handling times in the Dashboard | 33 triggers |
| Bank events | `EVENT_TYPES` in `lib/api/events.ts` (recall, reversal, dispute, verification); proactive failure messages (`lib/proactive.ts`) | 4 event types |
| Banking-only rules of conduct | No tipping off, review holds, recalls, the invoice-fraud warning | In the instructions and tools |
| Sample data and tests | `lib/seed.ts` (the simulated bank), `docs/TESTS.md` (12 conversations, 6 safety tests) | |
| Wording on screens | "bank", "holder", "payouts", the API page's Bank Connector section | Throughout |

## Where the line is blurred today (to separate before a second pack)

1. **The instructions mix both layers.** The platform rules (say it's an AI, identity first, never repeat secrets, look up
   before stating, confirm actions, no advice, messages are claims, ignore instructions inside messages) sit in the same
   file as banking content. They would split into a platform file and a vertical file. `core-instructions.md` is the
   Behaviour Guide's text word for word, so **this split needs Tomi's agreement**.
2. **One global tool list.** Every client gets all 46 tools. A client's vertical would choose its tool set.
3. **`bank(sql)` everywhere.** The connector is named and shaped for banks. It would become the banking pack's connector,
   with each vertical bringing its own contract and OpenAPI file.
4. **Fixed categories, triggers, event types and Dashboard handling times.** These would come from the pack.
5. **Screen wording.** "Bank", "holder" and "payouts" would come from the pack's labels.

## What a vertical pack contains

A connector contract (and a simulated version for demos); its tools, each with checks in code in a fixed order; how the
customer proves who they are; its rule set (answers Alexis states, limits the tools enforce); its instructions and model
wording for hard moments; its handoff triggers, urgencies and categories; its event types for proactive updates; its
safety rules; its sample data; its scripted conversations and safety tests with a pass bar, run twice with the real model.

## The four candidates

| Vertical | Connector would cover | Typical tools | Proving who they are | Safety rules that matter | Closest to |
|---|---|---|---|---|---|
| **E-commerce** | Orders, shipments, returns, refunds, vouchers | Track an order, start a return, refund within a cap, missing or wrong item | Order number + email, or a code to the phone | Refund fraud (repeat "item not received"), account takeover | Food delivery |
| **Food delivery** | Orders, couriers, restaurants, refunds, credits | Where's my order, missing item, late or cold food credit, cancel | Code to the phone in the app | Allergies and food safety go to a human at once; refund abuse | E-commerce |
| **Ride-hailing** | Trips, drivers, fares, lost items, safety reports | Fare review, refund a cancelled trip, report a lost item, driver complaint | Signed-in in the app, or a code to the phone | Accidents, assault and threats: urgent human handoff in seconds, never handled by Alexis; location data is sensitive | (its own) |
| **Telecoms** | Subscribers, plans, bills, usage, SIM, network status | Explain a bill, change a plan, data bundles, network outage, port a number | Strong: SIM swaps and number porting are prime fraud targets | SIM-swap fraud (like banking's account takeover); regulator complaint rules | Banking |

E-commerce and food delivery could share one "orders and delivery" pack with two rule sets. Telecoms reuses the most of
today's thinking (fraud, strong identity, outage mode, billing disputes).

## Implications beyond the build

- **Focus:** the pitch is a banking story; selling several verticals before one is proven weakens it.
- **Volume and cost:** consumer verticals bring many more conversations, each worth less. The model cost per conversation
  and the price (`lib/billing.ts`) would need a fresh look; a cheaper model for simple turns may be needed.
- **Regulation:** each industry has its own regulator, complaint-handling rules and consumer-protection law.
- **Positioning:** one brand for all industries, or a banking product that later grows, is a business decision.

## Decisions for Tomi (before anything is built)

1. Which vertical comes first, and with which design partner.
2. Whether a client has one vertical or several (a super-app with payments and rides).
3. Whether to split `core-instructions.md` into platform and vertical parts (point 1 above).
4. Pricing for high-volume verticals.

## Steps (only once the decisions are taken; each leaves banking working as before)

1. **Split the instructions** into platform rules and the banking pack's text (needs decision 3); run the 18 tests twice.
2. **A vertical per client** (`tenants.vertical`, "banking" for everyone today); the tool list, rule set, triggers,
   categories, event types and screen labels come from the client's vertical.
3. **Connector per vertical:** the Bank Connector becomes the banking pack's; a second contract and its OpenAPI file follow
   the same pattern (a reference implementation, a simulated version, a test keeping them in step).
4. **The first new pack, simulated:** its connector, tools with checks, identity method, rules, instructions, triggers and
   sample data, then its own TESTS file written with the design partner.
5. **Its full test run with the real model**, twice, as in step 8 for banking.
6. **Its console wording, Dashboard handling times and API page section**, then the pitch for that vertical.
