import { BackOfficeShell } from "./parts";

export const metadata = { title: "Back office · Orchestra AI prototype" };

// Every back-office page: the sign-in (or first Owner, or password change) and, once signed in, the header and menu.
export default function BackOfficeLayout({ children }: { children: React.ReactNode }) {
  return <BackOfficeShell>{children}</BackOfficeShell>;
}
