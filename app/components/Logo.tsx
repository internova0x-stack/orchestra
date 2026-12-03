// Orkestra's logo mark (the looped "O"). It is painted in the current text colour through a mask (globals.css,
// .logo-mark and .workspace-mark), so it follows both themes.
export function LogoMark({ className = "logo-mark" }: { className?: string }) {
  return <span className={className} aria-hidden="true" />;
}
