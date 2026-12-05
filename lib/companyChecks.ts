import type { Sql } from "./db.ts";
import { acrossClients, tenantId } from "./tenant.ts";
import { openBytes, sealBytes } from "./crm/credentials.ts";
import { OWN_LIST, USE_CASES, type DocType } from "./companyDocuments.ts";
export { DOCUMENT_LIST_SEED, type DocType } from "./companyDocuments.ts";

// Company checks (Dec 4, docs/EXPANSION.md Part B step 2): before Orkestra approves a company that signed itself up, its
// operations admin gives the company's registered details, its directors and owners, its regulator and licence, and uploads
// the documents its country and use case need. The list of documents is data (`company_document_types`, Orkestra's, filled
// from DOCUMENT_LIST_SEED on upgrade and kept afterwards), so it can change without a release; every value in it is a
// sample to be confirmed by a legal adviser, and the page says so. Documents are kept encrypted (the same key as stored
// credentials), seen only by the client's operations admins and the Orkestra team's Owners and Admins; every upload, view
// and removal is logged (the client's activity log; the back office's access log for the Orkestra team). Submitting sends
// it for review (Part B step 3); until then it is a draft the admin can keep changing.

export const MAX_DOCUMENT_BYTES = 4 * 1024 * 1024;
const TYPES: Record<string, (b: Buffer) => boolean> = {
  "application/pdf": (b) => b.subarray(0, 5).toString("latin1") === "%PDF-",
  "image/jpeg": (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  "image/png": (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
};

/** The documents a company in this market and use case uploads, in order. */
export async function requiredDocuments(sql: Sql, market: string | null, useCase: string | null): Promise<DocType[]> {
  const list = OWN_LIST.includes(market ?? "") ? market! : "other";
  return acrossClients(async () => sql<DocType[]>`select market, use_case, id, name, sort from company_document_types
    where market = ${list} and (use_case = '*' or use_case = ${useCase ?? ""}) order by sort, id`);
}

export interface Person { name: string; role: "director" | "owner" | "director_owner"; share: number | null }
export interface Details {
  registeredName: string; registrationNumber: string; registeredAddress: string;
  /** The regulator and licence number, if the company is regulated. */
  regulator: string; licenceNumber: string;
  people: Person[];
}
const EMPTY: Details = { registeredName: "", registrationNumber: "", registeredAddress: "", regulator: "", licenceNumber: "", people: [] };
const ROLES = ["director", "owner", "director_owner"] as const;

const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().replace(/\s+/g, " ").slice(0, max) : "");

/** Clean what the form sends (never refused while a draft: the checks happen on submit). */
export function cleanDetails(input: Record<string, unknown>): Details {
  const people = (Array.isArray(input.people) ? input.people : []).slice(0, 30).map((p: Record<string, unknown>) => {
    const share = p?.share === "" || p?.share === null || p?.share === undefined ? null : Number(p.share);
    return {
      name: str(p?.name, 120),
      role: (ROLES as readonly string[]).includes(String(p?.role)) ? (p.role as Person["role"]) : "director",
      share: share !== null && Number.isFinite(share) ? Math.max(0, Math.min(100, Math.round(share * 100) / 100)) : null,
    };
  }).filter((p) => p.name);
  return {
    registeredName: str(input.registeredName, 160), registrationNumber: str(input.registrationNumber, 60),
    registeredAddress: str(input.registeredAddress, 300), regulator: str(input.regulator, 160), licenceNumber: str(input.licenceNumber, 60), people,
  };
}

export type Decision = "approved" | "rejected" | "more";
/** A document an Orkestra Owner or Admin saw elsewhere (for example on the registry's own site): it counts as given. */
export interface Seen { by: string; at: string; note: string }

export interface DocumentRow { id: number; doc_type: string; filename: string; content_type: string; size: number; uploaded_by: string; uploaded_at: Date }

interface CompanyRow { name: string; country: string | null; use_case: string | null; checks: string | null }

async function company(sql: Sql, client: string): Promise<CompanyRow | null> {
  const [t] = await acrossClients(async () => sql<CompanyRow[]>`select name, country, use_case, checks from tenants where id = ${client}`);
  return t ?? null;
}

/** Everything the Company checks page shows (for the client, or the back office). */
export async function companyChecks(sql: Sql, client = tenantId()) {
  const t = await company(sql, client);
  const [c] = await sql<{ details: Details; status: string; submitted_at: Date | null; submitted_by: string | null; updated_at: Date | null; updated_by: string | null;
    decision: Decision | null; decision_note: string | null; decided_by: string | null; decided_at: Date | null; seen: Record<string, Seen> }[]>`
    select details, status, submitted_at, submitted_by, updated_at, updated_by, decision, decision_note, decided_by, decided_at, seen
    from company_checks where tenant_id = ${client}`;
  const docs = await sql<DocumentRow[]>`select id, doc_type, filename, content_type, size, uploaded_by, uploaded_at from company_documents
    where tenant_id = ${client} and removed_at is null order by uploaded_at`;
  const required = await requiredDocuments(sql, t?.country ?? null, t?.use_case ?? null);
  const seen = c?.seen ?? {};
  return {
    company: t?.name ?? client, country: t?.country ?? null, useCase: USE_CASES.find((u) => u.id === t?.use_case)?.name ?? null,
    approval: t?.checks ?? null,
    status: (c?.status ?? "draft") as "draft" | "submitted",
    details: { ...EMPTY, ...(c?.details ?? {}) },
    submittedAt: c?.submitted_at ?? null, submittedBy: c?.submitted_by ?? null, updatedAt: c?.updated_at ?? null, updatedBy: c?.updated_by ?? null,
    /** Orkestra's last decision and its note, which the client sees (Part B step 3). */
    decision: c?.decision ?? null, decisionNote: c?.decision_note ?? null, decidedBy: c?.decided_by ?? null, decidedAt: c?.decided_at ?? null,
    required: required.map((d) => ({ id: d.id, name: d.name, files: docs.filter((x) => x.doc_type === d.id), seen: seen[d.id] ?? null })),
    missing: missingFor(c?.details ?? EMPTY, required, docs, seen),
    /** Each piece of information and whether it is given (Tomi, Dec 5: "a progress count/bar for which information is
     * submitted, not submitted and status of the information"). */
    progress: progressOf(c?.details ?? EMPTY, required, docs, seen),
  };
}

export type ItemState = "given" | "missing" | "seen";
export interface ProgressItem { id: string; name: string; state: ItemState; note: string | null }

/** The registration's pieces in order: details, people, then each document. A document seen elsewhere by Orkestra counts. */
function progressOf(raw: Details, required: DocType[], docs: DocumentRow[], seen: Record<string, Seen>): { items: ProgressItem[]; given: number; total: number } {
  const d = { ...EMPTY, ...raw };
  const licensed = required.some((r) => r.id === "licence");
  const detailGaps = [
    !d.registeredName && "registered name", !d.registrationNumber && "registration number", !d.registeredAddress && "registered address",
    licensed && !d.regulator && "regulator", licensed && !d.licenceNumber && "licence number",
  ].filter(Boolean) as string[];
  const people = d.people ?? [];
  const shares = people.reduce((n, p) => n + (p.role !== "director" ? p.share ?? 0 : 0), 0);
  const peopleGap = !people.some((p) => p.role !== "owner") ? "add at least one director"
    : people.some((p) => p.role !== "director" && p.share === null) ? "give each owner's share"
      : shares > 100 ? "owners' shares add up to more than 100%" : null;
  const items: ProgressItem[] = [
    { id: "details", name: "Company details", state: detailGaps.length ? "missing" : "given", note: detailGaps.length ? `Still needed: ${detailGaps.join(", ")}` : null },
    { id: "people", name: "Directors and owners", state: peopleGap ? "missing" : "given", note: peopleGap ? `Still needed: ${peopleGap}` : `${people.length} ${people.length === 1 ? "person" : "people"}` },
    ...required.map((r): ProgressItem => {
      const files = docs.filter((x) => x.doc_type === r.id);
      return files.length ? { id: `doc-${r.id}`, name: r.name, state: "given", note: files.map((f) => f.filename).join(", ") }
        : seen[r.id] ? { id: `doc-${r.id}`, name: r.name, state: "seen", note: `Seen by Orkestra: ${seen[r.id].note}` }
          : { id: `doc-${r.id}`, name: r.name, state: "missing", note: null };
    }),
  ];
  return { items, given: items.filter((i) => i.state !== "missing").length, total: items.length };
}

/** What still stops it being submitted, in plain words. */
function missingFor(d: Details, required: DocType[], docs: DocumentRow[], seen: Record<string, Seen>): string[] {
  const out: string[] = [];
  if (!d.registeredName) out.push("The registered company name");
  if (!d.registrationNumber) out.push("The registration number");
  if (!d.registeredAddress) out.push("The registered address");
  if (!d.people?.some((p) => p.role !== "owner")) out.push("At least one director");
  const shares = (d.people ?? []).reduce((n, p) => n + (p.role !== "director" ? p.share ?? 0 : 0), 0);
  if (shares > 100) out.push("Owners' shares that add up to 100% or less");
  if ((d.people ?? []).some((p) => p.role !== "director" && p.share === null)) out.push("Each owner's share");
  const licensed = required.some((r) => r.id === "licence");
  if (licensed && (!d.regulator || !d.licenceNumber)) out.push("The regulator and licence number");
  for (const r of required) if (!seen[r.id] && !docs.some((x) => x.doc_type === r.id)) out.push(r.name);
  return out;
}

export async function logChecks(sql: Sql, client: string, staff: string, summary: string) {
  await sql`insert into audit_log (tenant_id, kind, tool, summary, staff) values (${client}, 'action', 'company_checks', ${summary.slice(0, 500)}, ${staff})`;
}

const locked = { ok: false as const, error: "Your company checks have been sent for review: they can't be changed now. Orkestra will contact you if anything more is needed." };

async function statusOf(sql: Sql, client: string) {
  const [c] = await sql<{ status: string }[]>`select status from company_checks where tenant_id = ${client}`;
  return c?.status ?? "draft";
}

/** Save the details (a draft). */
export async function saveDetails(sql: Sql, by: string, input: Record<string, unknown>) {
  const client = tenantId();
  if ((await statusOf(sql, client)) === "submitted") return locked;
  const details = cleanDetails(input);
  await sql`insert into company_checks (tenant_id, details, updated_at, updated_by) values (${client}, ${sql.json(details as never)}, now(), ${by})
    on conflict (tenant_id) do update set details = excluded.details, updated_at = now(), updated_by = excluded.updated_by`;
  await logChecks(sql, client, by, `company details saved by ${by}`);
  return { ok: true as const };
}

/** Upload one document against one item of the list (PDF, JPEG or PNG, up to 4 MB). */
export async function uploadDocument(sql: Sql, by: string, docType: unknown, file: { name: string; type: string; bytes: Buffer }) {
  const client = tenantId();
  if ((await statusOf(sql, client)) === "submitted") return locked;
  const t = await company(sql, client);
  const required = await requiredDocuments(sql, t?.country ?? null, t?.use_case ?? null);
  const item = required.find((r) => r.id === docType);
  if (!item) return { ok: false as const, error: "Choose which document this is." };
  if (!file.bytes.length) return { ok: false as const, error: "That file is empty." };
  if (file.bytes.length > MAX_DOCUMENT_BYTES) return { ok: false as const, error: "That file is over 4 MB. Upload a smaller copy (a PDF or a photo)." };
  const check = TYPES[file.type];
  if (!check || !check(file.bytes)) return { ok: false as const, error: "Upload a PDF, JPEG or PNG file." };
  const filename = (file.name || "document").replace(/[^\w .()-]+/g, "_").slice(0, 120);
  const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from company_documents where tenant_id = ${client} and removed_at is null`;
  if (n >= 40) return { ok: false as const, error: "That's the most documents a company can upload. Remove one you don't need first." };
  const [row] = await sql<{ id: number }[]>`insert into company_documents (tenant_id, doc_type, filename, content_type, size, sealed, uploaded_by)
    values (${client}, ${item.id}, ${filename}, ${file.type}, ${file.bytes.length}, ${sealBytes(file.bytes)}, ${by}) returning id`;
  await logChecks(sql, client, by, `document uploaded by ${by} · ${item.name} · ${filename}`);
  return { ok: true as const, id: row.id };
}

/** Remove a document (while a draft). It is kept out of view, not erased, so the log still makes sense. */
export async function removeDocument(sql: Sql, by: string, id: unknown) {
  const client = tenantId();
  if ((await statusOf(sql, client)) === "submitted") return locked;
  const r = await sql<{ filename: string }[]>`update company_documents set removed_at = now(), sealed = '' where tenant_id = ${client} and id = ${Number(id) || 0} and removed_at is null returning filename`;
  if (!r.length) return { ok: false as const, error: "That document isn't there." };
  await logChecks(sql, client, by, `document removed by ${by} · ${r[0].filename}`);
  return { ok: true as const };
}

/** Open a document. `viewer` is who is looking (logged by the caller's side: the client's log here). */
export async function openDocument(sql: Sql, client: string, id: unknown) {
  const [d] = await sql<{ filename: string; content_type: string; sealed: string; doc_type: string }[]>`
    select filename, content_type, sealed, doc_type from company_documents where tenant_id = ${client} and id = ${Number(id) || 0} and removed_at is null`;
  if (!d) return null;
  const bytes = openBytes(d.sealed);
  return bytes ? { filename: d.filename, contentType: d.content_type, bytes } : null;
}

/** A client's admin opens one of its documents: logged in its activity log. */
export async function viewOwnDocument(sql: Sql, by: string, id: unknown) {
  const client = tenantId();
  const d = await openDocument(sql, client, id);
  if (d) await logChecks(sql, client, by, `document opened by ${by} · ${d.filename}`);
  return d;
}

/** Send the checks for review: every item filled in and every document uploaded. */
export async function submitChecks(sql: Sql, by: string) {
  const client = tenantId();
  const c = await companyChecks(sql, client);
  if (c.status === "submitted") return { ok: false as const, error: "Already sent for review." };
  if (c.missing.length) return { ok: false as const, error: `Still needed: ${c.missing.join("; ")}.` };
  await sql`update company_checks set status = 'submitted', submitted_at = now(), submitted_by = ${by} where tenant_id = ${client}`;
  await logChecks(sql, client, by, `company checks sent for review by ${by}`);
  return { ok: true as const };
}

/** An Orkestra Owner or Admin marks a document as seen elsewhere, with where (Part B step 3); it then counts as given.
 * `by` is the person's name; the client's activity log shows it came from Orkestra. */
export async function markSeen(sql: Sql, by: string, docType: unknown, note: unknown) {
  const client = tenantId();
  const t = await company(sql, client);
  const item = (await requiredDocuments(sql, t?.country ?? null, t?.use_case ?? null)).find((r) => r.id === docType);
  if (!item) return { ok: false as const, error: "That document isn't on this company's list." };
  const where = str(note, 300);
  if (where.length < 3) return { ok: false as const, error: "Say where it was seen (for example, the registry's website)." };
  const seen: Seen = { by, at: new Date().toISOString(), note: where };
  await sql`insert into company_checks (tenant_id, seen) values (${client}, ${sql.json({ [item.id]: seen } as never)})
    on conflict (tenant_id) do update set seen = company_checks.seen || excluded.seen`;
  await logChecks(sql, client, "Orkestra", `${item.name} marked as seen elsewhere by Orkestra · ${where}`);
  return { ok: true as const };
}

/** Undo "seen elsewhere". */
export async function unmarkSeen(sql: Sql, docType: unknown) {
  const client = tenantId();
  const r = await sql`update company_checks set seen = seen - ${String(docType ?? "")} where tenant_id = ${client} and seen ? ${String(docType ?? "")} returning tenant_id`;
  if (!r.length) return { ok: false as const, error: "That document isn't marked as seen." };
  await logChecks(sql, client, "Orkestra", `${String(docType)} no longer marked as seen elsewhere`);
  return { ok: true as const };
}
