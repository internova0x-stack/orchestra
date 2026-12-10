import { LogoMark } from "./Logo";

// The frame every sign-in page shares (Dec 3, Tomi: benchmarked against Stripe's sign-in): a brand band behind, the
// mark above the card, an optional line under it, and quiet Privacy and Terms links. Styles: `.auth-*` in globals.css.

export function AuthShell({ product, aside, wide = false, children }: { product?: string; aside?: React.ReactNode; wide?: boolean; children: React.ReactNode }) {
  return (
    <div className="auth-page">
      <div className="auth-backdrop" aria-hidden="true" />
      <main className={wide ? "auth-main auth-main-wide" : "auth-main"}>
        <div className="auth-brand"><LogoMark className="auth-mark" />Orkestra{product && <span className="auth-product">{product}</span>}</div>
        {children}
        {aside && <p className="auth-aside">{aside}</p>}
      </main>
      <footer className="auth-foot">
        <span>© Orkestra</span>
        <a href="https://www.orkestra.africa/privacy">Privacy</a>
        <a href="https://www.orkestra.africa/terms">Terms</a>
      </footer>
    </div>
  );
}

/** A card with only a heading and a message (an expired link, a page a dedicated copy doesn't have). */
export function AuthMessage({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="auth-card">
      <h1 className="auth-title">{title}</h1>
      <p className="auth-lead">{children}</p>
    </div>
  );
}

/** Where a company is in registering (Dec 5): its account, confirming its email, then its company details. Redrawn Dec 9
 *  (Tomi: "Apple level design"): numbered circles joined by a line, white on the brand band; a finished step's circle holds a
 *  check, the current one is solid. On a phone only the current step's name shows. Styles: `.reg-*` in globals.css. */
const REG_STEPS = ["Your account", "Confirm your email", "Your company"];
export function RegSteps({ at, company = true }: { at: 1 | 2 | 3; company?: boolean }) {
  // A company whose use case needs no company checks (Dec 10, `checksNeeded`) registers in two steps.
  const steps = company ? REG_STEPS : REG_STEPS.slice(0, 2);
  return (
    <ol className="reg-steps" aria-label={`Registration, step ${at} of ${steps.length}`}>
      {steps.map((s, i) => {
        const n = i + 1, done = n < at, on = n === at;
        return (
          <li key={s} className={done ? "done" : on ? "on" : ""} aria-current={on ? "step" : undefined}>
            <span className="reg-dot" aria-hidden="true">
              {done ? <svg viewBox="0 0 12 12" width="12" height="12"><path d="M2.5 6.2 5 8.6l4.5-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg> : n}
            </span>
            <span className="reg-label">{s}{done && <span className="sr-only"> (done)</span>}</span>
          </li>
        );
      })}
    </ol>
  );
}
