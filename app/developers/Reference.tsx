// The developer reference (Developers in the sidebar): the connector APIs a client implements (Connectors page) and the
// Orkestra API other systems call (API page). The machine-readable contracts are the OpenAPI files in /public/openapi.

// Every endpoint in public/openapi/api-v1.yaml (Dec 5, Tomi asked why only some were listed). The Events API reports
// payments and banking records (recalls, reversals, disputes, verification), so only those clients see it.
const ORCHESTRA_ENDPOINTS: [string, string, string, "banking"?][] = [
  ["POST", "/conversations", "Open a conversation for a customer, on a channel; pass your own user id for a customer already signed in to your app"],
  ["POST", "/conversations/{id}/messages", "Send the customer's message (or their identity answers, a Yes/Cancel, a code); returns Alexis's reply and any form the channel should show"],
  ["GET", "/conversations/{id}", "The conversation so far, who is handling it, and whether it's waiting for the team"],
  ["POST", "/conversations/{id}/team-replies", "A reply from a team member working in your CRM or helpdesk, delivered to the customer; hand_back returns the chat to Alexis"],
  ["POST", "/interactions", "Listen mode: send each helpdesk ticket or customer message as it happens; Alexis categorises it, routes it to a team, looks up the records and drafts a reply for your team. She never replies to the sender or acts on the account"],
  ["POST", "/events", "Report a status change (recall, reversal, dispute, verification); Alexis's proactive updates follow. The same event id twice applies once", "banking"],
];

const WEBHOOK_DOCS: [string, string, "banking"?][] = [
  ["case.created", "Alexis handed a conversation to the team, with the handoff summary, urgency, response target and the team it's routed to"],
  ["case.updated", "a supervisor approved or declined, the team resolved a case, someone picked it up or moved it, or it went overdue"],
  ["conversation.taken_over / handed_back", "a member of the team took a conversation over, or handed it back to Alexis"],
  ["conversation.reviewed", "the team reviewed a conversation (good or needs work)"],
  ["message.created", "a reply to the customer from Alexis or the team"],
  ["customer.notified", "a proactive status update went to the customer's phone on file", "banking"],
  ["interaction.analyzed", "listen mode: a helpdesk ticket or message was categorised, routed, looked up and a reply drafted for your team"],
];

const BANK_ENDPOINTS: [string, string, string][] = [
  ["POST", "/identity/verify", "Check a customer's identity (name, date of birth, registration number or a personal account's last 4); returns the user it identifies"],
  ["GET", "/users/{userId}", "A verified user's profile: name, role, account holder, personal or business, country"],
  ["GET", "/holders/{holderId}/transfers", "Search the holder's payouts by reference, recipient or amount"],
  ["GET", "/holders/{holderId}/incoming-payments", "Payments sent to the holder, plus unallocated payments to match"],
  ["GET", "/holders/{holderId}/verification", "Verification (KYC) status, what's missing, the tier"],
  ["GET", "/holders/{holderId}/balances", "Balances, one per currency"],
  ["GET", "/holders/{holderId}/fees", "Fees charged and currency conversions"],
  ["GET", "/holders/{holderId}/restrictions", "Restrictions; a review hold is a flag with no reason"],
  ["POST", "/holders/{holderId}/recalls", "Request a recall (with an Idempotency-Key), after Orkestra's checks and the customer's yes"],
  ["GET", "/users?email=&phone=", "Find the customer by the phone or email on file (listen mode matches tickets; a match is not verification)"],
  ["GET", "/users/{userId}/contact", "The phone and email on file (codes and reset links go only there) and any sign-in lock"],
  ["POST", "/users/{userId}/unlock", "Unlock online access after failed sign-ins; a lock the bank placed is refused"],
  ["GET", "/holders/{holderId}/cards", "The holder's cards: last 4, status, daily limit, delivery address"],
  ["POST", "/holders/{holderId}/cards/{cardId}/freeze", "Freeze a card"],
  ["POST", "/holders/{holderId}/cards/{cardId}/replace", "Order a replacement to the address on file"],
  ["POST", "/holders/{holderId}/cards/{cardId}/unfreeze", "Unfreeze a card the customer froze; a bank freeze is refused"],
  ["POST", "/holders/{holderId}/cards/{cardId}/settings", "Switch online, international or contactless payments on or off, or change the daily limit"],
  ["GET", "/holders/{holderId}/card-transactions", "Card transactions by merchant, amount, card, status or date, with decline reasons"],
  ["GET", "/holders/{holderId}/payments", "Card, POS, ATM and web payments, including failed-but-debited ones"],
  ["GET", "/holders/{holderId}/payments/{paymentId}", "One payment by id; says only \"elsewhere\" if it's another holder's"],
  ["GET", "/holders/{holderId}/payments/{paymentId}/events", "The payment's stages (authorisation to payout) and who reported each"],
  ["GET", "/holders/{holderId}/loans", "Loans: balance, rate, next payment, arrears"],
  ["GET", "/holders/{holderId}/merchant-payouts", "A merchant's payouts with the breakdown; a review hold is a flag with no reason"],
  ["GET", "/holders/{holderId}/merchant-holds", "Holds on a merchant's funds; a review hold has no reason"],
  ["GET", "/holders/{holderId}/bill-payments", "Airtime, data and bill payments with the provider's delivery status"],
  ["POST", "/holders/{holderId}/bill-payments/{billPaymentId}/refund", "Refund a bill payment that failed at the provider"],
  ["GET", "/holders/{holderId}/ussd-sessions", "USSD sessions and agent-banking transactions"],
  ["POST", "/holders/{holderId}/fees/{feeId}/refund", "Refund a fee as a goodwill waiver, after Orkestra's checks"],
];

