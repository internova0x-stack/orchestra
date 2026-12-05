// What the API page says when "Sign in with Zoho" or "Sign in with HubSpot" comes back (lib/crm/zohoAuth.ts,
// lib/crm/hubspotAuth.ts). The callback sends only a code in the address (?zoho=… or ?hubspot=…), never free text, so
// nothing in the address can put words on the page.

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

export const HUBSPOT_PROBLEMS = {
  cancelled: "HubSpot sign-in was cancelled, so nothing was connected.",
  refused: "HubSpot didn't complete the sign-in. Press Connect again.",
  expired: "That sign-in took too long or was started by someone else. Press Connect again.",
  not_ready: "Sign in with HubSpot isn't set up on this Orkestra yet. Contact Orkestra support.",
  unreachable: "Couldn't reach HubSpot to finish the sign-in. Try again.",
  elsewhere: "That HubSpot account is already connected to another organisation on Orkestra. Contact Orkestra support.",
  no_tickets: "HubSpot didn't let Orkestra read tickets in that account. Sign in as a Super Admin, in an account with Service Hub tickets.",
} as const;

export type HubSpotProblem = keyof typeof HUBSPOT_PROBLEMS;
