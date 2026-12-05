import { redirect } from "next/navigation";

/** The Team page moved into Settings → Team and security (Dec 5); old links keep working. */
export default function TeamRedirect() {
  redirect("/settings/team");
}