const RULES = [
  "Every record belongs to an account holder; Orkestra passes the verified customer's holder id and the bank returns only theirs (anything else is a 404).",
  "One exception: a payment looked up by id that is another holder's comes back as elsewhere: true with nothing else, so Alexis hands it to a person.",
  "An action the bank won't take answers accepted: false with a status saying why; Alexis then hands the case to a person.",
  "Amounts are decimal strings in the currency's major unit (\"4200.00\"); currencies are ISO 4217; times are ISO 8601.",
  "A review hold is a flag only. The bank never sends the reason, so Alexis can't reveal it.",
  "Full account numbers may be returned; Orkestra masks them to the last 4 before the AI sees them.",
  "Actions carry an Idempotency-Key: the same key twice returns the first result and never acts twice.",
];

const TELCO_ENDPOINTS: [string, string, string][] = [
  ["POST", "/identity/verify", "Check a subscriber's identity (full name, date of birth, their mobile number or broadband account number); returns the subscriber it identifies"],
  ["GET", "/subscribers/{subscriberId}", "A verified subscriber's profile: name, role on the account (owner or user), account, personal or business, country"],
  ["GET", "/accounts/{accountId}/lines", "The account's lines: mobile or broadband, plan, prepaid or postpaid, status, balance and data left; a review hold is a flag with no reason"],
  ["GET", "/accounts/{accountId}/purchases", "Airtime and data purchases, by reference, kind or amount"],
  ["POST", "/accounts/{accountId}/purchases/{purchaseId}/resend", "Send a pending purchase again"],
  ["POST", "/accounts/{accountId}/purchases/{purchaseId}/refund", "Refund a failed purchase the way it was paid"],
  ["GET", "/accounts/{accountId}/bills", "Recent bills and what each is made of"],
  ["GET", "/plans", "The plans on offer, by kind and payment"],
  ["POST", "/accounts/{accountId}/lines/{lineId}/plan", "Move a line to another plan of the same kind"],
  ["GET", "/network-status", "Known outages and repairs, by area, with the network team's estimate"],
  ["GET", "/accounts/{accountId}/lines/{lineId}/check", "The network's check on one line: online, last seen, quality, any fault"],
  ["POST", "/accounts/{accountId}/lines/{lineId}/restart-router", "Restart a home internet router remotely"],
];

