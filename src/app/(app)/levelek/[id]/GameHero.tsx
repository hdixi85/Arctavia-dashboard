'use client';
import Link from 'next/link';
import { Media, watchUrl } from '@/components/FeaturedGames';
import type { FeaturedVideo } from '@/lib/featured';
import type { ThreadMedia } from '@/lib/thread-media';
import type { GameCard } from '@/lib/game-cards';

/** Az appban nem játszható videók (a feltöltő letiltotta a beágyazást) linkként, címmel – Dani 2026-12-25: egyik videó se vesszen el. */
function VideoLinks({ videos }: { videos: FeaturedVideo[] }) {
  const ext = videos.filter((v) => v.kind !== 'store' && v.noEmbed);
  if (!ext.length) return null;
  return (
    <div className="stack small" style={{ gap: 4 }} data-testid="thread-video-links">
      {ext.map((v) => { const w = watchUrl(v); return <a key={w.href} className="lnk" href={w.href} target="_blank" rel="noopener noreferrer" style={{ overflowWrap: 'anywhere' }}>▶ {(v.kind !== 'store' && v.title) || 'Videó'} – megnyitás {w.label}</a>; })}
    </div>
  );
}

/** Játék-adatlap nélküli levélnél a levélben lévő videók. */
export function LetterVideos({ m }: { m: ThreadMedia }) {
  return (
    <article className="fcard gfcard thero" data-testid="letter-videos">
      <Media g={{ ...m, score: null }} />
      <div className="stack" style={{ gap: 6, padding: '10px 12px' }}><b className="small">Videók a levélből</b><VideoLinks videos={m.videos} /></div>
    </article>
  );
}

/**
 * Levélnézet – játékkártya felül (Dani 2026-12-18: „ha belemegyek egy levelezésbe, jó lenne látni a játék videókockáját is”; A-vázlat):
 * a Játékok fül kártyájának videója (bolti trailer, ill. a levélben linkelt YouTube / Vimeo; hang nélkül), név, Publisher Score, hol tartunk, linkek.
 */
export function GameHero({ g }: { g: GameCard }) {
  return (
    <article className="fcard gfcard thero" data-testid="thread-game-hero">
      {(g.videos.length > 0 || g.image) && <Media g={g} />}   {/* kép / videó nélkül nincs üres doboz */}
      <div className="stack" style={{ gap: 6, padding: '10px 12px' }}>
        <b style={{ fontSize: 17, overflowWrap: 'anywhere' }}>{g.name}</b>
        {g.meta && <div className="tiny muted">{g.meta}</div>}
        <div className="tiny" data-testid="thread-game-where"><b>Hol tartunk:</b> {g.stageLabel}{g.ballLabel && g.ballLabel !== '—' ? ` · ${g.ballLabel}` : ''}{g.nextStep ? ` · Következő lépés: ${g.nextStep}` : ''}</div>
        <VideoLinks videos={g.videos} />
        <div className="row small" style={{ gap: 14, flexWrap: 'wrap' }}>
          {g.videos[0] && g.videos[0].kind === 'store' && <a className="lnk" href={g.videos[0].page} target="_blank" rel="noopener noreferrer">Bolti oldal</a>}
          <Link className="lnk" href={`/jatekok/${g.id}`} data-testid="thread-game-link">◈ Játék adatlap ›</Link>
        </div>
      </div>
    </article>
  );
}
