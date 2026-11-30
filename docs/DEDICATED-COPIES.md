# Dedicated copies (Phase 3 of the shared platform plan)

Decision (Tomi, Dec 1): one shared platform for most clients, with a dedicated copy per client as an enterprise feature
(see `docs/BACKLOG.md`, "Shared platform and back office"). Phases 1 (clients on one platform) and 2 (the back office)
are built. Phase 3 lets an enterprise client have its own copy of Orchestra: its own app, database and web address,
with nobody else's records in it, while the Orchestra team still watches over it from the back office. Previewed and
agreed by Tomi on Dec 1 ("Yes, start step 1"), with the decisions at the end.

## What a dedicated copy is

- The same Orchestra code, deployed separately: its own Vercel project, its own Supabase database, its own address (for
  example support.northbank.com).
- One institution only: its console and its APIs and channels. No Demo bank, no simulated bank, no customer test app,
  no back office in it (the back office stays on the shared platform).
- It sends the back office its **figures only** (activity, issues, usage and billing, its version), signed with a secret
  only that copy and the back office know. The back office never reads a dedicated copy's conversations: there is no
  "read a conversation" for those clients.

## Steps (each tested and pushed on its own; the shared platform works as before throughout)

1. **Copy mode** (built Dec 1): `lib/copy.ts`. Settings `ORCHESTRA_COPY=1`, `ORCHESTRA_COPY_ID`, `_NAME`, `_MARKETS`, and for
   the first admin `ORCHESTRA_COPY_INVITE` (a secret of 20+ characters), `_ADMIN_NAME`, `_ADMIN_EMAIL`. Every request
   belongs to the copy's institution (`homeTenant()` in lib/tenant.ts). First start (and any start whose copy settings
   changed, `copy_setup` in app_meta) creates the institution (hosting dedicated, onboarding), the standard rule set and
   the first-admin invite (72 hours, the same `/invite/{secret}`) while it has no operations admin; never the Demo bank's
   data. Off in a copy: Reset demo, the back office, the console's open first-time setup, the simulated bank and its
   reference API, the customer test app and the demo testing routes (`notInCopy()`, 404); the console hides the Customer
   app link (`/api/status` says `copy`). The Bank Connector must be the institution's own.
2. **Reporting to the back office** (built Dec 1): on a dedicated client's page, Owners and Admins make the copy secret
   (`lib/backoffice/copies.ts`, `ops_copies`, sealed; a new one replaces the old at once), shown once with the settings to
   paste into the copy (`ORCHESTRA_BACK_OFFICE_URL`, `ORCHESTRA_COPY_SECRET`). The copy (`lib/copyReport.ts`) builds its
   figures (activity, issues, usage and billing, version: the same functions the back office uses) and sends them to
   `POST /api/v1/copies/report` (headers `Orchestra-Copy`, `Orchestra-Signature: t=…,v1=…` as webhooks), at most once an
   hour as it is used (`maybeReport` from `ensureSeeded`, after the response), and whenever a timer calls
   `GET /api/copy/report` with `Authorization: Bearer <CRON_SECRET>` (a Vercel cron job can, on a plan that allows hourly
   ones; not in vercel.json, which the shared platform shares). Unsigned, wrongly signed, older than 5 minutes, unknown
   or not dedicated: refused, and noted on the copy. The client's page shows the last report, version and last refusal.
3. **Dedicated clients in the back office** (built Dec 1): a dedicated client's Clients row, Overview figures and issues,
   page (activity, onboarding checklist) and Usage and billing come from its copy's latest report (`latestReport` in
   lib/backoffice/copies.ts; reports now also carry the client's team, Bank Connector, last activity and checklist), each
   showing when it arrived. Issues: copy not connected (no secret), not reported yet, or no report for 2 hours ("Act now"
   when live). Usage and billing: the copy's bill for that month plus its monthly hosting charge (`tenants.hosting_fee`, set
   in Edit, dedicated clients only); a month with no report shows the hosting charge only. The report's answer carries the
   status the back office holds (`instructions`), which the copy applies (`applyInstructions` in lib/copyReport.ts, noted in
   its activity log): pause, resume and go live reach it with its next report (within the hour as it is used). Go live uses
   the reported checklist. The first-admin invite and reading conversations aren't offered for a dedicated client (they
   live in the copy); "Rules reviewed" is done when their team changes a rule in their copy.
4. **Setting up a copy** (built Dec 1): "Set up its copy" on a dedicated client's page (`lib/backoffice/copySetup.ts`,
   `/api/back-office/clients/{id}/copy-setup`), five steps: (1) its Supabase project and the Transaction pooler string;
   (2) its Vercel project from this repository; (3) its settings: `DATABASE_URL` and `ANTHROPIC_API_KEY` pasted by hand (the
   back office never holds them), the rest prepared here for a named first admin (copy id, name, markets, the admin, a
   one-use invite, the back office's address, a new copy secret, a `CREDENTIALS_KEY`), shown once as one block to paste,
   then Deploy; (4) its address (public https only); (5) "Check the copy": it must answer at its address as a dedicated
   copy (`/api/status`) and have reported; then the first admin's invite link is shown to send (kept sealed until then; not
   offered once its report says the first admin has signed in). Every step is in the access log.
5. **Updates** (built Dec 1; Phase 3 complete): each copy's Vercel project follows `main` (production branch left as `main`,
   said in the setup guide), so every release of the shared platform reaches every copy by itself. The back office knows
   the platform's version (`platformVersion` in lib/backoffice/copies.ts: the deployed commit, and since when, in
   `app_meta`) and shows it beside each copy's reported version (Clients page and the client's page: "up to date" or
   "behind the platform"). A copy still reporting an older version more than an hour after the platform moved
   (`copyBehind`, `UPDATE_GRACE_MS`) raises a warning issue: its automatic update may have failed (check the copy's
   deployments in Vercel). Not judged when the platform runs locally.

## Decisions (Tomi, Dec 1)

1. **Where copies run:** in Orchestra's own Vercel and Supabase accounts, one project per client; we set up and run it.
2. **Updates:** automatically, with every release of the shared platform (each copy follows `main`).
3. **Billing:** the same plan rules as shared clients, plus a fixed monthly hosting charge set per client.
