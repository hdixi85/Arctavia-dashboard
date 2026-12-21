import { Status, type StatusKind } from '@/components/Toggle';

export type OverviewRow = { label: string; kind: StatusKind; text: string; href: string };

/**
 * „Mi fut most?” – egy helyen minden kapcsoló és folyamat állapota (Dani 2026-12-21: „legyen jelezve mi fut, mi nem, vagy mi fut hibára”).
 * Zöld = fut / bekapcsolva · Piros = ki / leállítva · Narancs ⚠ = hibára futott, elakadt vagy nincs kapcsolat · Szürke = demó / vár.
 * Csak megjelenítés; a sor a beállítás helyére visz.
 */
export function RunningOverview({ rows }: { rows: OverviewRow[] }) {
  const bad = rows.filter((r) => r.kind === 'hiba').length;
  return (
    <section className="card running" data-testid="running-overview">
      <div className="row" style={{ gap: 8 }}>
        <b>Mi fut most?</b><span className="spacer" />
        {bad > 0 ? <Status kind="hiba">{bad} gond</Status> : <Status kind="fut">Minden rendben</Status>}
      </div>
      <ul className="running-list">
        {rows.map((r) => (
          <li key={r.label}><a href={r.href} data-testid="running-row" data-status={r.kind}><span>{r.label}</span><Status kind={r.kind}>{r.text}</Status></a></li>
        ))}
      </ul>
      <div className="tiny muted">Zöld: fut · Piros: ki / leállítva · Narancs ⚠: hibára futott vagy elakadt · Szürke: demó / vár. Koppints egy sorra a beállításhoz.</div>
    </section>
  );
}
