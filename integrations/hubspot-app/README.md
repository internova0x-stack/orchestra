# Orkestra's HubSpot app

The app HubSpot's admins sign in to from Orkestra's API page ("Sign in with HubSpot", `lib/crm/hubspotAuth.ts`). It is
a project on HubSpot's developer platform (version 2026.03), uploaded with the HubSpot CLI:

- `src/app/app-hsmeta.json`: OAuth, the redirect address on the console, and the scopes. The scopes must match
  `HUBSPOT_SCOPES` in `lib/crm/hubspotAuth.ts` (a test checks).
- `src/app/webhooks/webhooks-hsmeta.json`: new tickets (`object.creation` for tickets) sent to
  `/api/v1/hubspot/events`, signed with the app's client secret.

Upload (needs Node.js 22 or later and a HubSpot developer account):

```bash
npm install -g @hubspot/cli
```

```bash
hs account auth
```

```bash
cd integrations/hubspot-app && hs project upload
```

Then in HubSpot: Development → Projects → orkestra → the app → Auth: copy the Client ID and Client secret into Vercel as
`HUBSPOT_CLIENT_ID` and `HUBSPOT_CLIENT_SECRET`. Until the app is listed in HubSpot's Marketplace, it can be installed in
up to 25 HubSpot accounts.
