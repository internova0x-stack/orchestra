# Intelligent insights (plan, Dec 8)

Tomi, Dec 8: "Start with intelligent insights. It should have its own section on the platform", "it should be on the
internal back office, not the client dashboard", and "We are for more than just banks. But the idea is to gather insights
into issue/error patterns, causes of issues, business health, and to be able to give some predictive insights into
possible issues".

So: a section of the **back office** (`/back-office/insights`), for the Orkestra team, covering every client of every
use case (banking, telcos, insurers, online shops, gaming).

Then Tomi, Dec 8: "There should be insights for clients as well, so they learn about their businesses performance and issues
through customer support". So each client's console also has **Insights** (`/insights`, permission `insights_view`:
supervisors, operations admins, compliance, management), with its own figures only, worked out by the same code
(`clientInsights`): its health and reasons, its figures against the period before, what its customers contact it about, and its
issues. It never shows another client or any comparison with them.

## What it never shows

Only counts, rates and grouped reasons come back from a client, worked out inside that client (`withTenant`, the database
wall applies), the same way as the Overview's activity figures. Never a customer's words, name or records. Opening
Insights is written to the access log. A dedicated client's records are in its own copy: until its reports carry these
figures, it is listed as "not included".

## Steps

1. **The section, patterns and health.** A period (last 7, 30 or 90 days) compared with the one before it, for all
   clients or one use case.
   - *Business health*, one row per client, worst first: conversations, resolved by Alexis, handed to a person, ended
     without the customer confirming, errors; each with its change, and a health level (Healthy, Watch, At risk, No
     activity) with the reasons for it.
   - *Topics*: what customers contact clients about, by use case and category, this period against the last, rising ones
     marked.
   - *Error patterns*: errors and refusals grouped by what failed and why (numbers and references taken out, so the same
     problem groups together), with how many clients it touched; failed calls to Orkestra's API grouped by endpoint and
     status.
2. **Causes.** Why conversations go to a person (the handoff reasons), which rules and limits stop Alexis most, where
   customers say "I still need help", and connector failures: per client and across clients. *Built Dec 8*, on both the
   back office and each client's Insights: handoffs by trigger; refusals by rule or check (moved out of Error patterns);
   "I still need help" by topic out of that topic's conversations; the connector and helpdesks as they stand ("Working"
   means the last call succeeded; the back office counts every client, then lists the failing, unchecked and missing ones),
   the connector's failed lookups and actions, and failed webhook deliveries by endpoint and event. Bars are a share of the
   card's total, or for "still need help" the rate within the topic, ranked by rate.
3. **Early warnings (predictive).** Worked out from the trend, not a guess by the AI: a topic or error rising faster
   than its usual level, a client's resolution rate falling, a client going quiet, cases on course to miss their deadline,
   a connector's failures climbing, usage nearing the plan's limit. Each with how sure it is and the figures behind it. *Built Dec 8*
   (`lib/backoffice/warnings.ts`, `app/components/Warnings.tsx`), on both screens, above the figures: always the last 7 days
   against the 4 weeks before. A count (a topic, other errors, connector failures, failed webhook deliveries, failed API calls)
   warns when it is at least 5, at least double its usual weekly level, and the chance of ordinary ups and downs giving it is
   under 1 in 20 ("Likely") or 1 in 100 ("Very likely"), a Poisson tail at the usual level; a live client goes quiet at half its
   usual level or less (usual 5 or more a week); the resolution rate falls by 10 points or more with the same test on the share
   (10 finished this week, 20 before). A client needs 2 full weeks from the later of being added and its first conversation.
   Forecasts: open cases nobody picked up with less time left than the client's usual wait to be picked up (median over 30 days,
   5 or more cases) or else under a quarter of their window; this month's conversations past or heading past the plan's
   included ones (90% used, or from day 7 at the month's pace). The client sees its case references; the back office counts.
4. **The written summary.** Alexis's model writes a short "what to look at this week" from step 1 to 3's figures only
   (never conversations), each point pointing to its figure; usage recorded like every model call. *Built Dec 8*
   (`lib/backoffice/summary.ts`, `app/components/Summary.tsx`), at the top of both screens, written only when someone presses
   "Write this week's summary" (one written in the last 5 minutes is handed back instead). Always the last 7 days, whatever
   period is chosen. The figures are first turned into numbered lines in code (totals, health, warnings, topics, causes,
   connections, webhooks, issues; emails and long numbers taken out of grouped reasons); the model sees only those and cites
   the ones each point rests on, and a point citing none is dropped. Layout (Tomi, Dec 8, option B of two previews): each point a
   short title, one sentence and how soon it needs someone (Act now, This week, Keep an eye on); the most urgent large on top,
   the rest in two columns (one on a phone); "See N figures" opens the lines it rests on, each linking to its section. Kept per client (`insight_summaries`) and in the back office per use case or
   all (`ops_insight_summaries`, its writing logged). Usage: a client's on its own AI usage (`insights_summary`); the back
   office's on Orkestra's own (`ops_ai_usage`), never a client's bill.

Each step is checked with tests and screenshots, then Tomi says go for the next.
