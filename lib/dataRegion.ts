import type { Sql } from "./db.ts";
import { acrossClients } from "./tenant.ts";
import { copyMode } from "./copy.ts";

// Where each client's data is stored (Dec 4, docs/EXPANSION.md Part A step 4; Tomi: segmenting by country includes "where
// data is stored"). The shared platform keeps all its clients' conversations and activity log in one region, recorded once
// by the Orkestra team in the back office (app_meta 'platform_data_region'). A client whose law or regulator requires
// in-country storage gets a dedicated copy hosted in the region recorded for it (`tenants.data_region`); the copy is told its
// region in its settings (ORCHESTRA_COPY_REGION) and reports it back, so the back office can see the two agree. Each
// client's console shows where its data is kept (Account page).

/** Hosting regions a database can be placed in (a dedicated copy's choices, and the shared platform's). */
export const DATA_REGIONS = [
  { id: "eu-frankfurt", name: "European Union (Frankfurt)" },
  { id: "eu-ireland", name: "European Union (Ireland)" },
  { id: "uk-london", name: "United Kingdom (London)" },
  { id: "us-east", name: "United States (East)" },
  { id: "us-west", name: "United States (West)" },
  { id: "ca-central", name: "Canada (Central)" },
  { id: "ae-uae", name: "United Arab Emirates" },
  { id: "ng-lagos", name: "Nigeria (Lagos)" },
  { id: "ke-nairobi", name: "Kenya (Nairobi)" },
  { id: "za-johannesburg", name: "South Africa (Johannesburg)" },
  { id: "za-cape-town", name: "South Africa (Cape Town)" },
] as const;

export const regionName = (id: string | null | undefined): string | null => DATA_REGIONS.find((r) => r.id === id)?.name ?? null;

/** A region id from input, or null when it isn't one of DATA_REGIONS. */
export const cleanRegion = (v: unknown): string | null => (typeof v === "string" && regionName(v.trim()) ? v.trim() : null);

/** The shared platform's region, once recorded (null until then). */
export async function platformRegion(sql: Sql): Promise<string | null> {
  const [r] = await acrossClients(async () => sql<{ value: string }[]>`select value from app_meta where key = 'platform_data_region'`);
  return cleanRegion(r?.value);
}

/** Record the shared platform's region (back office, Owners and Admins). */
export async function savePlatformRegion(sql: Sql, raw: unknown): Promise<{ ok: true; region: string } | { ok: false; error: string }> {
  const region = cleanRegion(raw);
  if (!region) return { ok: false, error: "Choose the region the shared platform's database is in." };
  await acrossClients(async () => { await sql`insert into app_meta (key, value) values ('platform_data_region', ${region}) on conflict (key) do update set value = excluded.value`; });
  return { ok: true, region };
}

export interface DataRegion {
  /** The region id, or null when not recorded yet. */
  region: string | null; name: string | null;
  hosting: "shared" | "dedicated";
}

/** Where one client's conversations and activity log are kept. Inside a dedicated copy: its own settings. */
export async function clientRegion(sql: Sql, client: string): Promise<DataRegion> {
  const copy = copyMode();
  if (copy) return { region: copy.region, name: regionName(copy.region), hosting: "dedicated" };
  const [t] = await acrossClients(async () => sql<{ hosting: string; data_region: string | null }[]>`select hosting, data_region from tenants where id = ${client}`);
  const region = t?.hosting === "dedicated" ? cleanRegion(t.data_region) : await platformRegion(sql);
  return { region, name: regionName(region), hosting: t?.hosting === "dedicated" ? "dedicated" : "shared" };
}
