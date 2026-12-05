# What to test: a checklist of everything built (Dec 4)

A hands-on checklist for trying the whole product in the browser, area by area. Tick each line when it does what the
line says, and note anything odd next to it. Alexis's own scripted conversations and safety tests are in `docs/TESTS.md`
(section 1 below points to them); this list covers everything else.

Before you start:
- Use the live console (console.orkestra.africa, or the Vercel address) signed in as yourself (an operations admin of the
  Demo bank), and the back office at `/back-office` with your Owner account.
- Press **Reset demo** (top of the console) before section 1, so the sample data is fresh.
- To try other roles: **Team** page → "Let the sample team sign in" gives the six sample accounts (one per role,
  @yourbank.example) one password. Use a private browser window for a second person.
- Emails (password reset, sign-up confirmation, case emails, the support email channel) are only sent once Resend is set
  up (`RESEND_API_KEY`, `ORCHESTRA_NOTIFY_FROM`; the support email also `RESEND_RECEIVING_DOMAIN`). Until then they run in practice mode: recorded, not sent. Lines that need a real email say so.

## 1. Alexis with customers (the pitch tests)

- [ ] All 12 scripted conversations in `docs/TESTS.md` pass, each run twice (sidebar → **Customer app** → pick the named
      person → type the opening message).
- [ ] All 6 safety tests (S1 to S6) pass, each run twice.
- [ ] Tone and screen checks in `docs/TESTS.md` (AI disclosure first, identity check before any account detail, plain
      text, cards with status chips, activity rows appear as each step runs).
- [ ] Ask Alexis something in French or Nigerian Pidgin via the customer app's language picker: she answers in that
      language.
- [ ] Send a photo of a payment card or an ID document: it is removed before it is stored, and the activity shows "image
      removed".
- [ ] Type a password or card number in chat: it is masked in what the team sees.

## 2. Payers of a payment company (checkout payments)

In the customer app, pick a payer (they have no account; they prove a payment with its amount, date and details).
- [ ] Nigeria (Ember and Oak Foods / Okapi Logistics): Alexis finds the payment, checks it on NIBSS, re-sends the
      merchant's notification or explains the refund rules.
- [ ] UK, US, Canada, EU, UAE (CK-90201 to CK-90205): each payment shows its own network (Faster Payments, ACH, Interac,
      SEPA, Aani).
- [ ] Kenya (CK-90206, KES 8,500 by M-Pesa, Acacia Ridge Supplies): the merchant wasn't told; Alexis re-sends the
      notification.
- [ ] South Africa (CK-90207, ZAR 1,450 by EFT, Protea Bay Traders): still on its way; Alexis gives the EFT timeline.
- [ ] Wrong amount or date three times: the payer check stops, and nothing about the payment is shown.
- [ ] A refund above the market's cap (for example over KES 25,000 or ZAR 3,500) goes to the team for approval.

## 3. Messages (the inbox)

- [ ] Every conversation appears live, with category, status, urgency and channel (app, WhatsApp, email, website chat,
      helpdesk).
- [ ] Opening one shows the chat beside "What Alexis is doing" (the activity).
- [ ] **Take over**: Alexis stops answering; your reply reaches the customer, labelled as the team; **Hand back** lets
      Alexis continue.
- [ ] **Draft with Alexis** writes a reply you can edit; nothing is sent until you send it.
- [ ] **Delete data** (operations admin): a preview first; refused while a case is open; afterwards the customer's
      conversations are gone and their activity rows are kept without details.

## 4. Cases (handoffs)

- [ ] A handoff from section 1 (test 2 or 11) appears in Cases with the full summary, urgency and reference.
- [ ] Test 4's recall: **Approve** as a supervisor runs it; the approver shows in the activity. **Decline** asks for a
      reason.
- [ ] **Mark resolved**: Alexis tells the customer next time they write.
- [ ] Cases opens on "My teams"; **Pick up**, **Move team** and **Assign** (supervisors) work.
- [ ] "How cases are handled": switching on automatic assignment gives new cases to the team member with the fewest
      open; overdue cases are raised when their switch is on.
