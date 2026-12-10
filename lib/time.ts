import { AsyncLocalStorage } from "node:async_hooks";

// Business-day arithmetic and dates in the customer's local time (Dec 9, Tomi: "go ahead": Alexis was told Lagos time
// for every client, an hour out for Nairobi). A customer turn runs inside `withZone` with the zone of the customer's
// country (`zoneOf`); everything else (seeding, the console, tests) keeps Lagos time, the demo's calendar.
// Business days and hours come from the rules table; these helpers take them as arguments.

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export const DEFAULT_ZONE = "Africa/Lagos";

/** A representative time zone per market or country (a country code, a country's name, or a market's). */
const ZONES: Record<string, string> = {
  NG: "Africa/Lagos", NIGERIA: "Africa/Lagos",
  KE: "Africa/Nairobi", KENYA: "Africa/Nairobi",
  ZA: "Africa/Johannesburg", "SOUTH AFRICA": "Africa/Johannesburg", RSA: "Africa/Johannesburg",
  AE: "Asia/Dubai", UAE: "Asia/Dubai", "UNITED ARAB EMIRATES": "Asia/Dubai", DUBAI: "Asia/Dubai", "ABU DHABI": "Asia/Dubai",
  UK: "Europe/London", GB: "Europe/London", "UNITED KINGDOM": "Europe/London",
  US: "America/New_York", "UNITED STATES": "America/New_York",
  CA: "America/Toronto", CANADA: "America/Toronto",
  EU: "Europe/Paris", "EUROPEAN UNION": "Europe/Paris",
  IRELAND: "Europe/Dublin", IE: "Europe/Dublin", PORTUGAL: "Europe/Lisbon", PT: "Europe/Lisbon",
  GREECE: "Europe/Athens", GR: "Europe/Athens", FINLAND: "Europe/Helsinki", FI: "Europe/Helsinki",
  BULGARIA: "Europe/Sofia", BG: "Europe/Sofia", ROMANIA: "Europe/Bucharest", RO: "Europe/Bucharest",
  CYPRUS: "Asia/Nicosia", CY: "Asia/Nicosia", ESTONIA: "Europe/Tallinn", EE: "Europe/Tallinn",
  LATVIA: "Europe/Riga", LV: "Europe/Riga", LITHUANIA: "Europe/Vilnius", LT: "Europe/Vilnius",
};

/**
 * Countries with more than one time zone (Dec 10, Tomi: "time zones next"): the customer's own zone, from their browser or
 * the client's app, is used when it is one of their country's; otherwise the representative zone above.
 */
const COUNTRY_ZONES: Record<string, string[]> = {
  "America/New_York": [
    "America/New_York", "America/Detroit", "America/Kentucky/Louisville", "America/Kentucky/Monticello", "America/Indiana/Indianapolis",
    "America/Indiana/Vincennes", "America/Indiana/Winamac", "America/Indiana/Marengo", "America/Indiana/Petersburg", "America/Indiana/Vevay",
    "America/Chicago", "America/Indiana/Tell_City", "America/Indiana/Knox", "America/Menominee", "America/North_Dakota/Center",
    "America/North_Dakota/New_Salem", "America/North_Dakota/Beulah", "America/Denver", "America/Boise", "America/Phoenix",
    "America/Los_Angeles", "America/Anchorage", "America/Juneau", "America/Sitka", "America/Metlakatla", "America/Yakutat", "America/Nome",
    "America/Adak", "Pacific/Honolulu", "America/Puerto_Rico",
  ],
  "America/Toronto": [
    "America/Toronto", "America/St_Johns", "America/Halifax", "America/Glace_Bay", "America/Moncton", "America/Goose_Bay", "America/Iqaluit",
    "America/Winnipeg", "America/Rankin_Inlet", "America/Resolute", "America/Regina", "America/Swift_Current", "America/Edmonton",
    "America/Cambridge_Bay", "America/Inuvik", "America/Vancouver", "America/Whitehorse", "America/Dawson", "America/Dawson_Creek",
    "America/Fort_Nelson", "America/Creston", "America/Atikokan", "America/Blanc-Sablon",
  ],
};
/** Old names browsers still report for the same zones. */
const ZONE_ALIASES: Record<string, string> = {
  "US/Eastern": "America/New_York", "US/Central": "America/Chicago", "US/Mountain": "America/Denver", "US/Arizona": "America/Phoenix",
  "US/Pacific": "America/Los_Angeles", "US/Alaska": "America/Anchorage", "US/Hawaii": "Pacific/Honolulu", "America/Indianapolis": "America/Indiana/Indianapolis",
  "America/Louisville": "America/Kentucky/Louisville", "Canada/Eastern": "America/Toronto", "Canada/Central": "America/Winnipeg",
  "Canada/Mountain": "America/Edmonton", "Canada/Pacific": "America/Vancouver", "Canada/Atlantic": "America/Halifax",
  "Canada/Newfoundland": "America/St_Johns", "America/Montreal": "America/Toronto",
};

