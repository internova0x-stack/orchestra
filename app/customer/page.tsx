import type { Metadata } from "next";
import Chat from "../components/Chat";
import { isCopy } from "@/lib/copy.ts";
import { AuthMessage, AuthShell } from "../components/AuthShell";

export const metadata: Metadata = {
  title: "Customer app · Orkestra prototype",
  description: "The customer's side of the prototype: a banking app's support chat. Simulated data only.",
};
export const dynamic = "force-dynamic";

// The customer's side: a banking app's support chat. The bank's side is the console at /. A dedicated copy (lib/copy.ts)
// has no simulated customers to play, so no customer test app: its customers reach Alexis through its own channels.
export default function CustomerPage() {
  if (isCopy()) {
    return (
      <AuthShell>
        <AuthMessage title="Not part of a dedicated copy">The customer test app isn&apos;t included. Customers reach Alexis through your website chat, support email or your own app (the console&apos;s Developers pages).</AuthMessage>
      </AuthShell>
    );
  }
  return <Chat />;
}
