// Sample records that match a signed-up company's market (Dec 9, Tomi: "yes match the sample"). Each pack's sample records
// were written for one country (the telco and gaming records for Kenya, the insurer's for Nigeria, the shop's for South
// Africa). A company that signs up in another market gets the same people, records and situations, with names, places,
// phone numbers, payment methods and money of its own market. The record numbers and every situation stay the same (a
// refund under the cap stays under it, one above it stays above it), so the tools and the tests behave alike.
//
// Money is turned into the market's currency by the ratio of the pack's own per-currency caps (rules
// gam_withdrawal_cap_*, telco_refund_cap_*, com_refund_cap_*, at their seeded values), so each amount sits in the same place
// against the cap; the insurer has no currency caps, so its amounts follow what cover costs in each market. Canada and
// the UAE have no caps of their own in these packs yet, so their records are in US dollars. All sample values; every
// person is invented.

import type { Market } from "./rules.ts";

// "rides" and "food" are the online commerce kit's ride-hailing and food delivery lines (Dec 10): their records were written
// for Lagos and Nairobi, and their amounts keep their place against the kit's shared refund caps.
export type SamplePack = "telco" | "insurance" | "commerce" | "gaming" | "rides" | "food";

/** The market each pack's records were written for. */
export const BASE_MARKET: Record<SamplePack, Market> = { telco: "KE", insurance: "NG", commerce: "ZA", gaming: "KE", rides: "NG", food: "KE" };

const CURRENCY: Record<Market, string> = { NG: "NGN", KE: "KES", ZA: "ZAR", US: "USD", UK: "GBP", EU: "EUR", CA: "USD", AE: "USD" };
const SYMBOL: Record<string, string> = { NGN: "₦", KES: "KSh ", ZAR: "R", USD: "$", GBP: "£", EUR: "€" };

/** The seeded caps (the packs' rules) that the amounts keep their place against. */
const CAPS: Record<Exclude<SamplePack, "insurance" | "rides" | "food">, Record<string, number>> = {
  gaming: { KES: 50000, NGN: 500000, ZAR: 7000, USD: 400, GBP: 300, EUR: 350 },
  telco: { KES: 2000, NGN: 20000, ZAR: 300, USD: 20, GBP: 15, EUR: 20 },
  commerce: { ZAR: 5000, NGN: 250000, KES: 40000, USD: 300, GBP: 250, EUR: 300 },
};
/** The insurer's amounts (written in naira) per market: what cover costs there, not the exchange rate, so a UK motor premium
 *  looks like one (sample values). */
const INSURANCE_FACTOR: Record<string, number> = { NGN: 1, KES: 0.25, ZAR: 0.04, GBP: 0.002, EUR: 0.0023, USD: 0.0025 };

interface Person { first: string; last: string }
interface Place {
  /** Two women and two men, a partner and a child (who share the first woman's surname). */
  women: [Person, Person]; men: [Person, Person]; partner: string; child: string;
  /** A city, four of its neighbourhoods, its industrial area, a second city, a road between them. */
  city: string; areas: [string, string, string, string]; industrial: string; second: string; road: string;
  /** A small business, a logistics company, a street address, a private hospital. */
  business: string; logistics: string; address: string; hospital: string;
  /** How people pay from their phone, the ID card, two local football derbies, the national side and a neighbour. */
  wallet: string; transfer: string; idCard: string; derby1: [string, string]; derby2: [string, string]; nation: string; rival: string;
  /** Seven first names for drivers and couriers, six streets, a dish of rice, a flatbread and a side salad (rides and food). */
  helpers: [string, string, string, string, string, string, string]; streets: [string, string, string, string, string, string];
  rice: string; bread: string; salad: string;
  /** An e164 mobile number from the last digits of a base number. */
  phone: (digits: string) => string;
}

const P = (first: string, last: string): Person => ({ first, last });

