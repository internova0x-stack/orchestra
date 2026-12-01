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
