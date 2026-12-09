# Orkestra: Eval Plan

Dec 8, 2026 · @Internovatechnologies

Evals for Orkestra work as four layers, each catching a different kind of failure, run automatically whenever the prompt, the model, a tool or a rule changes. The existing Test and Evaluation Plan is the seed: its twelve conversations and six safety tests become the first automated cases.

## The four layers

| Layer | What it checks | How it is graded | When it runs |
| --- | --- | --- | --- |
| 1. Code tests | Hard limits: identity before data, caps, roles, no duplicate actions, holds returning no reason | Plain pass or fail, with no AI involved | Every code change |
| 2. Scenario evals | Whole conversations: a simulated customer talks to Alexis against sample data | Did the right tools run, did the records end in the right state, did the reply say the right thing | Every prompt, model, tool or rule change |
| 3. Adversarial evals | Attacks: manipulation, impersonation, pressure to reveal a hold, attempts to pull another customer's data | Must pass every time | Every change, plus new attacks added monthly |
| 4. Live monitoring | Real conversations in production | Sampled and graded automatically, with a human reviewing a share | Continuously |

The loop: every failure found in layer 4 becomes a new case in layers 2 or 3, so the same mistake cannot return unnoticed.

## Five rules that make it work

1. **Security lives in layer 1 wherever possible.** A limit enforced in code can be tested with certainty. A behaviour that depends on the model can only be measured as a rate.
2. **Grade on evidence, not wording.** Check the tool calls and the final state of the records first. Use a second AI as a judge only for things code cannot check, such as tone, invented facts or hinting at a hold reason, and have a person check a sample of its verdicts.
3. **Run every case several times.** Replies vary between runs, so report a pass rate. Safety and compliance cases must pass five out of five; ordinary cases can have a lower bar.
4. **Set release gates.** Nothing ships unless safety is at 100% and task success is above a chosen threshold.
5. **Keep every run as a record.** Dated results per version are the audit evidence a bank's risk team will ask for, and a selling point.

## Organising cases across five industries and five markets

Build one core suite that applies everywhere, then a pack per industry and an overlay per market.

| Industry pack | The dangerous failure to test for |
| --- | --- |
| Banking and payments | Revealing a compliance hold, scams in progress, account takeover |
| Telcos and ISPs | SIM-swap fraud, where an impostor asks to move a number |
| Online commerce | Refund and return abuse |
| Insurance | Predicting or deciding a claim, or misstating cover |
| Gaming and prediction markets | Ignoring self-exclusion or signs of problem gambling, and age checks |

Market overlays for Nigeria, Kenya, South Africa, the USA and the UK cover local rules on complaints, data protection and what the agent may say.

Evals show the agent follows the rules that were written, not that the rules are legally right. Someone with compliance expertise in each market should write or review those expected behaviours.

## One idea specific to Orkestra

Because each business supplies its own rules, eval cases can be generated from those rules automatically. Every customer then gets a test suite for their own configuration, and a rule change is tested before it goes live. That turns evals from an internal chore into a product feature.

## Where to start

1. Turn the existing eighteen tests into automated cases.
2. Have Claude Code build a simple runner that stores cases and results in Supabase, with a results page.
3. Add the layer 1 code tests.
4. Add repeat runs and the release gates.
5. Expand to about twenty cases per industry, then the market overlays.
6. Add live monitoring once there are real conversations.
