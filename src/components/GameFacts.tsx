import type { Card } from '@/lib/inbox';
import { reviewStrength, STRENGTH_SHORT } from '@/lib/review-strength';

const PRIO: Record<string, string> = { surgos: 'Magas', fontos: 'Közepes', alacsony: 'Alacsony' };
const VERDICT: Record<string, [string, string]> = { erdemes: ['Érdemes megnézni', 'b-ok'], nem: ['Nem nekünk való', 'b-bad'], bizonytalan: ['Bizonytalan', 'b-info'] };
const DL = /^(Build|itch\.io)$/;
const n = (x: number) => x.toLocaleString('hu-HU');

/** Ami egy pitchnél számít, egy pillantásra: játék, van-e letölthető build/demó, Steam-adat, prioritás. */
export function GameFacts({ c, compact = false }: { c: Card; compact?: boolean }) {
  const steam = c.store_check?.items.find((i) => i.steam)?.steam ?? null;
  const quest = c.store_check?.items.find((i) => i.quest)?.quest ?? null;
  const dl = (c.links ?? []).find((l) => DL.test(l.label));
  const store = (c.links ?? []).find((l) => /^(Steam|Quest store|PlayStation|Xbox|Nintendo|App Store|Google Play|Epic)$/.test(l.label));
  const norm = (x: string) => x.toLowerCase().replace(/^((re|fw|fwd)\s*:\s*)+/i, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const raw = steam?.name || c.topic || '';
  // ha a „téma” csak a tárgy megismétlése (nem játékról szól), nem írjuk ki még egyszer
  const game = raw && norm(raw) !== norm(c.subject) ? raw : '';
  const v = c.store_check ? VERDICT[c.store_check.verdict] : null;
  return (
    <div className="facts" data-testid="game-facts">
      <span className={`prio ${c.priority}`}>{PRIO[c.priority]}</span>
      {game && <span className="fact"><b>{game}</b></span>}
      <span className="fact">{dl ? <a className="lnk" href={dl.url} target="_blank" rel="noopener noreferrer">⬇ Letölthető</a> : <span className="muted">Nincs letöltés</span>}</span>
      {steam ? (
        <span className="fact">
          <a className="lnk" href={steam.url} target="_blank" rel="noopener noreferrer">Steam</a>{' '}
          {steam.reviews && steam.reviews.total > 0 ? `${steam.reviews.pct}% · ${n(steam.reviews.total)} ért.` : steam.comingSoon ? 'még nem jelent meg' : 'nincs értékelés'}
          {steam.reviews && steam.reviews.total > 0 && reviewStrength(steam.reviews.total).level <= 1 ? <span className="muted"> ({STRENGTH_SHORT[reviewStrength(steam.reviews.total).level]})</span> : null}
          {!compact && steam.price ? ` · ${steam.price}` : ''}
        </span>
      ) : store ? <span className="fact"><a className="lnk" href={store.url} target="_blank" rel="noopener noreferrer">{store.label}</a></span> : null}
      {quest && quest.rating != null && <span className="fact">Quest {quest.rating.toLocaleString('hu-HU')}★{quest.ratingCount != null ? ` · ${n(quest.ratingCount)}` : ''}</span>}
      {v && <span className={`badge ${v[1]}`} data-testid="store-verdict">{v[0]}</span>}
    </div>
  );
}
