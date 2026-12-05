import { redirect } from "next/navigation";

// Company checks moved into Settings → Organisation (Dec 5, Tomi: "Remove company checks and put it in profile");
// old links (emails, bookmarks) land there.
export default function CompanyPage() {
  redirect("/settings/organisation#checks");
}
