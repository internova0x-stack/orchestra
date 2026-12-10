"use client";

import { useEffect, useState } from "react";
import { AuthMessage, AuthShell, RegSteps } from "../components/AuthShell";
import { checksNeeded } from "@/lib/companyDocuments";

// Get started (Dec 4, docs/EXPANSION.md Part B step 1; lib/signup.ts): a company signs itself up. It chooses its market
// (Tomi: "Clients should select their market when signing up") and what it does; its first admin gives their name, work
// email and a password. Nothing is created until the email is confirmed. An online commerce company ticks the business
// lines it runs (Dec 10: shop, ride-hailing, food delivery), which set Alexis's tools, its rules and its sample customers.

interface Opt { id: string; name: string }

export default function GetStarted() {
  const [opts, setOpts] = useState<{ markets: Opt[]; useCases: Opt[]; lines: Record<string, Opt[]> } | "none" | null>(null);
  const [lines, setLines] = useState<string[]>([]);
  const [f, setF] = useState({ company: "", address: "", market: "", website: "", useCase: "", name: "", email: "", password: "" });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  useEffect(() => { fetch("/api/signup", { cache: "no-store" }).then(async (r) => { const j = await r.json(); setOpts(r.ok ? { markets: j.markets ?? [], useCases: j.useCases ?? [], lines: j.lines ?? {} } : "none"); }).catch(() => setOpts("none")); }, []);
  const offered = opts && opts !== "none" ? opts.lines[f.useCase] ?? [] : [];
  const toggleLine = (id: string) => setLines((l) => (l.includes(id) ? l.filter((x) => x !== id) : [...l, id]));
  // Company checks only for the use cases listed in CHECKED_USE_CASES (none for now, Dec 10).
  const company = checksNeeded(f.useCase);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const r = await fetch("/api/signup", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(offered.length ? { ...f, lines } : f) }).catch(() => null);
    const j = r ? await r.json().catch(() => ({})) : {};
    setBusy(false);
    if (!r || !r.ok || j.ok === false) { setError(j.error ?? "That didn't work. Try again."); return; }
    setSent(true);
  }

  // A dedicated copy belongs to one institution: no sign-up there.
  if (opts === "none") return <AuthShell><AuthMessage title="Sign-up isn't available here">Ask your operations admin to add you, or sign in.</AuthMessage></AuthShell>;
  if (sent) {
    return (
      <AuthShell>
        <RegSteps at={2} company={company} />
        <div className="auth-card">
          <h1 className="auth-title">Check your email</h1>
          <p className="auth-lead">We sent a link to {f.email}. Open it to confirm your email and create your account. It works for 24 hours.</p>
          <p className="auth-note">Nothing arrived after a few minutes? Check your spam folder, or contact us and we&apos;ll set it up with you.</p>
        </div>
      </AuthShell>
    );
  }
  return (
    <AuthShell aside={<>Already have an account? <a href="/signin">Sign in</a></>}>
      <RegSteps at={1} company={company} />
      <form className="auth-card" onSubmit={submit} noValidate>
        <h1 className="auth-title">Get started with Orkestra</h1>
        <p className="auth-lead">Set up your company&apos;s support console. You can explore it and set up your rules and team straight away.{company ? " Alexis answers your customers once we\u2019ve checked your company." : " Go live whenever you\u2019re ready."}</p>
        <div className="auth-field">
          <label htmlFor="su-company">Company name</label>
          <input id="su-company" autoComplete="organization" autoFocus value={f.company} onChange={set("company")} />
        </div>
        <div className="auth-field">
          <label htmlFor="su-address">Company address</label>
          <input id="su-address" autoComplete="street-address" value={f.address} onChange={set("address")} />
        </div>
        <div className="auth-field">
          <label htmlFor="su-market">Country</label>
          <select id="su-market" value={f.market} onChange={set("market")}>
            <option value="">Choose the country you serve</option>
            {opts?.markets.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>
          <span className="auth-hint">Sets your rules, currency and billing. More countries can be added later.</span>
        </div>
        <div className="auth-field">
          <label htmlFor="su-website">Website</label>
          <input id="su-website" type="url" inputMode="url" autoComplete="url" placeholder="yourcompany.com" value={f.website} onChange={set("website")} />
        </div>
        <div className="auth-field">
          <label htmlFor="su-use">What your company does</label>
          <select id="su-use" value={f.useCase} onChange={set("useCase")}>
            <option value="">Choose one</option>
            {opts?.useCases.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
        </div>
        {offered.length > 0 && (
          <fieldset className="auth-field auth-checks">
            <legend>Your business lines</legend>
            {offered.map((l) => (
              <label key={l.id} className="auth-check">
                <input type="checkbox" checked={lines.includes(l.id)} onChange={() => toggleLine(l.id)} />
                <span>{l.name}</span>
              </label>
            ))}
            <span className="auth-hint">Tick each one you run. It sets what Alexis can help with and your sample customers.</span>
          </fieldset>
        )}
        <div className="auth-field">
          <label htmlFor="su-name">Your name</label>
          <input id="su-name" autoComplete="name" value={f.name} onChange={set("name")} />
        </div>
        <div className="auth-field">
          <label htmlFor="su-email">Work email</label>
          <input id="su-email" type="email" autoComplete="username" value={f.email} onChange={set("email")} />
          <span className="auth-hint">At your company&apos;s own domain.</span>
        </div>
        <div className="auth-field">
          <label htmlFor="su-password">Choose a password</label>
          <input id="su-password" type="password" autoComplete="new-password" value={f.password} onChange={set("password")} />
          <span className="auth-hint">At least 10 characters, with a number.</span>
        </div>
        {error && <div className="auth-error" role="alert">{error}</div>}
        <button className="auth-submit" type="submit" disabled={busy || Object.values(f).some((v) => !v.trim()) || (offered.length > 0 && !lines.length)}>{busy ? "Sending…" : "Create account"}</button>
        <p className="auth-note">By creating an account you agree to the <a href="https://www.orkestra.africa/terms">Terms</a> and <a href="https://www.orkestra.africa/privacy">Privacy policy</a>.</p>
      </form>
    </AuthShell>
  );
}