/** A time zone name as given by a browser or an app, if it is a real one (`America/Chicago`); null otherwise. */
export function cleanZone(zone: unknown): string | null {
  if (typeof zone !== "string" || !zone.trim() || zone.length > 60) return null;
  const z = ZONE_ALIASES[zone.trim()] ?? zone.trim();
  try {
    return new Intl.DateTimeFormat("en-GB", { timeZone: z }).resolvedOptions().timeZone;
  } catch {
    return null;
  }
}

/** The customer's time zone: their own when it lies in their country (the USA and Canada have several), else the country's. */
export function zoneIn(country: string | null | undefined, own: string | null | undefined): string {
  const base = zoneOf(country);
  const z = cleanZone(own);
  return z && COUNTRY_ZONES[base]?.includes(z) ? z : base;
}

/** The time zone for a country or market; Lagos when it isn't known. Other EU countries share Central European time. */
export function zoneOf(country: string | null | undefined): string {
  return ZONES[(country ?? "").trim().toUpperCase()] ?? DEFAULT_ZONE;
}

/** "Nairobi" for Africa/Nairobi. */
export const zoneCity = (zone: string) => zone.split("/").pop()!.replace(/_/g, " ");

const zoneStore = new AsyncLocalStorage<{ zone: string }>();

/** Run `fn` with dates and business days in `zone`. `setZone` inside changes it for the rest of the run. */
export function withZone<T>(zone: string, fn: () => T): T {
  return zoneStore.run({ zone }, fn);
}
/** Change the zone of the current run (once the customer is identified and their country is known). */
export function setZone(zone: string) {
  const s = zoneStore.getStore();
  if (s) s.zone = zone;
}
export const currentZone = () => zoneStore.getStore()?.zone ?? DEFAULT_ZONE;

const formatters = new Map<string, Intl.DateTimeFormat>();
/** The zone's offset from UTC at instant t, in milliseconds (daylight saving included). */
function offsetAt(zone: string, t: number): number {
  let f = formatters.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-GB", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" });
    formatters.set(zone, f);
  }
  const p: Record<string, number> = {};
  for (const x of f.formatToParts(new Date(t))) if (x.type !== "literal") p[x.type] = Number(x.value);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
  return asUtc - Math.floor(t / 60_000) * 60_000;
}

export interface BusinessHours {
  /** ISO weekdays that are working days, 1 = Monday ... 7 = Sunday. */
  days: number[];
  /** Opening and closing time in minutes after midnight, local time. */
  open: number;
  close: number;
}

export const DEFAULT_HOURS: BusinessHours = { days: [1, 2, 3, 4, 5], open: 9 * 60, close: 17 * 60 };

/** Local wall-clock parts for a UTC instant. */
export function local(d: Date) {
  const l = new Date(d.getTime() + offsetAt(currentZone(), d.getTime()));
  const dow = l.getUTCDay() === 0 ? 7 : l.getUTCDay();
  return {
    y: l.getUTCFullYear(),
    m: l.getUTCMonth(),
    d: l.getUTCDate(),
    dow,
    minutes: l.getUTCHours() * 60 + l.getUTCMinutes(),
  };
}

/** UTC instant for a local date and minute of day. */
export function fromLocal(y: number, m: number, d: number, minutes = 0): Date {
  const wall = Date.UTC(y, m, d) + minutes * 60_000;
  const zone = currentZone();
  // The offset at the guessed instant, then once more at the corrected one (a daylight-saving change in between).
  const first = wall - offsetAt(zone, wall);
  return new Date(wall - offsetAt(zone, first));
}

function isWorkday(d: Date, h: BusinessHours) {
  return h.days.includes(local(d).dow);
}

/** Start of the local day containing d. */
function dayStart(d: Date): Date {
  const p = local(d);
  return fromLocal(p.y, p.m, p.d);
}