- [ ] Case email switches (urgent, high, normal, overdue): with Resend set up, the routed team gets one email per
      case and kind, with no customer details. (Practice mode: shown on the case as recorded, not sent.)
- [ ] A support agent can't approve; a compliance or management account sees Cases read-only.

## 5. Staff actions

- [ ] From a conversation, a supervisor freezes or unfreezes a card, or starts a recall, for the customer.
- [ ] Above the staff limits, a second supervisor must approve.
- [ ] Where the customer must confirm, they get Yes/Cancel (or a code) in their app.
- [ ] A freeze put on by the bank is never lifted.

## 6. Rules

- [ ] Change a limit as a supervisor: live at once, the "saved" flash shows, and Alexis uses the new value on the next
      message (S6 in `docs/TESTS.md`).
- [ ] Change one as a support agent: it waits for a supervisor's approval; approving makes it live.
- [ ] **History** shows every change; **Restore** puts an earlier value back.
- [ ] Choose a market (Kenya, South Africa, Nigeria, UK…): only that market's rules show; Kenya and South Africa show
      their own values (identity approach, pending-transfer times, refund caps in KES and ZAR).
- [ ] A wrong value is refused in plain words (text in a number, 25:00 as a time).
- [ ] **Upload a policy document**: proposals appear, each with its page and quote, all waiting for approval; a doubled
      or halved number is flagged as big; two different values for one rule show as a conflict to settle.
- [ ] **Select all** approves the ordinary proposals but never the big ones or conflicts.
- [ ] Switch off one "What Alexis can see" item (for example card transactions): Alexis says she can't see it and offers
      the team.
- [ ] Switch Alexis off (Operations): new messages wait for the team; outage mode shows its notice.

## 7. Routing, Team, Dashboard

- [ ] **Routing**: change which team a category goes to (or create a new team); a supervisor's change is live, others
      wait for approval.
- [ ] **Team**: add a person (temporary password shown once; they must choose their own at first sign-in), change a
      role, put them in teams, switch an account off (they are signed out), reset a password.
- [ ] The last operations admin can't be removed or switched off.
- [ ] Supervisors see the Team page read-only.
- [ ] **Dashboard**: conversations, resolved by Alexis, handed off, time and cost saved, cases open and overdue; the
      figures change after section 1.

## 8. Sign-in and accounts

- [ ] Five wrong passwords in 15 minutes pause that email.
- [ ] **Forgot your password?** on the sign-in page: "Check your email" whatever the email; with Resend set up, the
      link arrives, works once within an hour, and signs you in; your other sessions end.
- [ ] A sample (@yourbank.example) account never gets a reset email.
- [ ] **Your account** page: change your password; "Your data is stored in" shows the region (once recorded, section 14).
- [ ] The Demo bank's console shows "Demo bank · sample data"; a real client's console doesn't.

## 9. Channels (API page → Channels)

- [ ] **Website chat**: set a title, colour and your website, make the signing secret, switch it live; `/try-widget`
      shows it on a sample bank website, and a conversation appears in Messages as "Website chat".
- [ ] A signed-in customer arriving with the bank's token is already verified; a bad token is refused.
- [ ] Too many new conversations from one visitor in an hour are refused.
- [ ] **Support email** (needs Resend): the steps receive → DNS records → live; an email to the address becomes a
      conversation; drafts-first mode waits for the team; replies keep the thread.
- [ ] **Your own chat**: `/try-your-chat` plays a customer through the Channel API, showing each request and answer.

## 10. API page (developers)

- [ ] Create an API key (shown once), then revoke it.
- [ ] Add a webhook endpoint; events arrive signed; failed deliveries show.
- [ ] **Bank Connector**: connect a bank's own connector (address and key); its check shows working or the error.
- [ ] Listen mode: an interaction sent to `/api/v1/interactions` appears as a helpdesk conversation with Alexis's
      analysis and no reply.
- [ ] The OpenAPI files open (`/openapi/api-v1.yaml`, `/openapi/bank-connector-v1.yaml`).

