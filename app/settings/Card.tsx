// A section of a Settings page, marked out as its own card (Dec 5, Tomi: "each section being marked out properly").
export function SetCard({ title, intro, id, children }: { title: string; intro?: React.ReactNode; id?: string; children: React.ReactNode }) {
  return (
    <section className="set-card" id={id} aria-labelledby={id ? `${id}-h` : undefined}>
      <header className="set-card-head">
        <h3 id={id ? `${id}-h` : undefined}>{title}</h3>
        {intro && <p>{intro}</p>}
      </header>
      <div className="set-card-body">{children}</div>
    </section>
  );
}
