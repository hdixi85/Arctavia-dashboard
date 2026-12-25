/** Beállítás-szakasz, ami összecsukható (2026-12-25, menü 2. lépés). A #horgony-link kinyitja és odagörget (SettingsHashTab). */
export function Sec({ title, id, open = false, note, children }: { title: string; id?: string; open?: boolean; note?: React.ReactNode; children: React.ReactNode }) {
  return (
    <details className="set-sec" id={id} open={open} data-testid="set-sec">
      <summary><span className="section-title">{title}</span>{note && <span className="tiny">{note}</span>}</summary>
      <div className="stack">{children}</div>
    </details>
  );
}
