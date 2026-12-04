// A dedicated copy (docs/DEDICATED-COPIES.md, step 1): one institution's own deployment of Orkestra. Settings in
// Vercel:
//   ORCHESTRA_COPY=1                 this deployment is a dedicated copy
//   ORCHESTRA_COPY_ID=north-bank     the institution's short name (as in the back office)
//   ORCHESTRA_COPY_NAME=North Bank   its name
//   ORCHESTRA_COPY_MARKETS=UK,EU     its markets (optional)
//   ORCHESTRA_COPY_REGION=ng-lagos   where its database is hosted (lib/dataRegion.ts; reported to the back office)
//   ORCHESTRA_COPY_INVITE=…          the first-admin invite's secret (from the back office's setup guide; optional once
//                                    the first admin has signed in), with ORCHESTRA_COPY_ADMIN_NAME and _EMAIL
//   ORCHESTRA_BACK_OFFICE_URL=…      the shared platform's address, and ORCHESTRA_COPY_SECRET=ocs_… (from the client's page
//                                    in the back office): the copy reports its figures there (lib/copyReport.ts)
// In a copy: that institution is the only one; there is no Demo bank, simulated bank, Reset demo, customer test app or
// back office; its first operations admin arrives through the one-use invite link (/invite/{secret}).
// Read fresh on every call (tests switch it on and off).

export interface CopySettings {
  id: string; name: string; markets: string[];
  /** Where its database is hosted (a DATA_REGIONS id), or null when the setting is missing. */
  region: string | null;
  invite: { token: string; name: string; email: string } | null;
}

const ID = /^[a-z0-9][a-z0-9-]{1,39}$/;

/** Where a copy reports, when both settings are there. */
export function copyReporting(): { url: string; secret: string } | null {
  if (!isCopy()) return null;
  const url = (process.env.ORCHESTRA_BACK_OFFICE_URL ?? "").trim().replace(/\/+$/, "");
  const secret = (process.env.ORCHESTRA_COPY_SECRET ?? "").trim();
  if (!/^https?:\/\/[^\s/]+/.test(url) || !secret.startsWith("ocs_")) return null;
  return { url, secret };
}

export function copyMode(): CopySettings | null {
  if (process.env.ORCHESTRA_COPY !== "1") return null;
  const id = (process.env.ORCHESTRA_COPY_ID ?? "").trim().toLowerCase();
  if (!ID.test(id) || id === "demo") throw new Error("ORCHESTRA_COPY_ID must be the institution's short name (letters, numbers and dashes; not demo)");
  const name = (process.env.ORCHESTRA_COPY_NAME ?? "").trim().slice(0, 80) || id;
  const markets = (process.env.ORCHESTRA_COPY_MARKETS ?? "").split(",").map((m) => m.trim().toUpperCase()).filter(Boolean);
  const token = (process.env.ORCHESTRA_COPY_INVITE ?? "").trim();
  const email = (process.env.ORCHESTRA_COPY_ADMIN_EMAIL ?? "").trim().toLowerCase();
  const admin = (process.env.ORCHESTRA_COPY_ADMIN_NAME ?? "").trim().slice(0, 80);
  const region = (process.env.ORCHESTRA_COPY_REGION ?? "").trim().toLowerCase() || null;
  return { id, name, markets, region, invite: token.length >= 20 && email && admin ? { token, name: admin, email } : null };
}

export const isCopy = () => process.env.ORCHESTRA_COPY === "1";

/** The response for something a dedicated copy doesn't have (the back office, Reset demo, the simulated bank's API…). */
export const notInCopy = () => Response.json({ error: "not_in_copy", message: "This is a dedicated copy: that isn't part of it." }, { status: 404 });
