// What the API page says when "Sign in with Zoho", "Sign in with HubSpot" or "Sign in with Zendesk" comes back (lib/crm/zohoAuth.ts,
// lib/crm/hubspotAuth.ts, lib/crm/zendeskAuth.ts). The callback sends only a code in the address (?zoho=…, ?hubspot=…, ?zendesk=…), never free text, so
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

export const ZENDESK_PROBLEMS = {
  cancelled: "Zendesk sign-in was cancelled, so nothing was connected.",
  refused: "Zendesk didn't complete the sign-in. Press Connect again.",
  expired: "That sign-in took too long or was started by someone else. Press Connect again.",
  address: "That doesn't look like a Zendesk address. Type the first part of it, for example yourbank for yourbank.zendesk.com.",
  not_ready: "Sign in with Zendesk isn't set up on this Orkestra yet. Contact Orkestra support.",
  unreachable: "Couldn't reach Zendesk to finish the sign-in. Try again.",
  not_admin: "Sign in as a Zendesk administrator: Orkestra adds its webhook and works for the whole help desk.",
  elsewhere: "That Zendesk account is already connected to another organisation on Orkestra. Contact Orkestra support.",
} as const;

export type ZendeskProblem = keyof typeof ZENDESK_PROBLEMS;
