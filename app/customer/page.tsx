import type { Metadata } from "next";
import Chat from "../components/Chat";
import { isCopy } from "@/lib/copy.ts";
import { LogoMark } from "../components/Logo";

export const metadata: Metadata = {
  title: "Customer app · Orchestra AI prototype",
  description: "The customer's side of the prototype: a banking app's support chat. Simulated data only.",
};
export const dynamic = "force-dynamic";

// The customer's side: a banking app's support chat. The bank's side is the console at /. A dedicated copy (lib/copy.ts)
// has no simulated customers to play, so no customer test app: its customers reach Alexis through its own channels.
export default function CustomerPage() {
  if (isCopy()) {
    return (
      <div className="login-page"><div className="login-stage"><div className="login-card panel">
        <div className="wordmark"><LogoMark />Orchestra</div>
        <p className="label">The customer test app isn&apos;t part of a dedicated copy. Customers reach Alexis through your website chat, support email or your own app (the console&apos;s API page).</p>
      </div></div></div>
    );
  }
  return <Chat />;
}