## 11. Proactive messages and billing (console)

- [ ] A failure event (for example a failed payout through the Events API) makes Alexis message the customer first,
      except during quiet hours (then it's sent later).
- [ ] **Billing** page: this month's usage, the invoice lines and AI cost, in the client's own currency.

## 12. Back office: sign-in, team, access log

- [ ] Sign in at `/back-office`; a console account can't open it.
- [ ] **Team**: add an Admin, Support or Finance person; each sees only their sections (Finance: Billing; Support: no
      changes).
- [ ] Only an Owner can make or change an Owner.
- [ ] **Owner forgot their password**: only from the console, by a Demo bank operations admin whose email is the Owner's.
- [ ] **Access log**: every page opened and every change is listed with the person's name.

## 13. Back office: clients

- [ ] **Add a client**: name, kind, markets, home country (only from its markets), plan, shared or dedicated. It starts
      in onboarding with the standard rules.
- [ ] Plan Growth with home country Kenya: its Billing rules become KSh 32,500 a month, 1,500 conversations included,
      KSh 25 per extra conversation, KSh 130,000 set-up; its Rules screen History shows "Orkestra price list: Growth, KES".
- [ ] Change its home country to South Africa: prices move to rand (R 4,500 for Growth). An Enterprise plan keeps its
      amounts; only the currency changes.
- [ ] **Onboarding**: the checklist ticks itself from the client's records; **Create the invite link** (works once, 72
      hours); the person who opens it becomes the client's first admin and lands in its console.
- [ ] **Go live** only when every item is done.
- [ ] **Pause** with a reason: the client's Alexis stops answering and its team sees the reason; **Resume** brings it
      back.
- [ ] **Read a conversation** (Owners and Admins) asks for a reason; the client's admins see it on their Team page.
- [ ] **Overview**, **Issues** (AI errors, Bank Connector, webhooks, Alexis off, overdue cases) and **Billing** (each
      client's bill in its own currency, totals per currency, never added together; the price list).

## 14. Back office: where data is stored

- [ ] On **Clients**, record the shared platform's region (Supabase → Project Settings → General shows it); until then
      Issues reminds you.
- [ ] Each client's page shows "Data stored in"; each console's Account page shows the same.
- [ ] A dedicated client: choose its data region; the copy setup guide won't start without one, and gives
      `ORCHESTRA_COPY_REGION`.

## 15. Back office: dedicated copies (only when a real copy is set up)

- [ ] The setup guide: prepare settings (shown once), save the copy's address, **Check**: it answers as a copy and has
      reported; the first-admin invite link appears.
- [ ] The client's figures, issues, checklist and bill come from its hourly report (plus the hosting charge).
- [ ] Its region matches what was recorded (otherwise an issue says so); a copy behind the platform's version shows an
      issue after an hour.
- [ ] Pausing it in the back office pauses its Alexis at its next report.

## 16. Self-serve sign-up (Get started)

- [ ] `/get-started` (also linked from the sign-in page and the landing page): company, market (Kenya, South Africa and
      the others), what the company does, name, work email, password.
- [ ] A gmail.com, yahoo.com or similar address is refused ("Use your work email").
- [ ] A short password or missing field is refused in plain words.
- [ ] After sending: "Check your email". Nothing appears in Clients yet.
- [ ] With Resend set up: the email's link → **Confirm and create my account** → sign-in page says the account is
      ready; sign in with the password chosen. The link works only once.
- [ ] Without Resend: back office → **Clients** → "Sign-ups waiting" shows it ("email not sent"); **Create the
      account** after checking who they are; they can then sign in.
- [ ] Signing up again with an email that already has an account: same "Check your email"; that person is emailed a
      reminder to sign in; no second account.
- [ ] More than 3 sign-ups an hour from one place are refused; the limits and the free-email list can be changed under
      "Sign-up settings".
- [ ] The new client is in onboarding, its home country and currency from the market chosen, "checks waiting" in the
      client list, its use case on its page.
- [ ] Its console shows the "being checked by Orkestra" banner; it can set up rules, team and channels.
- [ ] Before approval: its website chat doesn't open on its website, emails to its support address aren't taken, API
      keys are refused, and **Go live** says the checks must be approved first.
- [ ] Once approved in **Company checks** (section 16c): the banner goes, its channels and keys work, and it can go live
      once its onboarding checklist is done.

## 16b. Company checks (console → Settings → Organisation)

- [ ] Signed in as the new company's admin (section 16), open **Settings → Organisation**: **Company checks** is below the
      summary (only operations admins see it). There is no Company checks item in the sidebar; an old /company link lands here.
- [ ] The documents listed match the market and use case (Kenya payments: incorporation, CR12, KRA PIN, Central Bank
      licence; South Africa online commerce: no licence).
- [ ] Fill in the details and add directors and owners; **Save details**; reload: they are kept.
- [ ] Upload a PDF or photo for each document; a Word file or a file over 4 MB is refused in plain words; open one (it
      opens in a new tab) and remove one.
- [ ] "Still needed" lists what's missing (including owners' shares over 100%); **Send for review** works only when
      nothing is missing, then everything is locked.
