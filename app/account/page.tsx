import { redirect } from "next/navigation";

/** The Account page moved into Settings (Dec 5, Tomi: "We need a settings page"); old links keep working. */
export default async function AccountRedirect({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(await searchParams)) if (typeof v === "string") q.set(k, v);
  redirect(`/settings${q.size ? `?${q}` : ""}`);
}
