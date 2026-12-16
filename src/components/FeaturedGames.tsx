'use client';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import type { FeaturedGame, FeaturedVideo } from '@/lib/featured';

/** Kiemelt játékok a Publisher Score alapján (Dani 2026-12-16): legjobb 5 + „Összes játék”; a videó hang nélkül, magától indul, amikor a kártya látszik. */
const PRE: Record<FeaturedGame['prescreen'], { t: string; cls: string }> = {
  atment: { t: 'Előszűrés: átment', cls: 'b-ok' },
  adat_kell: { t: 'Előszűrés: adat kell', cls: 'b-warn' },
  nem_ment_at: { t: 'Előszűrés: nem ment át', cls: 'b-bad' },
};
/** egy szám (Dani 2026-12-16): a várható pont – a hiányzó részpont átlagosnak számít */
export const scoreBand = (g: Pick<FeaturedGame, 'score'>) => `${g.score}`;

/** Csak akkor tölt be / játszik le, amikor a kártya legalább félig látszik (mobilon kíméli az adatforgalmat, és egyszerre csak a látható szól). */
function useVisible<T extends Element>(): [React.RefObject<T | null>, boolean] {
  const ref = useRef<T | null>(null);
  const [vis, setVis] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(([e]) => setVis(e.isIntersecting && e.intersectionRatio >= 0.5), { threshold: [0, 0.5, 1] });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return [ref, vis];
}

/** A böngésző által lejátszható forrás egy bolti videóhoz (MP4 → HLS → WebM), vagy null. */
function playable(v: FeaturedVideo): string | null {
  if (v.kind !== 'store') return null;
  const t = document.createElement('video');
  return v.mp4 && t.canPlayType('video/mp4') ? v.mp4 : v.hls && t.canPlayType('application/vnd.apple.mpegurl') ? v.hls : v.webm && t.canPlayType('video/webm') ? v.webm : null;
}

function Media({ g }: { g: FeaturedGame }) {
  const [ref, vis] = useVisible<HTMLDivElement>();
  const vref = useRef<HTMLVideoElement | null>(null);
  // Sorrend: a fő platform bolti trailere, a másik bolté, végül a levélben linkelt YouTube / Vimeo. A Quest-trailer MP4 (mindenhol megy), a Steamé HLS
  // (iPhone / Safari natívan játssza; asztali Chrome nem) – ami itt nem játszható, azt átugorjuk. Csak betöltés után döntünk (a szerver nem tudja, milyen böngésző).
  const [pick, setPick] = useState<{ v: FeaturedVideo; src: string | null } | null>(null);
  const [failed, setFailed] = useState<string[]>([]);
  useEffect(() => {
    for (const v of g.videos) {
      if (v.kind !== 'store') { setPick({ v, src: null }); return; }
      const src = playable(v);
      if (src && !failed.includes(src)) { setPick({ v, src }); return; }
    }
    setPick(null);
  }, [g.videos, failed]);
  const storeSrc = pick?.v.kind === 'store' ? pick.src : null;
  const showStore = !!storeSrc && vis;
  useEffect(() => {
    const el = vref.current;
    if (!el) return;
    if (showStore) el.play().catch(() => { /* a böngésző letilthatja az automatikus lejátszást – ilyenkor a kép marad */ });
    else el.pause();
  }, [showStore]);
  const bg = g.image ? { backgroundImage: `url("${g.image.replace(/"/g, '')}")` } : undefined;
  const first = g.videos[0];
  const page = first?.kind === 'store' ? first : null;
  return (
    <div ref={ref} className="fimg" style={bg} data-testid="featured-media" data-video={first ? (first.kind === 'store' ? first.store : first.kind) : 'none'} data-main={g.mainStore ?? ''}>
      {showStore && (
        <video key={storeSrc} ref={vref} className="fvid" data-testid="featured-video" src={storeSrc!} muted loop playsInline autoPlay preload="auto"
          poster={g.image ?? (pick!.v.kind === 'store' ? pick!.v.poster : null) ?? undefined} onError={() => setFailed((f) => [...f, storeSrc!])} />
      )}
      {pick && pick.v.kind !== 'store' && vis && (
        <iframe className="fvid" data-testid="featured-video" src={pick.v.src} title={`${g.name} – videó`} allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowFullScreen loading="lazy" referrerPolicy="strict-origin-when-cross-origin" />
      )}
      {!pick && page && <a className="ftrailer tiny" href={page.page} target="_blank" rel="noopener noreferrer" data-testid="featured-trailer-link">▶ Trailer {page.store === 'quest' ? 'a Meta Quest oldalon' : 'a Steamen'}</a>}
      {!first && !g.image && <span className="tiny">nincs kép (nincs bolti oldal)</span>}
      <span className="fscore"><span className="badge" data-testid="featured-score" title="Publisher Score (várható pont – a hiányzó adat átlagosnak számít)">{scoreBand(g)}/100</span></span>
    </div>
  );
}

export function FeaturedGames({ items, total }: { items: FeaturedGame[]; total: number }) {
  if (!items.length) return null;
  return (
    <div className="feat" data-testid="featured">
      {items.map((g) => (
        <article key={g.threadId} className="fcard" data-testid="featured-card">
          <Media g={g} />
          <div className="stack" style={{ gap: 6, padding: '10px 12px' }}>
            <Link href={g.href} style={{ textDecoration: 'none', color: 'inherit' }}><b style={{ fontSize: 16, overflowWrap: 'anywhere' }}>{g.name || 'Névtelen játék'}</b></Link>
            <div className="chips2">
              <span className={`chip2 ${PRE[g.prescreen].cls}`} data-testid="featured-prescreen">{PRE[g.prescreen].t}</span>
              <span className="chip2" title="Adatbizalom: mennyi a szempontok mögött az ellenőrzött adat">Adatbizalom: {g.trust}%</span>
              {g.vr && <span className="chip2">VR</span>}
              {g.genres.map((x) => <span key={x} className="chip2">{x}</span>)}
              {g.price && <span className="chip2">{g.price}</span>}
              {g.reviews && <span className="chip2">Steam: {g.reviews}</span>}
            </div>
            {g.pros.length > 0 && <div className="small"><b>Erősség:</b> {g.pros.join(' · ')}</div>}
            {g.risks.length > 0 && <div className="small"><b>Kockázat:</b> {g.risks.join(' · ')}</div>}
            <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
              <Link className="lnk small" href={g.href}>Részletek</Link>
              {g.links.map((l) => <a key={l.label} className="lnk small" href={l.url} target="_blank" rel="noopener noreferrer">{l.label}</a>)}
            </div>
          </div>
        </article>
      ))}
      <Link href="/ma/lehetosegek" className="fcard fall" data-testid="featured-all">
        <b style={{ fontSize: 18 }}>Összes játék ({total})</b>
        <span className="small muted">pontszám szerint, az előszűrésen elbukottak a lista végén</span>
      </Link>
    </div>
  );
}