const PLACES: Record<Market, Place> = {
  KE: {
    women: [P("Wanjiru", "Kamau"), P("Grace", "Njeri")], men: [P("Brian", "Otieno"), P("David", "Mwangi")], partner: "Kevin", child: "Akinyi",
    city: "Nairobi", areas: ["Westlands", "Kilimani", "Lavington", "Karen"], industrial: "Industrial Area", second: "Mombasa", road: "Nairobi-Nakuru highway",
    business: "Amani Supplies Ltd", logistics: "Tana Logistics Ltd", address: "12 Riverside Drive, Westlands", hospital: "Nairobi Hospital",
    wallet: "M-Pesa", transfer: "bank transfer", idCard: "national ID card", derby1: ["Gor Mahia", "AFC Leopards"], derby2: ["Tusker", "Bandari"], nation: "Kenya", rival: "Uganda",
    helpers: ["Brian", "Kevin", "Mercy", "Dennis", "Collins", "Moses", "Peter"], streets: ["Waiyaki Way", "Ngong Road", "Argwings Kodhek Road", "Kenyatta Avenue", "Langata Road", "Moi Avenue"],
    rice: "Beef pilau", bread: "Chapati", salad: "Kachumbari",
    phone: (d) => `+2547${d.slice(-8)}`,
  },
  NG: {
    women: [P("Funmi", "Adebayo"), P("Ngozi", "Umeh")], men: [P("Chidi", "Okeke"), P("Tunde", "Bakare")], partner: "Tobi", child: "Kemi",
    city: "Lagos", areas: ["Lekki", "Ikeja", "Yaba", "Surulere"], industrial: "Apapa", second: "Ibadan", road: "Lagos-Ibadan expressway",
    business: "Bayo Supplies Ltd", logistics: "Bayo Logistics Ltd", address: "14 Admiralty Way, Lekki", hospital: "Reddington Hospital",
    wallet: "OPay", transfer: "bank transfer", idCard: "national ID card", derby1: ["Enyimba", "Rangers"], derby2: ["Shooting Stars", "Remo Stars"], nation: "Nigeria", rival: "Ghana",
    helpers: ["Emeka", "Sola", "Ibrahim", "Kunle", "Tayo", "Chinedu", "Musa"], streets: ["Admiralty Way", "Isaac John Street", "Herbert Macaulay Way", "Allen Avenue", "Bode Thomas Street", "Awolowo Road"],
    rice: "Jollof rice", bread: "Agege bread", salad: "Coleslaw",
    phone: (d) => `+23480${d.slice(-8)}`,
  },
  ZA: {
    women: [P("Thandi", "Mokoena"), P("Lerato", "Dlamini")], men: [P("Pieter", "van der Merwe"), P("Sipho", "Ndlovu")], partner: "Bongani", child: "Zanele",
    city: "Johannesburg", areas: ["Sandton", "Rosebank", "Melville", "Parkhurst"], industrial: "Germiston", second: "Durban", road: "N3 near Harrismith",
    business: "Ubuntu Supplies (Pty) Ltd", logistics: "Karoo Logistics (Pty) Ltd", address: "14 Jan Smuts Avenue, Rosebank", hospital: "Netcare Milpark Hospital",
    wallet: "FNB eWallet", transfer: "EFT", idCard: "smart ID card", derby1: ["Kaizer Chiefs", "Orlando Pirates"], derby2: ["Mamelodi Sundowns", "SuperSport United"], nation: "South Africa", rival: "Zambia",
    helpers: ["Themba", "Johan", "Lindiwe", "Kagiso", "Ruan", "Ayanda", "Mandla"], streets: ["Jan Smuts Avenue", "Oxford Road", "Rivonia Road", "Main Road", "Beyers Naudé Drive", "Louis Botha Avenue"],
    rice: "Beef breyani", bread: "Roti", salad: "Chakalaka",
    phone: (d) => `+278${d.slice(-8)}`,
  },
  UK: {
    women: [P("Emma", "Clarke"), P("Priya", "Shah")], men: [P("James", "Walker"), P("Tom", "Hughes")], partner: "Daniel", child: "Lily",
    city: "London", areas: ["Islington", "Clapham", "Hackney", "Camden"], industrial: "Park Royal", second: "Manchester", road: "M6 near Stoke",
    business: "Harbour Supplies Ltd", logistics: "Pennine Logistics Ltd", address: "14 Elm Grove, Clapham", hospital: "St Mary's Hospital",
    wallet: "PayPal", transfer: "bank transfer", idCard: "driving licence", derby1: ["Arsenal", "Tottenham"], derby2: ["Everton", "Liverpool"], nation: "England", rival: "Scotland",
    helpers: ["Gary", "Kofi", "Sophie", "Adam", "Mo", "Ryan", "Sean"], streets: ["Upper Street", "Clapham High Street", "Mare Street", "Camden Road", "King's Road", "Euston Road"],
    rice: "Chicken biryani", bread: "Naan", salad: "Side salad",
    phone: (d) => `+447${d.slice(-9)}`,
  },
  EU: {
    women: [P("Aoife", "Byrne"), P("Siobhan", "Kelly")], men: [P("Conor", "Murphy"), P("Liam", "Walsh")], partner: "Sean", child: "Niamh",
    city: "Dublin", areas: ["Rathmines", "Ranelagh", "Drumcondra", "Clontarf"], industrial: "Ballymount", second: "Cork", road: "M7 near Portlaoise",
    business: "Liffey Supplies Ltd", logistics: "Shannon Logistics Ltd", address: "14 Leinster Road, Rathmines", hospital: "Beacon Hospital",
    wallet: "PayPal", transfer: "SEPA transfer", idCard: "passport card", derby1: ["Shamrock Rovers", "Bohemians"], derby2: ["Cork City", "Shelbourne"], nation: "Ireland", rival: "Northern Ireland",
    helpers: ["Ciarán", "Declan", "Orla", "Paddy", "Eoin", "Fiona", "Niall"], streets: ["Rathmines Road", "Ranelagh Road", "Drumcondra Road", "Clontarf Road", "Baggot Street", "Dame Street"],
    rice: "Chicken curry with rice", bread: "Garlic bread", salad: "Side salad",
    phone: (d) => `+35387${d.slice(-7)}`,
  },
  US: {
    women: [P("Emily", "Carter"), P("Maria", "Lopez")], men: [P("Jason", "Miller"), P("Marcus", "Reed")], partner: "Ryan", child: "Ava",
    city: "Chicago", areas: ["Lincoln Park", "Wicker Park", "Hyde Park", "Logan Square"], industrial: "Pilsen", second: "Milwaukee", road: "I-94 near Kenosha",
    business: "Lakeshore Supplies LLC", logistics: "Prairie Logistics LLC", address: "1420 North Wells Street, Lincoln Park", hospital: "Northwestern Memorial Hospital",
    wallet: "PayPal", transfer: "ACH transfer", idCard: "driver's license", derby1: ["Chicago Fire", "Columbus Crew"], derby2: ["LA Galaxy", "LAFC"], nation: "USA", rival: "Mexico",
    helpers: ["Mike", "Tyler", "Jessica", "Carlos", "Andre", "Kevin", "Dwayne"], streets: ["North Clark Street", "Milwaukee Avenue", "South Lake Park Avenue", "Fullerton Avenue", "West Division Street", "North Michigan Avenue"],
    rice: "Chicken burrito bowl", bread: "Cornbread", salad: "Coleslaw",
    phone: (d) => `+1312${d.slice(-7)}`,
  },
  CA: {
    women: [P("Sarah", "Tremblay"), P("Chloe", "Wong")], men: [P("Ethan", "Roy"), P("Noah", "Singh")], partner: "Liam", child: "Olivia",
    city: "Toronto", areas: ["Leslieville", "the Annex", "Liberty Village", "Riverdale"], industrial: "Etobicoke", second: "Ottawa", road: "Highway 401 near Kingston",
    business: "Maple Supplies Inc.", logistics: "Laurentian Logistics Inc.", address: "14 Carlaw Avenue, Leslieville", hospital: "Toronto General Hospital",
    wallet: "Interac e-Transfer", transfer: "bank transfer", idCard: "driver's licence", derby1: ["Toronto FC", "CF Montréal"], derby2: ["Vancouver Whitecaps", "Forge FC"], nation: "Canada", rival: "USA",
    helpers: ["Mathieu", "Jordan", "Priya", "Kyle", "Marc", "Amir", "Tyler"], streets: ["Queen Street East", "Bloor Street West", "King Street West", "Broadview Avenue", "Dundas Street West", "Yonge Street"],
    rice: "Butter chicken with rice", bread: "Naan", salad: "Side salad",
    phone: (d) => `+1416${d.slice(-7)}`,
  },
  AE: {
    women: [P("Fatima", "Al Mansoori"), P("Aisha", "Rahman")], men: [P("Omar", "Haddad"), P("Rashid", "Al Nuaimi")], partner: "Khalid", child: "Mariam",
    city: "Dubai", areas: ["Jumeirah", "Al Barsha", "Business Bay", "Dubai Marina"], industrial: "Al Quoz", second: "Abu Dhabi", road: "Sheikh Zayed Road near Jebel Ali",
    business: "Al Noor Trading LLC", logistics: "Gulf Star Logistics LLC", address: "Villa 14, Street 21, Jumeirah", hospital: "Mediclinic City Hospital",
    wallet: "PayPal", transfer: "bank transfer", idCard: "Emirates ID card", derby1: ["Al Ain", "Al Wahda"], derby2: ["Shabab Al Ahli", "Al Wasl"], nation: "UAE", rival: "Oman",
    helpers: ["Imran", "Joseph", "Arjun", "Bilal", "Samir", "Noor", "Faisal"], streets: ["Jumeirah Beach Road", "Al Barsha Road", "Al Khail Road", "Marina Walk", "Al Wasl Road", "Sheikh Zayed Road"],
    rice: "Chicken machboos", bread: "Khubz", salad: "Fattoush",
    phone: (d) => `+97150${d.slice(-7)}`,
  },
};

