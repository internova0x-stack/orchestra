# Model costs: measurements (Dec 1)

Tomi, Dec 1: use several models for specific tasks to optimise performance and cost. Agreed plan (option A), one step at a
time, each measured before and after against the 18 tests in TESTS.md run twice with the real model:

1. **Free savings** (no quality change): cache the conversation, not only the instructions; measure cost per conversation.
2. **Side tasks on Claude Haiku 5.5**: translation, CRM data entry, listen-mode sorting; each with its own check first.
3. **Alexis's conversations**: stay on Claude Sonnet 5.5; try lower effort for simple turns against the 18 tests. Switching
   models mid-conversation is not planned (it throws away the cache and Alexis's reasoning).

Prices used, from https://platform.claude.com/docs/en/about-claude/pricing.md (fetched Dec 1), per million tokens:
Sonnet 5.5 input $2, 5-minute cache write $2.50, cache read $0.10, output $10; Haiku 5.5 (prompts up to 100,000 tokens)
input $0.10, cache write $0.125, cache read $0.01, output $0.50.

## Step 1: conversation caching (measured)

| Run (18 tests each) | Model calls | Cost per conversation | Input read from cache | Uncached input tokens |
|---|---|---|---|---|
| Before, run 1 | 92 | $0.0351 | 91% | 138,115 |
| Before, run 2 | 93 | $0.0326 | 92% | 136,450 |
| With caching, run 1 | 93 | $0.0243 | 97% | 186 |
| With caching, run 2 | 93 | $0.0245 | 97% | 186 |

**About 29% cheaper per conversation** ($0.034 to $0.024), with the same number of model calls. All 18 tests pass on both
runs with caching (activity rows checked for every test, safety replies read), every turn under 10 seconds. What is left:
output (about $0.15 per 18 conversations, a third of the bill), cache reads of the instructions and 45 tool descriptions
(about 18,000 tokens per model call), and cache writes.

How it was measured: the app built and run locally with the real key; a trigger in the local test database copies every
`ai_usage` row into `usage_archive` (Reset demo wipes `ai_usage`); `cost.py` matches each test's conversation to its model
calls and prices them. The trigger is not part of the app.

```sql
create table if not exists usage_archive (like ai_usage);
create or replace function archive_usage() returns trigger language plpgsql security definer as $$
begin insert into usage_archive select new.*; return new; end $$;
create trigger ai_usage_archive after insert on ai_usage for each row execute function archive_usage();
```

## Step 2: side tasks on Claude Haiku 5.5 (measured)

`TASK_MODELS` in `lib/config.ts` sets the model per side task. `step2-check.ts` sends the same inputs to Haiku 5.5 and
Sonnet 5.5: 16 labelled helpdesk tickets (graded on category, urgency, fraud signal, references and amount), 8 invented
conversations in French and Nigerian Pidgin (every reference, amount and name kept, the same number of messages, and a
blind judge, Claude Opus 5.5, for meaning), and the 18 real conversations of a test run for CRM case notes (references kept
and none invented, no full account numbers, and the judge for accuracy). Each task run at least twice per model.

| Task | Haiku 5.5 passes | Sonnet 5.5 passes | Haiku's cost | Decision |
|---|---|---|---|---|
| Listen-mode sorting | 31 of 32 | 32 of 32 | about 1/18 | **Haiku** (its one miss wrote "card ending 4421" for "4421") |
| Translation | 16 of 16 | 16 of 16 | about 1/36 | **Haiku** |
| CRM case notes | 29 of 36 (first round 15 of 18) | 34 of 36 | about 1/15 | **Stays on Sonnet**: Haiku kept mixing up who said or did what ("Maya paid" when her customer paid her; "customer asked" when Alexis asked), and these notes become the bank's CRM records |

The first sorting round gave every ticket the subject "Ticket N", which both models took as a reference; the test was
corrected (realistic subjects; an invoice number or a card's last 4 count as fair references) and run again. Both models'
case-notes misses on S6 come from the material: the activity line for a recall over the cap doesn't show the prepared
recall's reference (REC-5001), so the judge counted it as unsupported. Worth fixing separately in the activity summary.

Billing (Tomi, Dec 1: "bill at one rate"): a bank's bill keeps one set of AI rates for every model (`ai_price_*` rules),
so moving work to Haiku lowers Orchestra's own cost without changing what a bank is billed.

Fixed (Tomi, Dec 1): the activity line for a recall over the cap now names the recall it prepared
(`initiate_recall · refused: above cap $10,000 · prepared REC-5001 for approval`), so case notes can cite it.

## Step 3: lower effort for Alexis's turns (measured, not adopted)

All 18 tests twice with Alexis on `low` effort instead of `medium`, everything else equal:

| Run (18 tests each) | Model calls | Cost per conversation | Output tokens |
|---|---|---|---|
| Medium (the caching runs) | 93 / 93 | $0.0243 / $0.0245 | 14,907 / 14,935 |
| Low | 91 / 92 | $0.0260 / $0.0236 | 13,913 / 14,284 |

Low effort passed the 18 tests on both runs too, but saved nothing measurable: about 5% fewer output tokens, within the
run-to-run noise of cache writes. At medium, Alexis's thinking is already small; what remains of the bill is reading her
instructions and 45 tool descriptions on every call, and writing her replies. **Decision: keep `medium`** (no saving, and
less margin for the safety behaviour). Switching models mid-conversation stays off the table (it discards the cache and
Alexis's reasoning). If cost per conversation needs to fall further, the next lever is sending only the tools a conversation
needs instead of all 45, which must be measured against the 18 tests the same way.