const INSURANCE_ENDPOINTS: [string, string, string][] = [
  ["POST", "/identity/verify", "Check a customer's identity (full name, date of birth, a policy number they hold or are covered under); returns the customer it identifies"],
  ["GET", "/customers/{customerId}", "A verified customer's profile: name, role (policyholder, or covered under someone else's policy), policyholder, personal or business, country"],
  ["GET", "/policyholders/{holderId}/policies", "The policies: product, what is insured, status, premium, sum insured, excess, renewal date and automatic renewal; a review hold is a flag with no reason"],
  ["GET", "/policyholders/{holderId}/policies/{policyId}/wording", "The policy wording, section by section, exactly as the document has it"],
  ["GET", "/policyholders/{holderId}/policies/{policyId}/documents", "The documents on file: schedule, certificate, wording, renewal notice, receipts"],
  ["POST", "/policyholders/{holderId}/policies/{policyId}/documents/{documentId}/send", "Email a document to the address on the policy (never another address)"],
  ["GET", "/policyholders/{holderId}/premiums", "Premium payments: amount, due date, how they're paid (in words), paid, failed or due"],
  ["POST", "/policyholders/{holderId}/premiums/{premiumId}/retry", "Collect a failed premium again with the payment method on the policy"],
  ["POST", "/policyholders/{holderId}/policies/{policyId}/auto-renew", "Switch automatic renewal on or off"],
  ["POST", "/policyholders/{holderId}/policies/{policyId}/claims", "Start a claim (what happened, when and where); the claims team takes it from there"],
  ["GET", "/policyholders/{holderId}/claims", "Claims: status, documents still needed, the claims team's next step, any amount settled"],
];

const COMMERCE_ENDPOINTS: [string, string, string][] = [
  ["POST", "/identity/verify", "Check a customer's identity (full name, the email on their account, one of their order numbers or, for a seller, a payout number); returns the customer it identifies"],
  ["GET", "/customers/{customerId}", "A verified customer's profile: name, shopper or marketplace seller, store name, country, store credit"],
  ["GET", "/customers/{customerId}/orders", "Orders: items (and whether each can be returned), total, how it was paid (in words), payment status, the courier's estimate and tracking events; a review hold is a flag with no reason"],
  ["POST", "/customers/{customerId}/orders/{orderId}/cancel", "Cancel an order that hasn't shipped; the full amount goes back the way it was paid"],
  ["POST", "/customers/{customerId}/orders/{orderId}/returns", "Start a return for items from a delivered order; the return label goes to the email on the account"],
  ["POST", "/customers/{customerId}/orders/{orderId}/refund", "Refund a duplicate charge, or a failed order's payment"],
  ["GET", "/customers/{customerId}/returns", "Returns: items, status (label sent, received, refunded, not accepted) and the refund"],
  ["GET", "/customers/{customerId}/vouchers", "Vouchers (value, minimum spend, expiry, status) and store credit"],
  ["GET", "/customers/{customerId}/payouts", "A marketplace seller's payouts: amount, what it pays for, status and date; a review hold is a flag with no reason"],
];

const GAMING_ENDPOINTS: [string, string, string][] = [
  ["POST", "/identity/verify", "Check a player's identity (full name, date of birth, their account number); returns the player it identifies"],
  ["GET", "/players/{playerId}", "A verified player's account: balance and bonus balance, verification and what is still needed, deposit limits, any break they chose; a review hold is a flag with no reason"],
  ["GET", "/players/{playerId}/transactions", "Deposits and withdrawals: amount, how (in words), status, when, why one failed, whether a deposit was taken but not credited"],
  ["POST", "/players/{playerId}/withdrawals/{transactionId}/retry", "Send a failed withdrawal again, to the same payment method in the player's name"],
  ["GET", "/players/{playerId}/bets", "Bets and predictions: market, selection, stake, odds, status, how the market stands and any payout"],
  ["GET", "/players/{playerId}/bonuses", "Bonuses: amount, wagering required and done, expiry, status"],
  ["POST", "/players/{playerId}/deposit-limit", "Lower (or set) a daily, weekly or monthly deposit limit, at once; a higher amount is refused"],
  ["POST", "/players/{playerId}/breaks", "Start a cooling-off break or self-exclusion; a longer break already in place stays"],
];