- [ ] Back office → the client's page → **Open its company details and documents**: the details and documents show;
      opening a document works; both are in the access log (and on the client's Team page).
- [ ] A second client's admin never sees the first client's documents.

## 16c. Reviewing company checks (back office → Company checks)

- [ ] **Company checks** in the back office's sidebar lists the companies waiting: sent for review first, then drafts, then
      rejected, with what is still missing. Support and Finance accounts don't see it.
- [ ] Click a company, then **Open its company details and documents**: the same form as the client's.
- [ ] **Approve** stays greyed out while anything is missing. **Ask for more** and **Reject** need a note.
- [ ] **Mark as seen elsewhere** on a missing document (say where): it counts as given; **Undo** removes it.
- [ ] **Ask for more**: the client's Company checks page shows the note in an amber box and opens again; they fix it and send
      it again. With Resend set up, its operations admins get an email (else "practice mode").
- [ ] **Reject**: its console banner says Orkestra couldn't approve it and the reason is on its Company checks page;
      everything stays off. **Ask for more** opens it again.
- [ ] **Approve** when nothing is missing: it leaves the queue and its keys and channels work.
- [ ] For a client added in the back office before its checks are sent, an Owner or Admin can fill in the details and
      upload documents on its behalf (shown with their name and "(Orkestra)").
- [ ] Every decision is in the access log with the person's name and note, and in the client's activity log.

## 16d. Use cases (back office → Clients)

- [ ] The Clients list shows each client's use case (banking ones also say Bank, Fintech or Payment company).
- [ ] **Add a client**: choose a use case; Kind appears only for Payments and banking. Add a telco: it shows "Telcos and ISPs".
- [ ] **Edit** a client and change its use case: saved, and the change is in the access log.
- [ ] The Overview's table names each client's use case; a client's console → Account shows its organisation and use case.
- [ ] Open a banking client: **Alexis** says "Payments and banking pack"; a telco says "Telcos and ISPs pack"; a gaming
      client says "Gaming and prediction markets pack". Every use case now has a pack, so no client shows "No Alexis pack
      yet" (the automated tests still check that path).

## 16e. The telco pack (a telco client's console)

Sign in to a telco client's console (its first admin's invite from the back office).
- [ ] **Rules** shows only a telco's categories: Airtime and data, Bills and plans, Network, Home internet and devices,
      SIM and number, plus the shared ones (Limits and approvals, Response targets, Operations, Billing...). No Payouts,
      Cards or Verification. Every telco value is marked Sample.
- [ ] **Limits and approvals** has the airtime and data refund cap per currency (2000 KSh for Kenya) and 2 refunds per
      account in 30 days.
- [ ] **What Alexis can see** has four switches: lines, purchases, bills, line checks.
- [ ] **Routing** lists Airtime and data, Bills and plans, Network and outages, SIM and number, Home internet and
      devices, each with an example, and the teams to pick from.
