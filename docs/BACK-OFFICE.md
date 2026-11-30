# The back office (Phase 2 of the shared platform plan)

Decision (Tomi, Dec 1): one shared platform for many clients, with dedicated copies as an enterprise feature (see
`docs/BACKLOG.md`, "Shared platform and back office"). Phase 1, clients on one platform, is built (`docs/MULTI-TENANCY.md`).
Phase 2 is the back office: the Orchestra team's own place to set clients up and watch over them. Previewed and agreed by
Tomi on Dec 1 ("Yes, start step 1"), with the decisions recorded at the end.

## Who uses it, and what it never shows

The Orchestra team, not the banks. It has its own sign-in, separate from the banks' support console (an Orchestra team
account is not an account at any bank, and a bank's account can never open the back office). It shows figures about each
client, never their customers' conversations or details unless the decision below allows it. Every time someone on the
Orchestra team opens a client's page, that is written to an access log.

Roles (one per person):
- **Owner**: everything, and the only role that can make someone an Owner or change an Owner's account.
- **Admin** (was Onboarding; Tomi, Dec 1): every right an Owner has (clients, onboarding, usage and billing, the Orchestra
  team, the access log), except making someone an Owner or changing an Owner's account.
- **Support**: reads figures and issues for every client; changes nothing.
- **Finance**: reads usage and billing.

## Steps (each one tested and pushed on its own; the banks' console works as before throughout)

1. **Sign-in and roles for the Orchestra team** (built Dec 1): `/back-office` (outside the console frame) with its own
   accounts (`ops_users`, roles owner, admin, support, finance; `OPS_PERMISSIONS` in `lib/backoffice/auth.ts`,
   checked by `requireOps` on every back-office route), sessions (`ops_sessions`, cookie `orc_ops_session`, SameSite=Strict,
   4 hours idle or 24 hours), sign-in attempts (5 wrong in 15 minutes lock the email) and the access log (`ops_access_log`).
   The first Owner only by a Demo bank operations admin signed in to the console, and only while there is none. Owners add,
   change, switch off and reset Orchestra team members (temporary passwords, changed at first sign-in; an Owner always
   remains). These tables belong to no client and are closed to the banks' database role; back-office queries run across
   clients. Routes: `/api/back-office/auth`, `/team`, `/team/{id}`, `/log`.
2. **Clients** (built Dec 1): the Clients section of `/back-office` (`lib/backoffice/clients.ts`, `/api/back-office/clients`,
   `/clients/{id}`): every client with its kind, markets, status, Bank Connector (connected, simulated for the demo, or not),
   active team accounts and last customer activity; a page per client (opening it is in the access log); add a client
   (Owners and Admins: name, short name from it, kind, markets, plan, shared or dedicated; it starts in onboarding with
   the standard rule set, `seedClientRules`); edit; pause with a reason (its Alexis stops answering and every message waits
   for its own team, `operations()` in lib/agent.ts; its console shows "Orchestra has paused this institution") and resume
   to the status it had. `/api/status` now reads the signed-in person's institution.
3. **Onboarding** (built Dec 1): on each client's page (`lib/backoffice/onboarding.ts`,
   `/api/back-office/clients/{id}/onboarding`) a checklist worked out from the client's own records: first admin signed in,
   Bank Connector connected with its last check working (the simulated bank counts for the demo), rules reviewed (ticked by
   the Orchestra team, `client_onboarding`, or done when the client changes a rule), team invited (2+ active accounts), a
   channel set up (website chat or support email live, or an API key), a test conversation. Go live needs every item. The
   first-admin invite is a one-use link for a named person, valid 72 hours, shown once to copy (`client_invites` keeps only
   its hash; a new invite cancels the old). `/invite/{token}` (outside the site password and the console frame) lets them
   choose a password: they become the client's first operations admin, signed in to its console. Found on the way and
   fixed: Reset demo is now only for the Demo bank's own staff (`canFor` in lib/auth.ts); another client's admin had it.
