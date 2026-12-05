// What the API page says when "Sign in with Zoho" comes back (lib/crm/zohoAuth.ts). The callback sends only the code
// in the address (?zoho=…), never free text, so nothing in the address can put words on the page.

export const ZOHO_PROBLEMS = {
  cancelled: "Zoho sign-in was cancelled, so nothing was connected.",
  refused: "Zoho didn't complete the sign-in. Press Connect again.",
  expired: "That sign-in took too long or was started by someone else. Press Connect again.",
  data_centre: "Your Zoho account is in a data centre Orkestra can't connect to yet. Contact Orkestra support.",
  not_ready: "Sign in with Zoho isn't set up on this Orkestra yet. Contact Orkestra support.",
  unreachable: "Couldn't reach Zoho to finish the sign-in. Try again.",
  no_desk: "That Zoho account has no Zoho Desk help desk. Sign in with the account your team uses for Zoho Desk.",
  not_admin: "Zoho Desk didn't let this account read the help desk. Sign in as a Zoho Desk administrator.",
} as const;

export type ZohoProblem = keyof typeof ZOHO_PROBLEMS;
