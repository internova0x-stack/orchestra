# Dedicated copies (Phase 3 of the shared platform plan) — PREVIEW, not yet agreed

Decision (Tomi, Dec 1): one shared platform for most clients, with a dedicated copy per client as an enterprise feature
(see `docs/BACKLOG.md`, "Shared platform and back office"). Phases 1 (clients on one platform) and 2 (the back office)
are built. Phase 3 lets an enterprise client have its own copy of Orchestra: its own app, database and web address,
with nobody else's records in it, while the Orchestra team still watches over it from the back office. Nothing here is
built yet.

## What a dedicated copy is

- The same Orchestra code, deployed separately: its own Vercel project, its own Supabase database, its own address (for
  example support.northbank.com).
- One institution only: its console, its customer app and its APIs. No Demo bank, no simulated bank, no back office in
  it (the back office stays on the shared platform).
- It sends the back office its **figures only** (activity, issues, usage and billing, its version), signed with a secret
  only that copy and the back office know. The back office never reads a dedicated copy's conversations: there is no
  "read a conversation" for those clients.

## Steps (each tested and pushed on its own; the shared platform works as before throughout)

1. **Copy mode**: settings that turn a deployment into one institution's copy (`ORCHESTRA_COPY=1` and its institution's
   details): the Demo bank, the simulated bank, Reset demo and the back office are off; first-time setup creates that
   institution and its first operations admin through the same one-use invite.
2. **Reporting to the back office**: in the back office, adding a client as "dedicated" gives it a copy id and a signing
   secret (shown once). The copy sends its figures every hour to a signed address on the shared platform; a report that
   is late, unsigned or from an unknown copy is refused and noted.
3. **Dedicated clients in the back office**: shown beside shared ones in Clients, Activity, Issues and Usage and billing,
   from their latest report, with "last heard from" and an issue when a copy hasn't reported for 2 hours. Pause, resume
   and go live send an instruction the copy picks up with its next report.
4. **Setting up a copy**: a page in the back office that walks through it step by step for a named client (create the
   Supabase project, create the Vercel project from this repository, paste the settings it shows, add the address), with
   a check at the end that the new copy answers and has reported.
5. **Updates**: how a copy gets new versions (see decision 2), with each copy's version shown in the back office.

## Decisions for Tomi before building

1. **Where copies run.** Recommended: in Orchestra's own Vercel and Supabase accounts, one project per client (we set it
   up and run it). Alternative: in the client's own cloud account (they run it; slower to set up, and we need their
   team for every change).
2. **How a copy gets updates.** Recommended: automatically, with every release of the shared platform (each copy follows
   the `main` branch). Alternative: only when Orchestra (or the client) approves a release for that copy.
3. **Billing for a copy.** Recommended: the same plan rules as shared clients, plus a fixed monthly hosting charge set per
   client. Alternative: the same as shared clients, with no extra charge.