/** A mobile number as people there write it (the identity form takes it with or without the country code). */
export function localNumber(e164: string): string {
  const n = e164.replace(/[^\d+]/g, "");
  let m: RegExpMatchArray | null;
  if ((m = n.match(/^\+254(\d{3})(\d{3})(\d{3})$/))) return `0${m[1]} ${m[2]} ${m[3]}`;
  if ((m = n.match(/^\+234(\d{3})(\d{3})(\d{4})$/))) return `0${m[1]} ${m[2]} ${m[3]}`;
  if ((m = n.match(/^\+27(\d{2})(\d{3})(\d{4})$/))) return `0${m[1]} ${m[2]} ${m[3]}`;
  if ((m = n.match(/^\+44(\d{4})(\d{6})$/))) return `0${m[1]} ${m[2]}`;
  if ((m = n.match(/^\+353(\d{2})(\d{3})(\d{4})$/))) return `0${m[1]} ${m[2]} ${m[3]}`;
  if ((m = n.match(/^\+971(\d{2})(\d{3})(\d{4})$/))) return `0${m[1]} ${m[2]} ${m[3]}`;
  if ((m = n.match(/^\+1(\d{3})(\d{3})(\d{4})$/))) return `(${m[1]}) ${m[2]}-${m[3]}`;
  return e164;
}

