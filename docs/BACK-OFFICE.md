# The back office (Phase 2 of the shared platform plan) — PREVIEW, not yet agreed

Decision (Tomi, Dec 1): one shared platform for many clients, with dedicated copies as an enterprise feature (see
`docs/BACKLOG.md`, "Shared platform and back office"). Phase 1, clients on one platform, is built (`docs/MULTI-TENANCY.md`).
Phase 2 is the back office: the Orchestra team's own place to set clients up and watch over them. Each phase is previewed
and agreed before it is built; this is the preview. Nothing here is built yet.

## Who uses it, and what it never shows

The Orchestra team, not the banks. It has its own sign-in, separate from the banks' support console (an Orchestra team
account is not an account at any bank, and a bank's account can never open the back office). It shows figures about each
client, never their customers' conversations or details unless the decision below allows it. Every time someone on the
Orchestra team opens a client's page, that is written to an access log.

Roles (one per person):
- **Owner**: everything, including adding Orchestra team members.
- **Onboarding**: adds clients, works their onboarding, sends the first-admin invite.
- **Support**: reads figures and issues for every client; changes nothing.
- **Finance**: reads usage and billing.

## Steps (each one tested and pushed on its own; the banks' console works as before throughout)

1. **Sign-in and roles for the Orchestra team**: `/back-office` with its own accounts, sessions and password rules (the
   same strength as the console's), the first Owner set up the same way the console's first admin was, the access log
   from the start.
2. **Clients**: the list of clients (name, kind, markets, plan, shared or dedicated, status: onboarding, listening, live,
   paused) and a page per client; add a client; pause or resume one (a paused client's Alexis stops answering and its
   console shows why).
3. **Onboarding**: a checklist per client worked out from what it has done (Bank Connector connected and checked, rules
   reviewed, team invited, a channel connected, a test conversation, go live), and the first-admin invite: a one-use link,
   valid for 72 hours, that lets the bank's first operations admin choose their password. Their rules start from the
   standard rule set.
4. **Activity and performance**: per client and for everyone together, by day and month: conversations, resolved by
   Alexis, handed to the team, cases waiting and overdue, the time Alexis saved (the same figures the console's dashboard
   uses).
5. **Issues**: what needs the Orchestra team's attention, per client: AI service errors, Bank Connector checks failing,
   webhooks failing, outage mode or Alexis switched off, cases overdue, the database wall off.
6. **Usage and billing**: each client's monthly bill and AI cost (the console's Plan and usage, for every client side by
   side), with totals.
7. **The access log**: who on the Orchestra team opened what, when; the client's own operations admins can see the
   entries about their institution.

Then Phase 3 (dedicated copies reporting their figures here).

## Decisions for Tomi before building

1. **Customer conversations in the back office.** Recommended: hidden; an Owner can open one only with a written reason,
   which is logged and shown to that bank's admins. Alternative: never shown at all (figures only).
2. **The first-admin invite.** Recommended: the back office shows the one-use link to copy and send yourself (works today).
   Alternative: Orchestra emails it (needs the email service set up with a real address first).
3. **Where it lives.** Recommended: `/back-office` on the same site, with its own sign-in. Alternative: its own address
   (for example back-office.yourdomain.com), which needs a domain set up in Vercel.