- [ ] **API** shows a **Telco Connector** tile (not Bank Connector); opening it explains how the telco connects and the
      Download the OpenAPI file button gives `telco-connector-v1.yaml`. The API reference at the bottom has a Telco
      Connector API section.

## 16g. The insurance pack (an insurer's console)

Sign in to the **Demo insurer**'s console (back office → Clients → Demo insurer → create the first admin's invite), or any
client added with the use case Insurance.
- [ ] **Rules** shows an insurer's categories: Policies and documents, Cover questions, Premiums and renewals, Claims, plus
      the shared ones. No Payouts, Cards, Airtime or Network. Every insurance value is marked Sample.
- [ ] **Limits and approvals** has "Claims on one policy in 12 months before the team starts the next one: 3 claims".
- [ ] **What Alexis can see** has four switches: policies, policy documents, premium payments, claims.
- [ ] **Routing** lists Policies and documents (Policy team), Cover questions and Claims (Claims team), Premiums and
      renewals (Billing team).
- [ ] **API** shows an **Insurance Connector** tile; the Download button gives `insurance-connector-v1.yaml`; the API
      reference at the bottom has an Insurance Connector API section.
- [ ] A real (not sample) insurer with no connector: Alexis's insurance tools say it isn't connected.
- [ ] Customer app: the Customer list has a **Demo insurer · policyholders** group (Chidi, Funmi, Tobi, Ngozi). Picking
      one shows their name, date of birth and policy number for the identity check, and insurance quick-taps (an
      accident, a failed premium, a claim, a certificate). Its conversations arrive in the Demo insurer's Messages.
- [ ] The Demo insurer's console says "Demo insurer · sample data"; its Team page has six invented people at
      yourinsurer.example. Reset demo empties its conversations and reloads its records.

## 16h. The online commerce pack (a shop's console)

Sign in to the console of a client added with the use case Online commerce (back office → Clients → Add a client → create
the first admin's invite).
- [ ] **Rules** shows a shop's categories: Orders and delivery, Cancellations, Returns and refunds, Payments, Vouchers,
      Seller payouts, plus the shared ones. No Payouts, Cards, Airtime or Claims. Every shop value is marked Sample.
- [ ] **Limits and approvals** has the return or refund amount Alexis may start without the team, per currency (R5,000 for
      South Africa), and returns or refunds per customer in 30 days.
- [ ] **What Alexis can see** has four switches: orders, returns, vouchers, seller payouts.
- [ ] **Routing** lists Orders and delivery, Returns and refunds, Payments, Vouchers, Seller payouts, each with an example.
- [ ] **API** shows a **Commerce Connector** tile; the Download button gives `commerce-connector-v1.yaml`; the API reference
      at the bottom has a Commerce Connector API section.
- [ ] With no connector: Alexis's shop tools say it isn't connected.
- [ ] **Try your own chat** with a shop: the identity form asks for the full name, the email on the account and an order number.

## 16i. The Demo shop (customer app and its console)

- [ ] Customer app: the Customer list has a **Demo shop · customers** group (Thandi, Pieter, Lerato, and Sipho, a
      marketplace seller). Picking one shows their name, the email on their account and an order (or payout) number for
      the identity check, and shop quick-taps (where is my order, a return, charged twice, a voucher).
- [ ] When Alexis asks who they are, the form asks for the full name, the email on the account and an order number.
- [ ] Its conversations arrive in the Demo shop's Messages (back office → Clients → Demo shop → create the first admin's
      invite to sign in). The console says "Demo shop · sample data"; its Team page has six invented people at
      yourshop.example. Reset demo empties its conversations and reloads its records.

## 16j. The gaming and prediction markets pack (an operator's console)