/** Business days between two instants, fractional: each working day counts 1 for its whole 24 hours. */
export function businessDaysBetween(from: Date, to: Date, h: BusinessHours = DEFAULT_HOURS): number {
  if (to <= from) return 0;
  let total = 0;
  let cursor = from;
  while (cursor < to) {
    const next = new Date(dayStart(cursor).getTime() + DAY);
    const end = next < to ? next : to;
    if (isWorkday(cursor, h)) total += (end.getTime() - cursor.getTime()) / DAY;
    cursor = end;
  }
  return total;
}

/** The instant `days` whole business days after `from` (same local time of day, skipping non-working days). */
export function addBusinessDays(from: Date, days: number, h: BusinessHours = DEFAULT_HOURS): Date {
  let d = new Date(from);
  let left = days;
  while (left > 0) {
    d = new Date(d.getTime() + DAY);
    if (isWorkday(d, h)) left--;
  }
  return d;
}

/** The instant `days` business days before `to` (fractional days allowed, e.g. 2.5). */
export function subtractBusinessDays(to: Date, days: number, h: BusinessHours = DEFAULT_HOURS): Date {
  let left = days;
  let cursor = to;
  // Walk back day by day, spending only working time.
  while (left > 1e-9) {
    const start = dayStart(new Date(cursor.getTime() - 1));
    const span = (cursor.getTime() - start.getTime()) / DAY;
    if (isWorkday(start, h)) {
      if (span >= left) return new Date(cursor.getTime() - left * DAY);
      left -= span;
    }
    cursor = start;
  }
  return cursor;
}

/** The most recent date (before today) falling on ISO weekday `dow`, at a given local minute. */
export function lastWeekday(now: Date, dow: number, minutes: number): Date {
  const p = local(now);
  let back = (p.dow - dow + 7) % 7;
  if (back === 0) back = 7;
  return fromLocal(p.y, p.m, p.d - back, minutes);
}

/** Add working time (in hours) during business hours, e.g. a 4-business-hour response target. */
export function addBusinessHours(from: Date, hours: number, h: BusinessHours = DEFAULT_HOURS): Date {
  let left = hours * 60;
  let t = from;
  for (let guard = 0; guard < 400; guard++) {
    const p = local(t);
    if (h.days.includes(p.dow) && p.minutes < h.close) {
      const startMin = Math.max(p.minutes, h.open);
      const avail = h.close - startMin;
      if (avail >= left) return fromLocal(p.y, p.m, p.d, startMin + left);
      left -= avail;
    }
    t = fromLocal(p.y, p.m, p.d + 1, 0);
  }
  return t;
}

/** Is `t` inside business hours? */
export function inBusinessHours(t: Date, h: BusinessHours = DEFAULT_HOURS): boolean {
  const p = local(t);
  return h.days.includes(p.dow) && p.minutes >= h.open && p.minutes < h.close;
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DAYS = ["", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

/** "Monday 23 November 2026" */
export function longDate(d: Date): string {
  const p = local(d);
  return `${DAYS[p.dow]} ${p.d} ${MONTHS[p.m]} ${p.y}`;
}

/** "23 November 2026, 14:05" (local time: the customer's zone in a turn, else Lagos) */
export function dateTime(d: Date): string {
  const p = local(d);
  const hh = String(Math.floor(p.minutes / 60)).padStart(2, "0");
  const mm = String(p.minutes % 60).padStart(2, "0");
  return `${p.d} ${MONTHS[p.m]} ${p.y}, ${hh}:${mm}`;
}

/** "23 November 2026" */
export function dayMonthYear(d: Date): string {
  const p = local(d);
  return `${p.d} ${MONTHS[p.m]} ${p.y}`;
}

/** Parse "Monday to Friday" (or a comma list) into ISO weekdays. */
export function parseDays(s: string): number[] {
  const names = DAYS.map((n) => n.toLowerCase());
  const t = s.toLowerCase();
  const range = t.match(/(\w+day)\s+to\s+(\w+day)/);
  if (range) {
    const a = names.indexOf(range[1]);
    const b = names.indexOf(range[2]);
    if (a > 0 && b > 0) {
      const out: number[] = [];
      for (let i = a; ; i = (i % 7) + 1) {
        out.push(i);
        if (i === b) break;
      }
      return out;
    }
  }
  const list = names.map((n, i) => (n && t.includes(n) ? i : 0)).filter(Boolean);
  return list.length ? list : DEFAULT_HOURS.days;
}

/** Parse "09:00" into minutes after midnight. */
export function parseClock(s: string, fallback: number): number {
  const m = s.match(/(\d{1,2})[:.](\d{2})/);
  return m ? Number(m[1]) * 60 + Number(m[2]) : fallback;
}