4. **Activity and performance** (built Dec 1): `lib/backoffice/activity.ts`, `/api/back-office/activity` and each client's
   page: per client the same figures as its own console Dashboard (`buildDashboard` from its conversations and its own Time
   saved rules, worked out inside the client with `withTenant`, so the database wall applies), conversations this month and
   last, resolved by Alexis and handed to a team, cases open and overdue, time saved, the last 7 days; and the totals for
   every client together. Figures only; viewing the overview is in the access log. (The figures come from each client's
   latest 300 conversations, as the Dashboard's do.)
5. **Issues** (built Dec 1): `lib/backoffice/issues.ts`, `/api/back-office/issues` and each client's page: read from what the
   app already records, inside each client: AI errors in the last 24 hours (5+ is "Act now") and conversations left waiting
   because the AI service was unavailable; the Bank Connector failing its check, or a live client without one; webhook
   deliveries failed for good (7 days) or being retried; paused, Alexis switched off, outage mode; overdue cases (5+ is
   "Act now"); for the platform, the database wall being off. Most serious first ("Act now", "Check", "Note"); figures and
   short descriptions only; viewing them all is in the access log.
6. **Usage and billing** (built Dec 1): `lib/backoffice/billing.ts`, `/api/back-office/billing?month=`: each client's month
   exactly as its own console's Plan and usage page shows it (`billing()` inside the client: its plan from its Rules
   screen, its conversations, its measured AI usage): conversations, resolved and handed off, platform fee, usage, the
   bill, AI cost (or "they pay"), margin; totals per currency, never added across currencies; a month picker. Owners,
   Admins and Finance (Finance sees only this). Viewing it is in the access log.
7. **The access log** (built Dec 1): `lib/backoffice/access.ts`. Each institution's operations admins see what the Orchestra
   team did at their institution on their Team page ("Orchestra team access", console permission `orchestra_access_view`,
   `/api/orchestra-access`). An Owner or Admin reads a customer conversation only after writing a reason (back office permission
   `conversations_open`, Owners and Admins (Tomi, Dec 1: "admins should be able to read conversations"); `/api/back-office/clients/{id}/conversations`): first a list with no content (when,
   channel, category, status), then one conversation with its activity; both are logged with the reason and the
   institution's admins see them.

Phase 2 is complete (Dec 1).

**Pages** (Dec 1, Tomi: "you have all the sections on one page instead of breaking them into separate pages"): the back
office has a menu and one page per section: Overview (`/back-office`: Issues and Activity), Clients (`/back-office/clients`,
each client's page opening beside the list), Usage and billing (`/back-office/billing`), Team (`/back-office/team`) and
Access log (`/back-office/access-log`). `app/back-office/layout.tsx` wraps them in the sign-in and frame
(`BackOfficeShell` in `app/back-office/parts.tsx`, which holds the sections); the menu shows only the pages a role may open,
and a page outside the role goes to the first one it may (Finance: Usage and billing). On a phone the menu is a row of tabs.

Then Phase 3 (dedicated copies reporting their figures here).

## Decisions (Tomi, Dec 1)

1. **Customer conversations:** hidden; an Owner can open one only with a written reason, which is logged and shown to that
   bank's admins.
2. **The first-admin invite:** the back office shows the one-use link to copy and send.
3. **Where it lives:** `/back-office` on the same site, with its own sign-in.
4. **The first Owner** (a build decision, step 1): created only by someone signed in to the console as an operations admin
   of the Demo bank (the Orchestra team's own), and only while the back office has no Owner. A first visitor can't claim it.
5. **The Admin role** (Tomi, Dec 1: "Make the onboarding role admin and have all rights", and only Owners assign Owner
   rights): the Onboarding role is now Admin, with every right except `owners_manage` (making someone an Owner, or changing,
   switching off or resetting an Owner's account). Existing Onboarding accounts became Admins on upgrade.
