import { isPartner } from "./commerce/contract.ts";
import type { Sql } from "./db.ts";
import type { BankUser } from "./bank/contract.ts";
import { bank } from "./bank/index.ts";
import { telco } from "./telco/index.ts";
import { insurer } from "./insurance/index.ts";
import { shop } from "./commerce/index.ts";
import { operator } from "./gaming/index.ts";
import { clientPack } from "./packs/index.ts";

// Who the customer is, from the client's own system (Dec 4, docs/EXPANSION.md Part C step 3): the Bank Connector for
// payments and banking, the Telco Connector for telcos and ISPs. Everything that shows or remembers the customer (the
// verified session, Messages, the widget's signed-in arrival) reads them through here, in one shape.

export type Customer = BankUser;

/** The customer with this id, as their institution's system has them, or null. */
export async function customerById(sql: Sql, id: string): Promise<Customer | null> {
  const pack = await clientPack(sql);
  if (pack?.useCase === "telco") {
    const s = await telco(sql).getSubscriber(id);
    // An account owner may ask for changes; a user of a line on someone else's account gets information only.
    return s ? { id: s.id, full_name: s.full_name, first_name: s.first_name, role: s.role === "owner" ? "payment_rights" : "view_only",
      holder_id: s.account_id, holder_name: s.account_name, personal: !s.business, country: s.country } : null;
  }
  if (pack?.useCase === "insurance") {
    const c = await insurer(sql).getCustomer(id);
    // The policyholder may ask for changes; someone covered under another person's or a company's policy gets information only.
    return c ? { id: c.id, full_name: c.full_name, first_name: c.first_name, role: c.role === "holder" ? "payment_rights" : "view_only",
      holder_id: c.holder_id, holder_name: c.holder_name, personal: !c.business, country: c.country } : null;
  }
  if (pack?.useCase === "commerce") {
    const c = await shop(sql).getCustomer(id);
    // A shopper, rider or diner, or a partner (a marketplace seller, a driver, a courier, a restaurant), acts for themselves.
    return c ? { id: c.id, full_name: c.full_name, first_name: c.first_name, role: "payment_rights",
      holder_id: c.id, holder_name: c.store_name ?? c.full_name, personal: !isPartner(c.kind), country: c.country } : null;
  }
  if (pack?.useCase === "gaming") {
    const p = await operator(sql).getPlayer(id);
    // A player acts for themselves.
    return p ? { id: p.id, full_name: p.full_name, first_name: p.first_name, role: "payment_rights", holder_id: p.id, holder_name: p.full_name, personal: true, country: p.country } : null;
  }
  return bank(sql).getUser(id);
}

/** The standard identity check against the client's system: the customer id the answers identify, or null. */
export async function checkCustomer(sql: Sql, a: { full_name: string; date_of_birth: string; registration_number: string; email?: string }): Promise<string | null> {
  const pack = await clientPack(sql);
  if (pack?.useCase === "telco") return (await telco(sql).verifyIdentity({ full_name: a.full_name, date_of_birth: a.date_of_birth, number: a.registration_number })).subscriber_id;
  if (pack?.useCase === "insurance") return (await insurer(sql).verifyIdentity({ full_name: a.full_name, date_of_birth: a.date_of_birth, policy_number: a.registration_number })).customer_id;
  if (pack?.useCase === "gaming") return (await operator(sql).verifyIdentity({ full_name: a.full_name, date_of_birth: a.date_of_birth, account_number: a.registration_number })).player_id;
  if (pack?.useCase === "commerce") return (await shop(sql).verifyIdentity({ full_name: a.full_name, email: a.email ?? "", order_number: a.registration_number })).customer_id;
  return (await bank(sql).verifyIdentity({ full_name: a.full_name, date_of_birth: a.date_of_birth, registration_number: a.registration_number })).user_id;
}