export interface SampleLocale {
  market: Market;
  country: string;
  /** The two-letter country code for things like a courier's tracking number. */
  iso: string;
  currency: string;
  /** An amount from the base records, in this market's money (a string with up to 2 decimals, as the records keep it). */
  m: (amount: string | number) => string;
  /** An amount with its currency sign, for text inside a record. */
  money: (amount: string | number) => string;
  /** A text, value or record (deeply) with the base market's names, places and payment methods turned into this market's. */
  t: <T>(value: T) => T;
  /** A base mobile number in this market's numbering. */
  phone: (e164: string) => string;
}

const ascii = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z]/g, "");
const email = (p: Person) => `${ascii(p.first)}.${ascii(p.last)}@example.com`;
const domain = (business: string) => ascii(business.replace(/\b(Ltd|LLC|Inc\.?|\(Pty\))/g, ""));

/** Who stands for whom: each pack's base people as roles of a place. */
function people(pack: SamplePack, p: Place): [Person, Person][] {
  const [w1, w2] = p.women, [m1, m2] = p.men;
  return pack === "telco" ? [[PLACES.KE.women[0], w1], [PLACES.KE.men[0], m1], [PLACES.KE.women[1], w2], [PLACES.KE.men[1], m2]]
    : pack === "gaming" ? [[PLACES.KE.men[0], m1], [PLACES.KE.women[0], w1], [P("Kevin", "Mwangi"), P(p.partner, m2.last)], [P("Achieng", "Odhiambo"), w2]]
    : pack === "insurance" ? [[PLACES.NG.men[0], m1], [PLACES.NG.women[0], w1], [P("Tobi", "Adebayo"), P(p.partner, w1.last)], [P("Kemi", "Adebayo"), P(p.child, w1.last)], [PLACES.NG.women[1], w2]]
    : pack === "rides" ? [[PLACES.NG.men[0], m1], [P("Amaka", "Eze"), w1], [P("Ngozi", "Adebayo"), w2], [PLACES.NG.men[1], m2]]
    : pack === "food" ? [[PLACES.KE.women[0], w1], [P("Otieno", "Odhiambo"), m1], [P("Faith", "Wambui"), w2], [P("Achieng", "Otieno"), P(p.helpers[2], m2.last)], [P("Baraka", "Mwangi"), m2]]
    : [[PLACES.ZA.women[0], w1], [PLACES.ZA.men[0], m1], [PLACES.ZA.women[1], w2], [PLACES.ZA.men[1], m2]];
}

