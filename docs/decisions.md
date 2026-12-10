# Decisions

Newest first.

## Dec 10, 2026: easy onboarding, no company checks for now
Sign-up asks for the company's name, address, country, website and a work email (Tomi: "Lets keep it easy to onboard"), plus
what the company does (it picks Alexis's industry pack), the person's name and a password, which the account needs. Orkestra no
longer asks any company for registration documents, licences, directors or owners (Tomi: "remove the registration documents,
licenses, directors for all categories for now"): a signed-up company goes live without Orkestra's approval. Companies whose
checks were waiting were released; a rejected one stays rejected. The checks stay in the code, switched off
(`CHECKED_USE_CASES` in `lib/companyDocuments.ts`), so they can be turned back on for an industry later.

## Dec 10, 2026: every rule shows as "Sample value"
The Rules screen labels every rule "Sample value", the ones once marked "Sourced" included (Tomi: "relabel as sample value").
No source is named or linked, so the label claimed more than it showed. Alexis still states those answers as the normal
expectation, never a guarantee.

## Dec 10, 2026: Orkestra's scope
Orkestra is no longer scoped to the Nuvion pitch. It is a multi-industry, multi-market product with no single-customer framing.
Replaces the "2-day demo for the Nuvion pitch" scope. Documents still to update: every file in /docs that mentions Nuvion or
Orchestra AI.
Done the same day: every Nuvion and Orchestra AI mention in /docs (Markdown files) and the code is gone, and the seeded rules
keep no source links. Only the original PDFs in `docs/source/` still carry them; they are kept as they were received.
