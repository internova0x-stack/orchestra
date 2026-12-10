// The use cases a company chooses at sign-up, and the list of documents each country and use case needs for Orkestra's
// company checks (docs/EXPANSION.md Part B steps 1 and 2). Data only, no imports: lib/seed.ts fills the database from it.

export const USE_CASES = [
  { id: "payments_banking", name: "Payments and banking" },
  { id: "telco", name: "Telcos and ISPs" },
  { id: "insurance", name: "Insurance" },
  { id: "commerce", name: "Online commerce" },
  { id: "gaming", name: "Gaming and prediction markets" },
] as const;

/**
 * The use cases whose companies Orkestra checks (registration, directors and owners, documents, licence) before they go
 * live. None for now (Tomi, Dec 10: "remove the registration documents, licenses, directors for all categories for now"):
 * a company signs up with a confirmed work email and goes live without them, like a helpdesk. The checks stay in the code;
 * listing a use case here (for example "payments_banking", "gaming") turns them back on for new sign-ups in it.
 */
export const CHECKED_USE_CASES: string[] = [];
export const checksNeeded = (useCase: string | null | undefined) => !!useCase && CHECKED_USE_CASES.includes(useCase);

export interface DocType { market: string; use_case: string; id: string; name: string; sort: number }

/** The markets with their own list; every other market uses the "other" list. */
export const OWN_LIST = ["NG", "KE", "ZA"];
const lic = (market: string, names: Record<string, string>, sort = 9): DocType[] =>
  Object.entries(names).map(([use_case, name]) => ({ market, use_case, id: "licence", name, sort }));

/** The first lists (samples, to be confirmed by a legal adviser). use_case '*' means every use case. */
export const DOCUMENT_LIST_SEED: DocType[] = [
  { market: "NG", use_case: "*", id: "cac_certificate", name: "CAC certificate of incorporation", sort: 1 },
  { market: "NG", use_case: "*", id: "cac_status", name: "CAC status report (directors and shareholders)", sort: 2 },
  { market: "NG", use_case: "*", id: "tin", name: "Tax identification number (TIN) certificate", sort: 3 },
  ...lic("NG", {
    payments_banking: "Licence from the Central Bank of Nigeria (CBN)", insurance: "Licence from NAICOM",
    telco: "Licence from the Nigerian Communications Commission (NCC)", gaming: "Licence from the National Lottery Regulatory Commission or a state gaming board",
  }),
  { market: "KE", use_case: "*", id: "incorporation", name: "Certificate of incorporation (Business Registration Service)", sort: 1 },
  { market: "KE", use_case: "*", id: "cr12", name: "CR12 (directors and shareholders)", sort: 2 },
  { market: "KE", use_case: "*", id: "kra_pin", name: "KRA PIN certificate", sort: 3 },
  ...lic("KE", {
    payments_banking: "Licence from the Central Bank of Kenya (CBK)", insurance: "Licence from the Insurance Regulatory Authority (IRA)",
    telco: "Licence from the Communications Authority of Kenya", gaming: "Licence from the Betting Control and Licensing Board (BCLB)",
  }),
  { market: "ZA", use_case: "*", id: "cipc", name: "CIPC registration certificate", sort: 1 },
  { market: "ZA", use_case: "*", id: "directors", name: "List of directors (CIPC)", sort: 2 },
  { market: "ZA", use_case: "*", id: "tax", name: "SARS tax number confirmation", sort: 3 },
  ...lic("ZA", {
    payments_banking: "Licence or registration with the SARB or the FSCA", insurance: "Licence from the FSCA or the Prudential Authority",
    telco: "Licence from ICASA", gaming: "Licence from the provincial gambling board",
  }),
  { market: "other", use_case: "*", id: "incorporation", name: "Certificate of incorporation", sort: 1 },
  { market: "other", use_case: "*", id: "owners", name: "Register of directors and owners", sort: 2 },
  ...lic("other", {
    payments_banking: "Licence from the financial regulator", insurance: "Licence from the insurance regulator",
    telco: "Licence from the communications regulator", gaming: "Gaming licence from the gaming regulator",
  }),
];