/** The text swaps from a pack's base records to a market's, longest first so a full name goes before a first name. */
function swaps(pack: SamplePack, market: Market): [string, string][] {
  const base = PLACES[BASE_MARKET[pack]], to = PLACES[market];
  const out: [string, string][] = [];
  for (const [a, b] of people(pack, to)) {
    out.push([`${a.first} ${a.last}`, `${b.first} ${b.last}`], [`${a.first[0]} ${a.last}`, `${b.first[0]} ${b.last}`], [email(a), email(b)], [a.first, b.first]);
  }
  if (pack === "commerce") {
    const seller = to.men[1];
    out.push(["pieter.vdm@example.com", email(to.men[0])], ["Ndlovu Crafts", `${seller.last} Crafts`],
      ["sipho@ndlovucrafts.example.com", `${ascii(seller.first)}@${ascii(seller.last)}crafts.example.com`],
      ["Johannesburg hub", `${to.city} hub`], ["Gqeberha depot", `${to.second} depot`], ["Braai tool set", "Barbecue tool set"], ["EFT", to.transfer]);
  }
  if (pack === "insurance") {
    out.push(["fleet@bayologistics.example.com", `fleet@${domain(to.logistics)}.example.com`], ["Bayo Logistics Ltd", to.logistics],
      ["14 Admiralty Way, Lekki", to.address], ["Reddington Hospital", to.hospital], ["Lagos-Ibadan expressway", to.road],
      ["a reversing bus at Ikeja", `a reversing bus in ${to.areas[1]}`], ["Apapa", to.industrial], ["stolen in Ikorodu", `stolen in ${to.areas[3]}`]);
    if (market !== "KE") out.push(["police abstract", "police report"]);
  }
  if (pack === "telco") {
    const [a1, a2, a3] = base.areas;
    out.push(["Amani Supplies Ltd", to.business], [`${a1}, ${base.city}`, `${to.areas[0]}, ${to.city}`], [`${a2}, ${base.city}`, `${to.areas[1]}, ${to.city}`],
      [`${a3}, ${base.city}`, `${to.areas[2]}, ${to.city}`], [`${base.industrial}, ${base.city}`, `${to.industrial}, ${to.city}`], [base.second, to.second],
      ["mobile money", to.wallet]);
  }
  if (pack === "gaming") {
    out.push([`${base.derby1[0]} v ${base.derby1[1]}`, `${to.derby1[0]} v ${to.derby1[1]}`], [`${base.derby1[0]} to win`, `${to.derby1[0]} to win`],
      [`${base.derby2[0]} v ${base.derby2[1]}`, `${to.derby2[0]} v ${to.derby2[1]}`], [`${base.nation} v ${base.rival}`, `${to.nation} v ${to.rival}`], [base.nation, to.nation],
      [`Will ${base.city} get`, `Will ${to.city} get`], ["national ID card", to.idCard], ["M-Pesa's", `${to.wallet}'s`], ["M-Pesa", to.wallet]);
  }
  if (pack === "rides") {
    // The Lagos addresses: a street and an area each, then the airport, the toll and the helpers' names.
    const [a0, a1, a2, a3] = to.areas, st = to.streets;
    const addr: [string, string][] = [["Admiralty Way, Lekki Phase 1", `${st[0]}, ${a0}`], ["Isaac John Street, Ikeja GRA", `${st[1]}, ${a1}`],
      ["Ozumba Mbadiwe Avenue, Victoria Island", `${st[5]}, ${a3}`], ["Herbert Macaulay Way, Yaba", `${st[2]}, ${a2}`], ["Adeola Odeku Street, Victoria Island", `${st[4]}, ${a3}`],
      ["Commercial Avenue, Yaba", `${st[3]}, ${a2}`], ["Bode Thomas Street, Surulere", `${st[4]}, ${a1}`], ["Awolowo Road, Ikoyi", `${st[5]}, ${a0}`],
      ["Allen Avenue, Ikeja", `${st[3]}, ${a1}`], ["Marina, Lagos Island", `${st[1]}, ${to.city} centre`], ["Murtala Muhammed International Airport", `${to.city} airport`],
      ["Bourdillon Road, Ikoyi", `${st[0]}, ${a3}`], ["Ajose Adeogun Street, Victoria Island", `${st[2]}, ${a3}`], ["Toll, Lekki-Ikoyi Link Bridge", "Toll road"]];
    out.push(...addr);
    base.helpers.forEach((h, i) => out.push([h, to.helpers[i]]));
  }
  if (pack === "food") {
    out.push(["Kilimani Kitchen", `${to.areas[1]} Kitchen`], ["Catering tray, beef pilau", `Catering tray, ${to.rice.toLowerCase()}`], ["Beef pilau", to.rice],
      ["Chapati", to.bread], ["Kachumbari", to.salad], ["Ugali", market === "NG" ? "Pounded yam" : "Steamed rice"], ["Sukuma wiki", market === "NG" ? "Efo riro" : "Sautéed greens"],
      ["M-Pesa", to.wallet], ["Masala fries", "Spiced fries"], ["Passion juice", "Fresh juice"]);
    base.helpers.slice(0, 3).forEach((h, i) => out.push([h, to.helpers[i]]));
  }
  return out.filter(([a, b]) => a !== b).sort((x, y) => y[0].length - x[0].length);
}
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const round2 = (n: number) => Math.round(n * 100) / 100;
const asText = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2));
/** A tidy figure for the insurer's amounts (no cap to keep a place against): three significant figures. */
const tidy = (n: number) => { if (n === 0) return 0; const p = Math.pow(10, Math.floor(Math.log10(Math.abs(n))) - 2); return round2(Math.round(n / p) * p); };

