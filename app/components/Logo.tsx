// Orchestra's logo mark (the looped "O"), drawn in the current text colour so it works in both themes.
export function LogoMark({ className = "logo-mark" }: { className?: string }) {
  return (
    <svg className={className} viewBox="179 194 594 612" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth={46}>
      <g transform="translate(500 500) scale(1.12) translate(-31.53 0)">
        <ellipse rx="200" ry="150" transform="rotate(-60)" />
        <circle cx="43.750" cy="-75.777" r="112.5" />
        <path d="M 43.750 36.723 A 650 650 0 0 0 250.000 3.132" />
      </g>
    </svg>
  );
}
