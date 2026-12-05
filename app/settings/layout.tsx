"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

// Settings (Dec 5, Tomi: "We need a settings page"; "one home for all"): your own account, the organisation, the team
// and sign-in security, and notifications, each a section of its own. Each section's server routes check the role.

const SECTIONS = [
  { href: "/settings", label: "Your account", perm: "" },
  { href: "/settings/organisation", label: "Organisation", perm: "" },
  { href: "/settings/team", label: "Team and security", perm: "team_view" },
  { href: "/settings/notifications", label: "Notifications", perm: "rules_view" },
];

export default function SettingsLayout({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const [perms, setPerms] = useState<string[] | null>(null);
  useEffect(() => { fetch("/api/staff/users", { cache: "no-store" }).then((r) => r.json()).then((j) => setPerms(j.permissions ?? [])).catch(() => setPerms([])); }, []);
  const shown = SECTIONS.filter((s) => !s.perm || perms?.includes(s.perm));
  return (
    <div className="settings">
      <nav className="settings-nav" aria-label="Settings">
        <div className="int-seg">
          {shown.map((s) => (
            <Link key={s.href} href={s.href} className={path === s.href ? "on" : ""} aria-current={path === s.href ? "page" : undefined}>{s.label}</Link>
          ))}
        </div>
      </nav>
      {children}
    </div>
  );
}