/** The locale for one pack's records in one market (the base market changes nothing). */
export function sampleLocale(pack: SamplePack, market?: Market | null): SampleLocale {
  const to: Market = market && PLACES[market] ? market : BASE_MARKET[pack];
  const fromCurrency = CURRENCY[BASE_MARKET[pack]], currency = CURRENCY[to];
  const caps = pack === "insurance" ? null : CAPS[pack === "rides" || pack === "food" ? "commerce" : pack];
  const factor = caps ? caps[currency] / caps[fromCurrency] : INSURANCE_FACTOR[currency] / INSURANCE_FACTOR[fromCurrency];
  const same = to === BASE_MARKET[pack];
  const list = same ? [] : swaps(pack, to);
  // One pass, longest first, whole words: a replaced name is never replaced again.
  const pattern = list.length ? new RegExp(list.map(([a]) => `${/^\w/.test(a) ? "\\b" : ""}${escape(a)}${/\w$/.test(a) ? "\\b" : ""}`).join("|"), "g") : null;
  const lookup = new Map(list);
  const swapText = (s: string) => (pattern ? s.replace(pattern, (hit) => lookup.get(hit) ?? hit) : s);
  const deep = (v: unknown): unknown => typeof v === "string" ? swapText(v)
    : Array.isArray(v) ? v.map(deep)
    : v && typeof v === "object" && Object.getPrototypeOf(v) === Object.prototype ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === "id" ? x : deep(x)]))
    : v;
  const m = (amount: string | number) => {
    if (same) return String(amount);
    const n = Number(amount) * factor;
    return asText(pack === "insurance" ? tidy(n) : round2(n));
  };
  return {
    market: to,
    country: to,
    iso: to === "UK" ? "GB" : to === "EU" ? "IE" : to,
    currency,
    m,
    money: (amount) => { const v = Number(m(amount)); return `${SYMBOL[currency] ?? ""}${v.toLocaleString("en-GB", { minimumFractionDigits: Number.isInteger(v) ? 0 : 2 })}`; },
    t: <T>(value: T) => (same ? value : (deep(value) as T)),
    phone: (e164) => (same ? e164 : PLACES[to].phone(e164.replace(/\D/g, ""))),
  };
}
