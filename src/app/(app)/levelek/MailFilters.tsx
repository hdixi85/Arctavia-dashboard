import Link from 'next/link';
import type { CardOpts } from '@/lib/inbox';

/** Keresés és további szűrők a Levelek oldalon (V1.8 5.1): sima űrlap (JavaScript nélkül is működik), az URL-be kerül, így menthető. */
export function MailFilters({ view, opts }: { view: string; opts: CardOpts }) {
  const active = !!(opts.q || opts.ki || opts.ma || opts.ido);
  return (
    <details className="card small" open={active} data-testid="mail-filters">
      <summary><b>🔍 Keresés és szűrők</b>{active && <span className="badge b-warn" style={{ marginLeft: 6 }} data-testid="mail-filters-on">szűrve</span>}</summary>
      <form method="get" action="/levelek" style={{ display: 'grid', gap: 8, marginTop: 8 }}>
        <input type="hidden" name="f" value={view} />
        <input type="search" name="q" defaultValue={opts.q ?? ''} maxLength={100} placeholder="Tárgy, feladó, projekt…" aria-label="Keresés a levelek között" data-testid="mail-search" />
        <label className="row" style={{ gap: 6 }}>Ki válaszolt?
          <select name="ki" defaultValue={opts.ki ?? ''} data-testid="mail-ki">
            <option value="">Mindegy</option>
            <option value="ai">AI megválaszolta (önálló küldés)</option>
            <option value="ember">Ember megválaszolta</option>
          </select>
        </label>
        <label className="row" style={{ gap: 6 }}><input type="checkbox" name="ma" value="1" defaultChecked={!!opts.ma} data-testid="mail-ma" /> Csak a mai levelek</label>
        <label className="row" style={{ gap: 6 }}><input type="checkbox" name="rend" value="ido" defaultChecked={!!opts.ido} data-testid="mail-ido" /> Időrendben (a legfrissebb elöl, nem fontosság szerint)</label>
        <div className="row" style={{ gap: 6 }}>
          <button type="submit" className="btn primary small" data-testid="mail-filter-go">Szűrés</button>
          {active && <Link className="btn ghost small" href={`/levelek?f=${view}`} data-testid="mail-filter-clear">Szűrők törlése</Link>}
        </div>
      </form>
    </details>
  );
}