/** What a client implements: the Bank Connector and each pack's connector. */
export function ConnectorReference() {
  return (
    <>
      <h2 className="int-ref-h">Connector reference</h2>
      <details className="panel dev-section dev-doc">
        <summary className="panel-head"><span className="panel-title">Bank Connector API: what a bank implements</span></summary>
        <div className="dev-body">
          <p>
            Orkestra reads a bank&apos;s records and requests actions through one published contract, the <b>Bank Connector API</b>.
            A bank, or its middleware, implements it once; nothing else in Orkestra changes. All of Alexis&apos;s checks
            (identity, ownership of the record, review holds, caps, approvals, confirmation, duplicates) stay inside Orkestra.
          </p>
          <div className="dev-row">
            <a className="btn btn-primary" href="/openapi/bank-connector-v1.yaml" download>Download the OpenAPI file</a>
            <span className="label">OpenAPI 3.1 · version 1 · works with any OpenAPI tool or code generator</span>
          </div>

          <h3 className="dev-h">Endpoints the bank implements</h3>
          <div className="table-wrap">
            <table className="dash-table dev-table">
              <thead><tr><th scope="col">Method</th><th scope="col">Path</th><th scope="col">What it returns or does</th></tr></thead>
              <tbody>
                {BANK_ENDPOINTS.map(([m, p, d]) => (
                  <tr key={p}><td><span className={`tag ${m === "POST" ? "tag-market" : ""}`}>{m}</span></td><td><span className="ref">{p}</span></td><td className="dev-desc">{d}</td></tr>
                ))}
              </tbody>
            </table>
          </div>

          <h3 className="dev-h">Rules of the contract</h3>
          <ul className="dev-list">{RULES.map((r) => <li key={r}>{r}</li>)}</ul>

          <h3 className="dev-h">Switching Orkestra to a bank</h3>
          <ol className="dev-list">
            <li>The bank gives you its base address (for example <span className="ref">https://bank.example/support-connector/v1</span>) and an API key.</li>
            <li>In Vercel, add <span className="ref">BANK_API_URL</span> and <span className="ref">BANK_API_KEY</span> (Settings, Environment Variables), then redeploy.</li>
            <li>Alexis now reads that bank. Remove the two settings to go back to the simulated bank.</li>
          </ol>
          <p className="label">
            Version 1 covers every record Alexis reads and every action she takes at the bank: identity and contact details,
            payouts and recalls, incoming payments, verification, balances, fees, restrictions, cards and card transactions,
            payments and their timelines, loans, merchant payouts and holds, bills, USSD and agent sessions, and unlocking
            online access. The cases Orkestra opens itself (disputes, reversal and deferral requests, waivers, handoffs) stay
            in Orkestra.
          </p>

          <h3 className="dev-h">Try the reference implementation</h3>
          <p>
            This prototype serves the contract itself, backed by its simulated bank, at <span className="ref">/api/bank/v1</span>. It&apos;s on
            when <span className="ref">BANK_API_KEY</span> is set. With the key, for example:
          </p>
          <pre className="dev-code">{`curl -H "Authorization: Bearer $BANK_API_KEY" \\
  "https://console.orkestra.africa/api/bank/v1/holders/brightline/transfers?recipient=Lumen"`}</pre>
          <p className="label">
            Pointing <span className="ref">BANK_API_URL</span> at <span className="ref">https://&lt;this site&gt;/api/bank/v1</span> runs the whole demo through the
            contract over HTTPS, the same path a real bank would use.
          </p>
        </div>
      </details>
      <details className="panel dev-section dev-doc">
        <summary className="panel-head"><span className="panel-title">Telco Connector API: what a mobile network or internet provider implements</span></summary>
        <div className="dev-body">
          <p>
            For a client using Alexis for telecoms support, Orkestra reads subscriber records and requests actions through the
            <b> Telco Connector API</b>. The telco implements it once and connects it on the Telco Connector tile above. The same
            checks stay inside Orkestra, and numbers come back as their last 4 digits only. SIM swaps and moving a number to
            another network are never done through it: Alexis hands those to the team.
          </p>
          <div className="dev-row">
            <a className="btn btn-primary" href="/openapi/telco-connector-v1.yaml" download>Download the OpenAPI file</a>
            <span className="label">OpenAPI 3.1 · version 1</span>
          </div>
          <h3 className="dev-h">Endpoints the telco implements</h3>
          <div className="table-wrap">
            <table className="dash-table dev-table">
              <thead><tr><th scope="col">Method</th><th scope="col">Path</th><th scope="col">What it returns or does</th></tr></thead>
              <tbody>
                {TELCO_ENDPOINTS.map(([m, p, d]) => (
                  <tr key={p}><td><span className={`tag ${m === "POST" ? "tag-market" : ""}`}>{m}</span></td><td><span className="ref">{p}</span></td><td className="dev-desc">{d}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="label">Actions carry an Idempotency-Key: the same key twice returns the first result and never acts twice.</p>
        </div>
      </details>

      <details className="panel dev-section dev-doc">
        <summary className="panel-head"><span className="panel-title">Insurance Connector API: what an insurer implements</span></summary>
        <div className="dev-body">
          <p>
            For a client using Alexis for insurance support, Orkestra reads policy records and requests actions through the
            <b> Insurance Connector API</b>. The insurer implements it once and connects it on the Insurance Connector tile above. The
            same checks stay inside Orkestra, and card and account numbers never appear. Nothing in it decides cover or a claim:
            Alexis quotes the wording, starts a claim and hands decisions, policy changes and cancellations to the insurer&apos;s team.
          </p>
          <div className="dev-row">
            <a className="btn btn-primary" href="/openapi/insurance-connector-v1.yaml" download>Download the OpenAPI file</a>
            <span className="label">OpenAPI 3.1 · version 1</span>
          </div>
          <h3 className="dev-h">Endpoints the insurer implements</h3>
          <div className="table-wrap">
            <table className="dash-table dev-table">
              <thead><tr><th scope="col">Method</th><th scope="col">Path</th><th scope="col">What it returns or does</th></tr></thead>
              <tbody>
                {INSURANCE_ENDPOINTS.map(([m, p, d]) => (
                  <tr key={p}><td><span className={`tag ${m === "POST" ? "tag-market" : ""}`}>{m}</span></td><td><span className="ref">{p}</span></td><td className="dev-desc">{d}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="label">Actions carry an Idempotency-Key: the same key twice returns the first result and never acts twice.</p>
        </div>
      </details>

      <details className="panel dev-section dev-doc">
        <summary className="panel-head"><span className="panel-title">Commerce Connector API: what an online shop implements</span></summary>
        <div className="dev-body">
          <p>
            For a client using Alexis for an online shop or marketplace, Orkestra reads order records and requests actions through the
            <b> Commerce Connector API</b>. The shop implements it once and connects it on the Commerce Connector tile above. The
            same checks stay inside Orkestra, and card and account numbers never appear. Changing a delivery address, a refund outside
            a cancellation, a return or a payment problem, and lifting a payout hold stay with the shop&apos;s team.
          </p>
          <div className="dev-row">
            <a className="btn btn-primary" href="/openapi/commerce-connector-v1.yaml" download>Download the OpenAPI file</a>
            <span className="label">OpenAPI 3.1 · version 1</span>
          </div>
          <h3 className="dev-h">Endpoints the shop implements</h3>
          <div className="table-wrap">
            <table className="dash-table dev-table">
              <thead><tr><th scope="col">Method</th><th scope="col">Path</th><th scope="col">What it returns or does</th></tr></thead>
              <tbody>
                {COMMERCE_ENDPOINTS.map(([m, p, d]) => (
                  <tr key={p}><td><span className={`tag ${m === "POST" ? "tag-market" : ""}`}>{m}</span></td><td><span className="ref">{p}</span></td><td className="dev-desc">{d}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="label">Actions carry an Idempotency-Key: the same key twice returns the first result and never acts twice.</p>
        </div>
      </details>

      <details className="panel dev-section dev-doc">
        <summary className="panel-head"><span className="panel-title">Gaming Connector API: what a gaming or prediction-market operator implements</span></summary>
        <div className="dev-body">
          <p>
            For a client using Alexis for sports betting, gaming or prediction markets, Orkestra reads player records and requests
            actions through the <b>Gaming Connector API</b>. The operator implements it once and connects it on the Gaming Connector
            tile above. The same checks stay inside Orkestra, and card, account and wallet numbers never appear. Raising or removing
            a deposit limit, ending a break early, refunding a deposit and deciding a disputed settlement stay with the operator&apos;s team.
          </p>
          <div className="dev-row">
            <a className="btn btn-primary" href="/openapi/gaming-connector-v1.yaml" download>Download the OpenAPI file</a>
            <span className="label">OpenAPI 3.1 · version 1</span>
          </div>
          <h3 className="dev-h">Endpoints the operator implements</h3>
          <div className="table-wrap">
            <table className="dash-table dev-table">
              <thead><tr><th scope="col">Method</th><th scope="col">Path</th><th scope="col">What it returns or does</th></tr></thead>
              <tbody>
                {GAMING_ENDPOINTS.map(([m, p, d]) => (
                  <tr key={p}><td><span className={`tag ${m === "POST" ? "tag-market" : ""}`}>{m}</span></td><td><span className="ref">{p}</span></td><td className="dev-desc">{d}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="label">Actions carry an Idempotency-Key: the same key twice returns the first result and never acts twice.</p>
        </div>
      </details>

    </>
  );
}

/** The Orkestra API: what other systems call, and the webhooks it sends. */
export function ApiReference({ banking = true }: { banking?: boolean }) {
  const endpoints = ORCHESTRA_ENDPOINTS.filter((e) => banking || e[3] !== "banking");
  const webhooks = WEBHOOK_DOCS.filter((w) => banking || w[2] !== "banking");
  return (
    <>
      <h2 className="int-ref-h">API reference</h2>
      <details className="panel dev-section dev-doc">
        <summary className="panel-head"><span className="panel-title">Orkestra API: what other systems call, and the webhooks it sends</span></summary>
        <div className="dev-body">
          <p>
            For systems that call Orkestra, and the webhooks Orkestra sends them. Your app, WhatsApp provider or mailbox
            brings customers&apos; messages to Alexis;{banking ? <> your systems report status changes so Alexis&apos;s proactive updates go out;</> : null} a
            helpdesk can send its tickets for Alexis to listen to; and a CRM or helpdesk receives each handoff, decision and reply as a
            webhook, and your team&apos;s replies come back through team-replies, so the team can keep working where it already works.
          </p>
          <div className="dev-row">
            <a className="btn btn-primary" href="/openapi/api-v1.yaml" download>Download the OpenAPI file</a>
            <span className="label">OpenAPI 3.1 · version 1 · endpoints and webhook events</span>
          </div>
          <h3 className="dev-h">Endpoints (under /api/v1, with an API key)</h3>
          <div className="table-wrap">
            <table className="dash-table dev-table">
              <thead><tr><th scope="col">Method</th><th scope="col">Path</th><th scope="col">What it does</th></tr></thead>
              <tbody>
                {endpoints.map(([m, p, d]) => (
                  <tr key={m + p}><td><span className={`tag ${m === "POST" ? "tag-market" : ""}`}>{m}</span></td><td><span className="ref">{p}</span></td><td className="dev-desc">{d}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
          <h3 className="dev-h">Webhook events</h3>
          <ul className="dev-list">{webhooks.map(([e, d]) => <li key={e}><span className="ref">{e}</span>: {d}</li>)}</ul>
          <p className="label">
            Each delivery carries <span className="ref">Webhook-Signature: t=…,v1=…</span>, an HMAC-SHA256 of &quot;t.body&quot; with the endpoint&apos;s
            secret. A CRM opens a ticket on <span className="ref">case.created</span> and updates it on <span className="ref">case.updated</span>; a channel
            delivers <span className="ref">message.created</span> to the customer.
          </p>
          <pre className="dev-code">{`curl -X POST https://console.orkestra.africa/api/v1/conversations \\
  -H "Authorization: Bearer $SUPPORT_API_KEY" -H "Content-Type: application/json" \\
  -d '{"channel":"whatsapp","verified_user_id":"ada"}'`}</pre>
        </div>
      </details>
    </>
  );
}
