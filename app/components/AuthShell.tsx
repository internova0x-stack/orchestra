import { LogoMark } from "./Logo";

// The frame every sign-in page shares (Dec 3, Tomi: benchmarked against Stripe's sign-in): a brand band behind, the
// mark above the card, an optional line under it, and quiet Privacy and Terms links. Styles: `.auth-*` in globals.css.

export function AuthShell({ product, aside, children }: { product?: string; aside?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="auth-page">
      <div className="auth-backdrop" aria-hidden="true" />
      <main className="auth-main">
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