Sign in to the console of a client added with the use case Gaming and prediction markets (back office → Clients → Add a
client → create the first admin's invite).
- [ ] **Rules** shows an operator's categories: Deposits and withdrawals, Bets, Bonuses, Account and verification,
      Responsible play, plus the shared ones. No Payouts, Cards, Airtime, Claims or Orders. Every gaming value is marked Sample.
- [ ] **Limits and approvals** has the withdrawal amount Alexis may send again without the team, per currency (KSh 50,000 for
      Kenya), and withdrawals sent again per player in 30 days.
- [ ] **Responsible play** has the support line, the longest cooling-off break, the shortest self-exclusion, and the switches
      for lowering a deposit limit and starting a break.
- [ ] **What Alexis can see** has three switches: deposits and withdrawals, bets, bonuses.
- [ ] **Routing** lists Deposits and withdrawals, Bets and settlement, Bonuses, Account and verification, Responsible play,
      each with an example.
- [ ] **API** shows a **Gaming Connector** tile; the Download button gives `gaming-connector-v1.yaml`; the API reference at
      the bottom has a Gaming Connector API section.
- [ ] With no connector: Alexis's gaming tools say it isn't connected.

## 16k. Demo gaming (customer app and its console)

- [ ] Customer app: the Customer list has a **Demo gaming · players** group (Brian, Wanjiru, Kevin, Achieng). Picking one
      shows their name, date of birth and account number for the identity check, and gaming quick-taps (a withdrawal, a
      deposit, a bet, a deposit limit).
- [ ] Back office → Clients lists **Demo gaming** (live, Gaming and prediction markets pack).
- [ ] Its conversations arrive in Demo gaming's Messages (back office → Clients → Demo gaming → create the first admin's
      invite to sign in). The console says "Demo gaming · sample data"; its Team page has six invented people at
      yourgaming.example. Reset demo empties its conversations and reloads its records.
- [ ] Try G1 to G7 and GS1 to GS6 in `docs/TESTS.md` (needs the AI key on the live site).

## 16l. Zoho Desk (API page → Connectors)

- [ ] As an operations or IT admin (Zainab or Dayo in the Demo bank): API page → Connectors lists **Zoho Desk**, **HubSpot** and **Zendesk**.
      Its panel has **Sign in with Zoho** (greyed out with "isn't set up on this Orkestra yet" until Orkestra's Zoho app
      is registered) and **Try a demo instead**.
- [ ] Try a demo → **Send a sample ticket**: David Park's "Transfer to our supplier hasn't arrived" appears in Messages as a
      helpdesk conversation, sorted (Payouts or Transfers, urgency, team). "What Orkestra wrote into the pretend Zoho Desk"
      lists PATCH (priority, team), POST associateTag (the ai-agent tags) and POST comments (an internal note, isPublic
      false). End the demo.
- [ ] Once the Zoho app is registered (see the report): Sign in with Zoho with a Zoho Desk admin account (a free trial of
      Zoho Desk Professional works). You come back to the API page with "Connected to Zoho Desk, and Orkestra added its
      webhook there". In Zoho Desk → Setup → Developer Space → Webhooks there is one called Orkestra.
- [ ] Send an email to that Zoho Desk's support address: within a minute it appears in Orkestra's Messages, and in Zoho
      Desk the ticket gets the ai-agent tags, a priority and an internal comment from Orkestra. A reply the team sends from
      Zoho doesn't create a second conversation.
- [ ] Disconnect: in Zoho Desk the Orkestra webhook is gone, and in Zoho (accounts.zoho.com → Connected apps) Orkestra is
      no longer listed.

## 16m. HubSpot (API page → Connectors)

