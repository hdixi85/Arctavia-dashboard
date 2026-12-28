'use client';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { BAND_OPTS, PLAT_OPTS, filterOn, type GameTags, type QaFilter } from '@/lib/qa-filter';

/** Szűrő a javasolt játékokra, a kész tesztekre és a tesztfeladatokra. A választás a címben van, így egy feladat megnyitása után visszalépve megmarad. */
export function QaFilterBar({ f, shown, total }: { f: QaFilter; shown: number; total: number }) {
  const router = useRouter(), path = usePathname(), sp = useSearchParams();
  const go = (ch: Record<string, string>) => {
    const p = new URLSearchParams(sp.toString());
    for (const [k, v] of Object.entries(ch)) if (v) p.set(k, v); else p.delete(k);
    router.replace(`${path}${p.size ? `?${p}` : ''}`, { scroll: false });
  };
  const sel = (key: keyof QaFilter, label: string, opts: [string, string][]) => (
    <label className="field" style={{ flex: '1 1 96px', minWidth: 0 }}><span className="lbl">{label}</span>
      <select value={f[key] ?? ''} onChange={(e) => go({ [key]: e.target.value })} data-testid={`qa-f-${key}`} style={{ width: '100%' }}>
        <option value="">Mind</option>{opts.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
      </select></label>
  );
  return (
    <div className="card small stack" style={{ gap: 6 }} data-testid="qa-filter">
      <div className="row" style={{ gap: 6, alignItems: 'flex-end' }}>{sel('plat', 'Platform', PLAT_OPTS)}{sel('ps', 'Publisher Score', BAND_OPTS)}{sel('tp', 'Tesztpont', BAND_OPTS)}</div>
      {filterOn(f) && <div className="row tiny" style={{ gap: 6 }}><span role="status" data-testid="qa-f-count">{shown ? `${total} közül ${shown} látszik.` : 'Ezzel a szűrővel nincs találat.'}</span><span className="spacer" />
        <button className="btn ghost small" onClick={() => go({ plat: '', ps: '', tp: '' })} data-testid="qa-f-clear">Szűrő törlése</button></div>}
    </div>
  );
}

/** Platform és Publisher Score a kártyán. */
export function TagBadges({ t }: { t: GameTags }) {
  return <><span className="badge" data-testid="qa-tag-plat">{t.platLabel}</span><span className="badge" data-testid="qa-tag-ps">Publisher Score: {t.ps === null ? 'még nincs' : `${t.ps}/100`}</span></>;
}