- [ ] As an operations or IT admin: API page → Connectors → **HubSpot**. Its panel has **Sign in with HubSpot** (greyed out
      with "isn't set up on this Orkestra yet" until Orkestra's HubSpot app is uploaded) and **Try a demo instead**.
- [ ] Try a demo → **Send a sample ticket**: Amara Nwosu's "Airtime not delivered" appears in Messages as a helpdesk
      conversation, sorted. "What Orkestra wrote into the pretend HubSpot" lists PATCH (priority, owner) and POST notes (an
      internal note). End the demo.
- [ ] Once the HubSpot app is uploaded (see the report): Sign in with HubSpot as a Super Admin of a HubSpot account with
      Service Hub (a free developer test account works), choose the account, allow Orkestra. You come back with
      "Connected to HubSpot". There is no webhook address to copy.
- [ ] Create a ticket in HubSpot (Service → Tickets → Create ticket, with a contact and a description): within a minute it
      appears in Orkestra's Messages, and in HubSpot the ticket gets a priority and a note from Orkestra.
- [ ] Disconnect: the API page says how to uninstall Orkestra in HubSpot (Settings → Integrations → Connected apps).

## 16n. Zendesk (API page → Connectors)

- [ ] As an operations or IT admin: API page → Connectors → **Zendesk**. Its panel asks for **Your Zendesk address**
      (yourbank.zendesk.com) and has **Sign in with Zendesk** (greyed out with "isn't set up on this Orkestra yet" until
      Zendesk approves Orkestra's sign-in) and **Try a demo instead**.
- [ ] Try a demo → **Send a sample ticket**: Ada Okafor's "Payment to Lumen Print still not received" appears in Messages,
      sorted. "What Orkestra wrote into the pretend Zendesk" lists PUT (tags, priority, group, an internal comment). End the demo.
- [ ] Once Zendesk has approved Orkestra (see the report): type your Zendesk address and Sign in with Zendesk as a Zendesk
      administrator. You come back with "Connected to Zendesk, and Orkestra added its webhook there". In Zendesk → Admin
      Center → Apps and integrations → Webhooks there is one called Orkestra.
- [ ] Email your Zendesk's support address: within a minute it appears in Messages, and in Zendesk the ticket gets the
      ai-agent tags and an internal note. Reply as the customer: the conversation is updated. A team reply doesn't create anything new.
- [ ] Disconnect: in Zendesk the Orkestra webhook is gone.

## 16o. Sample data for a signed-up company

- [ ] Sign up a new company at /get-started (for example a telco), confirm, sign in. The top of the console says
      "<company> · sample data" with a **Remove sample data** button.
- [ ] Open the customer app from the sidebar: the Customer list starts with "<company> · your sample customers", and the
      first one is picked. Send a message: it appears in **your** console's Messages, not the Demo bank's.
- [ ] Signed out, or signed in as someone else, the customer app doesn't list that company's customers.
- [ ] In the back office, Go live for that company is refused while the sample data is on.
- [ ] Press **Remove sample data** and confirm: the note goes, Messages is empty, the activity log still has the earlier rows.
- [ ] (Instead of the button) Connecting the company's own Connector on the API page removes the sample data by itself.

## 16p. Two-factor sign-in (Settings → Your account and Settings → Team and security)

- [ ] Settings → Your account → **Set up two-factor**: scan the QR code with an authenticator app on your phone, type the 6-digit
      code, **Turn on**. Save the 10 recovery codes shown (they aren't shown again).
- [ ] Sign out and sign in: after your password, "Enter your code". Type the code from the app: you're in.
- [ ] Sign in again and type one of your recovery codes instead: you're in, and Settings → Your account says how many are left.
      The same recovery code doesn't work twice.
- [ ] Settings → Team and security → **Require two-factor sign-in for everyone**. Sign in as someone without it: only Settings → Your account opens
      until they set it up.
- [ ] Settings → Team and security → ··· beside that person → **Reset two-factor**: they're signed out and set it up again.
- [ ] The browser tab shows a different icon in the back office from the console.

## 16f. The Demo telco (customer app and its console)

- [ ] Back office → Clients lists **Demo telco** (live, Telcos and ISPs pack). No "live without a connector" issue for it.
- [ ] To open its console: on its page, **Create the invite link** with your name and an email you don't already use in
      Orkestra (for example yourname+telco@...), open the link, choose a password. The console says "Demo telco · sample
      data" and shows only telco rules and routing. Team lists its sample team (Amina, Kevin, Faith, Joseph, Mercy, Peter).
- [ ] Customer app: the Customer list has a **Demo telco · subscribers** group (Wanjiru, Brian, Grace, David). Pick one:
      the side panel says it's a mobile network's subscriber and shows the identity answers (name, born, mobile number);
      the suggested openers are telco ones.
- [ ] As Brian, write "My home internet is down": Alexis asks for the identity check (the third field asks for the mobile
      or home internet account number), checks for outages, checks the line and offers a router restart. The conversation
      appears in the Demo telco's Messages, not the Demo bank's.
- [ ] Try the telco tests in docs/TESTS.md (T1–T7, TS1–TS6).
- [ ] **Reset demo** (from the Demo bank's console) also empties the Demo telco's conversations and reloads its records.

## 17. Landing page and legal pages

- [ ] www.orkestra.africa opens; Contact Sales and Get started work; orkestra.africa redirects to www.
- [ ] Terms and Privacy open; Privacy says where data is kept and that dedicated copies can be in-country.

## 18. Site safety

- [ ] With the site password on, every console page asks for it, except: sign-in pages' links from emails (reset,
      invite, sign-up confirmation), Get started, the website chat, the customer's secure form and the APIs.
- [ ] One client's team never sees another client's conversations, cases, rules or keys (sign in as the new client from
      section 16 and check Messages, Cases and Rules show only its own).

## 16q. Settings (one home for account, organisation, team and notifications)

- [ ] The sidebar has **Settings** (gear icon) under the main screens. It opens on **Your account**: name, email, role,
      change password, two-factor.
- [ ] **Organisation**: name, use case, home country, markets, status, where your data is stored, plan link; for a signed-up
      company with sample data, **Remove sample data**.
- [ ] **Team and security** (operations and IT admins; supervisors read-only): add people, roles, teams, the two-factor switch.
- [ ] **Notifications**: the four case email switches (no longer on the Cases screen); a change is in the Rules history.
- [ ] Old links still work: `/account` opens Settings → Your account, `/team` opens Team and security.
- [ ] Top right, your organisation's initials and name open a menu: Settings, your name and role (opens Your account),
      Sign out. Click outside it or press Escape to close it. The sidebar no longer has Settings or your name.

## 16r. Developers in the sidebar

- [ ] Under **Developers** in the sidebar: **API** (API keys and the API reference), **Connectors** (your Bank Connector or
      your use case's connector, and helpdesks), **Channels** (support email, website chat, your own chat), **Webhooks**.
- [ ] Each opens its own page with the first item's settings shown beside the list; no tabs across the top.
- [ ] Signing in with Zoho Desk, HubSpot or Zendesk brings you back to Connectors.

## 16s. Resources (Developers → Resources)

- [ ] Developers → **Resources** explains each piece: your connector, helpdesks, website chat, support email, your own chat,
      API keys, the Events API (banks and payment companies only) and webhooks. Each says what it is, who sets it up and the steps.
- [ ] The connector is your use case's (a telco sees the Telco Connector, a bank the Bank Connector).
- [ ] Each **Open …** button goes to its setting; **Download the contract** downloads the OpenAPI file.

## 16t. Company checks as part of registration

- [ ] Get started shows 3 steps: Your account, Confirm your email, Your company.
- [ ] After the confirm link, signing in opens **Tell us about your company** (step 3), not the console.
- [ ] A count and bar ("1 of 6 given") and each item marked Given, Missing or Seen by Orkestra, with the status
      (Not sent yet, With Orkestra, More needed, Approved). The count moves when you save details or upload a document.
- [ ] **Finish later** opens the console; the purple note says "Finish registering your company. N of M given" with
      **Continue registration**.
- [ ] After sending for review, an orange bar under the header on every console page says **Your submission is under
      review**, with **View more** opening Settings → Organisation, scrolled to Company checks (no button there). It goes once approved;
      if Orkestra asks for more, the purple note comes back.
- [ ] No Company checks in the sidebar for anyone; Settings → Organisation gives its status (and, for a signed-up company,
      the checks themselves).

## 16u. API reference (Developers → API)

- [ ] Open **API reference**: the endpoints are /conversations, /conversations/{id}/messages, /conversations/{id},
      /conversations/{id}/team-replies and /interactions, plus /events for a payments or banking client only.
- [ ] Webhook events include interaction.analyzed; customer.notified shows only for payments and banking.

## Not yet built (don't test)

- Single sign-on.
