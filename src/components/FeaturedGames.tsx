'use client';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import type { FeaturedGame, FeaturedVideo } from '@/lib/featured';
import { needsProof, PROOF_TEXT, screenName, stageText } from '@/lib/ps-subs';
import { LEAD_HINT, LeadSwipe } from './LeadSwipe';

/** Kiemelt játékok a Publisher Score alapján (Dani 2026-12-16): legjobb 5 + „Összes játék”; a videó hang nélkül, magától indul, amikor a kártya látszik. */
const PRE: Record<FeaturedGame['prescreen'], { t: string; cls: string }> = {
  atment: { t: 'átment', cls: 'b-ok' },
  adat_kell: { t: 'adat kell', cls: 'b-warn' },
  nem_ment_at: { t: 'nem ment át', cls: 'b-bad' },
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

/**
 * Lejátszható forrás egy bolti videóhoz: MP4 → HLS a hls.js-sel (asztali Chrome / Firefox / Android: a kártya méretéhez illő minőség, kb. 360p –
 * a böngésző saját HLS-lejátszója a legnagyobbat, 1080p-t töltené, ellenőrizve 2026-12-17) → natív HLS (iPhone / Safari) → WebM, vagy null.
 */
type Src = { url: string; hlsjs: boolean };
const H264 = 'video/mp4; codecs="avc1.640029,mp4a.40.2"';
function playable(v: FeaturedVideo): Src | null {
  if (v.kind !== 'store') return null;
  const t = document.createElement('video');
  if (v.mp4 && t.canPlayType('video/mp4')) return { url: v.mp4, hlsjs: false };
  // A Steam 2025 óta csak HLS-t ad (a CDN engedi a böngészős lekérést: Access-Control-Allow-Origin: *, ellenőrizve 2026-12-17)
  const MS = (window as unknown as { MediaSource?: { isTypeSupported(t: string): boolean } }).MediaSource;
  if (v.hls && MS?.isTypeSupported(H264)) return { url: v.hls, hlsjs: true };
  if (v.hls && t.canPlayType('application/vnd.apple.mpegurl')) return { url: v.hls, hlsjs: false };
  if (v.webm && t.canPlayType('video/webm')) return { url: v.webm, hlsjs: false };
  return null;
}

/** A videó lejátszó oldala: link, ha a beágyazott lejátszás nem megy. */
export function watchUrl(v: FeaturedVideo): { href: string; label: string } {
  if (v.kind === 'store') return { href: v.page, label: v.store === 'quest' ? 'a Meta Quest oldalon' : v.store === 'sidequest' ? 'a SideQuest-adatlapon' : 'a Steamen' };
  if (v.kind === 'youtube') return { href: v.list ? `https://www.youtube.com/playlist?list=${v.id}` : `https://www.youtube.com/watch?v=${v.id}`, label: 'a YouTube-on' };
  return { href: v.page ?? `https://vimeo.com/${v.id}`, label: 'a Vimeón' };
}

/** Bolti trailer hang nélkül; ha a böngésző nem engedi az automatikus indítást (pl. iPhone energiatakarékos módban), egy ▶ gombbal indítható. */
function StoreVideo({ src, poster, onFail }: { src: Src; poster: string | undefined; onFail: () => void }) {
  const vref = useRef<HTMLVideoElement | null>(null);
  const [blocked, setBlocked] = useState(false);
  const fail = useRef(onFail);
  fail.current = onFail;
  useEffect(() => {
    const el = vref.current;
    if (!el) return;
    let gone = false;
    let hls: { destroy(): void } | null = null;
    el.muted = true; el.defaultMuted = true; el.setAttribute('muted', '');   // iPhone csak némított videót indít magától
    const start = () => el.play().then(() => { if (!gone) setBlocked(false); }).catch((e: unknown) => {
      if (!gone && (e as { name?: string })?.name === 'NotAllowedError') setBlocked(true);
    });
    if (src.hlsjs) {
      import('hls.js/light').then(({ default: Hls }) => {
        if (gone) return;
        if (!Hls.isSupported()) { fail.current(); return; }
        const h = new Hls({ capLevelToPlayerSize: true, maxBufferLength: 12, enableWorker: true });
        hls = h;
        h.on(Hls.Events.ERROR, (_e, d) => { if (d.fatal && !gone) fail.current(); });
        h.on(Hls.Events.MANIFEST_PARSED, () => { if (!gone) start(); });
        h.loadSource(src.url);
        h.attachMedia(el);
      }).catch(() => { if (!gone) fail.current(); });
    } else {
      el.src = src.url;
      start();
    }
    return () => { gone = true; hls?.destroy(); el.pause(); };
  }, [src.url, src.hlsjs]);
  return (
    <>
      <video ref={vref} className="fvid" data-testid="featured-video" data-hlsjs={src.hlsjs ? '1' : '0'} muted loop playsInline autoPlay preload="auto" poster={poster}
        onError={() => fail.current()} />
      {blocked && (
        <button type="button" className="fplay" data-testid="featured-play" aria-label="Videó indítása"
          onClick={() => { const el = vref.current; if (el) el.play().then(() => setBlocked(false)).catch(() => {}); }}>▶</button>
      )}
    </>
  );
}

/**
 * YouTube / Vimeo hivatalos beágyazott lejátszója. A YouTube-nál figyeljük a lejátszó hibajelzését (pl. a tulajdonos letiltotta a beágyazást – 101 / 150):
 * ilyenkor a következő videóra lépünk, vagy a link marad. (A YouTube beágyazott lejátszójának postMessage-jelzései, külső szkript betöltése nélkül.)
 */
function EmbedFrame({ v, title, onFail }: { v: Extract<FeaturedVideo, { kind: 'youtube' | 'vimeo' }>; title: string; onFail: () => void }) {
  const fref = useRef<HTMLIFrameElement | null>(null);
  const fail = useRef(onFail);
  fail.current = onFail;
  const yt = v.kind === 'youtube';
  const src = yt && typeof window !== 'undefined' ? `${v.src}&enablejsapi=1&origin=${encodeURIComponent(window.location.origin)}` : v.src;
  useEffect(() => {
    if (!yt) return;
    const onMsg = (e: MessageEvent) => {
      if (e.source !== fref.current?.contentWindow || !/^https:\/\/www\.youtube(-nocookie)?\.com$/.test(e.origin)) return;
      try {
        const d = JSON.parse(typeof e.data === 'string' ? e.data : '') as { event?: string };
        if (d.event === 'onError') fail.current();
      } catch { /* nem a lejátszó üzenete */ }
    };
    window.addEventListener('message', onMsg);
    return () => window.removeEventListener('message', onMsg);
  }, [yt]);
  const listen = () => {   // a lejátszó csak „feliratkozás” után küld jelzést
    if (!yt) return;
    let n = 0;
    const t = setInterval(() => {
      fref.current?.contentWindow?.postMessage(JSON.stringify({ event: 'listening', id: 1, channel: 'widget' }), 'https://www.youtube-nocookie.com');
      if (++n >= 8) clearInterval(t);
    }, 500);
  };
  return <iframe ref={fref} className="fvid" data-testid="featured-video" src={src} title={title} onLoad={listen}
    allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowFullScreen loading="lazy" referrerPolicy="strict-origin-when-cross-origin" />;
}

const vidKey = (v: FeaturedVideo) => (v.kind === 'store' ? `${v.store}:${v.hls ?? v.mp4 ?? v.webm}` : `${v.kind}:${v.id}`);

/** A kártya médiarésze (Ma kiemelt sáv és Játékok fül): bolti trailer / YouTube / Vimeo, kép, pont. */
/** scoreOf: a pont skálája (alapból 100). scoreTitle: a pont magyarázata (projektkereső: Projekt-pont). noImage: felirat, ha nincs kép és videó. */
export type MediaGame = Pick<FeaturedGame, 'name' | 'image' | 'videos' | 'mainStore'> & { score: number | null; scoreOf?: number; noImage?: string; scoreTitle?: string };
export function Media({ g }: { g: MediaGame }) {
  const [ref, vis] = useVisible<HTMLDivElement>();
  // Sorrend: a fő platform bolti trailere, a másik bolté, végül a levélben linkelt YouTube / Vimeo. Ami itt nem játszható vagy hibát jelez, azt átugorjuk.
  // Csak betöltés után döntünk (a szerver nem tudja, milyen böngésző).
  const [pick, setPick] = useState<{ v: FeaturedVideo; src: Src | null } | null>(null);
  const [failed, setFailed] = useState<string[]>([]);
  useEffect(() => {
    for (const v of g.videos) {
      if (failed.includes(vidKey(v))) continue;
      if (v.kind !== 'store' && v.noEmbed) continue;      // a tulajdonos nem engedi a beágyazást → borítókép + link
      if (v.kind !== 'store') { setPick({ v, src: null }); return; }
      const src = playable(v);
      if (src) { setPick({ v, src }); return; }
    }
    setPick(null);
  }, [g.videos, failed]);
  const failPick = () => { if (pick) setFailed((f) => (f.includes(vidKey(pick.v)) ? f : [...f, vidKey(pick.v)])); };
  const yt = g.videos.find((v): v is Extract<FeaturedVideo, { kind: 'youtube' | 'vimeo' }> => v.kind === 'youtube' && !v.list);
  const cover = g.videos.find((v) => v.kind === 'vimeo' && v.poster) as { poster?: string | null } | undefined;
  const img = g.image ?? cover?.poster ?? (yt ? `https://i.ytimg.com/vi/${yt.id}/hqdefault.jpg` : null);
  const bg = img ? { backgroundImage: `url("${img.replace(/"/g, '')}")` } : undefined;
  const first = g.videos[0];
  const link = !pick && first ? watchUrl(first) : null;
  return (
    <div ref={ref} className="fimg" style={bg} data-testid="featured-media" data-video={first ? (first.kind === 'store' ? first.store : first.kind) : 'none'} data-main={g.mainStore ?? ''} data-empty={!first && !g.image ? '' : undefined}>
      {pick?.src && vis && (
        <StoreVideo key={vidKey(pick.v)} src={pick.src} poster={g.image ?? (pick.v.kind === 'store' ? pick.v.poster : null) ?? undefined} onFail={failPick} />
      )}
      {pick && pick.v.kind !== 'store' && vis && <EmbedFrame key={vidKey(pick.v)} v={pick.v} title={`${g.name} – videó`} onFail={failPick} />}
      {link && <a className="ftrailer tiny" href={link.href} target="_blank" rel="noopener noreferrer" data-testid="featured-trailer-link">▶ Trailer {link.label}</a>}
      {!first && !g.image && <span className="tiny">{g.noImage ?? 'nincs kép (nincs bolti oldal)'}</span>}
      {g.score !== null && <span className="fscore"><span className="badge" data-testid="featured-score"
        title={g.scoreTitle ?? (g.scoreOf === 60 ? 'Publisher Score – felderítési szakasz: csak nyilvános adatból, a hiányzó adat 0' : 'Publisher Score (várható pont – a hiányzó adat átlagosnak számít)')}>{g.score}/{g.scoreOf ?? 100}</span></span>}
    </div>
  );
}

/** PC / VR címke a kép sarkában (Dani 2026-12-25). */
export const PlatformTag = ({ g }: { g: Pick<FeaturedGame, 'platform'> }) => <span className={`rstate ptf-${g.platform.kind}`} data-testid="featured-platform">{g.platform.label}</span>;

function Card({ g, open }: { g: FeaturedGame; /** a kártyára koppintva ide visz (adminnak a húzásos nézet) */ open?: string }) {
  return (
    <article className="fcard" data-testid="featured-card">
      <div className="rbox"><Media g={g} /><PlatformTag g={g} />{open && <Link href={open} className="fopen" aria-label={`${g.name || 'Névtelen játék'} – megnyitás`} data-testid="featured-open" />}</div>
      <div className="stack" style={{ gap: 6, padding: '10px 12px' }}>
        <Link href={open ?? g.href} style={{ textDecoration: 'none', color: 'inherit' }}><b style={{ fontSize: 16, overflowWrap: 'anywhere' }}>{g.name || 'Névtelen játék'}</b></Link>
        {g.stage && g.stage.stage < 3 && <div className="tiny muted" data-testid="featured-stage" title="A döntés ennek a lépésnek a pontjaiból számol (a még nem mérhető szempontok nélkül).">{stageText(g.stage)}</div>}
        {needsProof(g.stage) && <div className="tiny" data-testid="needs-proof">🎬 {PROOF_TEXT}</div>}
        <div className="chips2">
          <span className={`chip2 ${PRE[g.prescreen].cls}`} data-testid="featured-prescreen">{screenName(g.stage)}: {PRE[g.prescreen].t}</span>
          <span className="chip2" title="Adatbizalom: mennyi a szempontok mögött az ellenőrzött adat">Adatbizalom: {g.trust}%</span>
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
  );
}

/** A Ma oldal sávja: oldalra lapozható, húzásos döntés itt nincs (Dani 2026-12-26: „csak ha belekattintunk”). Adminnak a kártya a húzásos nézetet nyitja. */
export function FeaturedGames({ items, total, canChoose = false }: { items: FeaturedGame[]; total: number; canChoose?: boolean }) {
  if (!items.length) return null;
  return (
    <>
      {canChoose && <div className="tiny muted" data-testid="featured-hint">Lapozz oldalra; koppints egy játékra, ha döntenél róla.</div>}
      <div className="feat" data-testid="featured">
        {items.map((g) => <Card key={g.threadId} g={g} open={canChoose ? `/ma/lehetosegek?j=${g.threadId}` : undefined} />)}
        <Link href="/ma/lehetosegek" className="fcard fall" data-testid="featured-all"><b style={{ fontSize: 18 }}>Összes játék ({total})</b>
          <span className="small muted">pontszám szerint, az első szűrésen elbukottak a lista végén</span></Link>
      </div>
    </>
  );
}

/** Megnyitott játék (csak admin): egy kártya, húzással dönthető; a többire a nyilakkal lehet lépni. */
export function FeaturedDeck({ items, start }: { items: FeaturedGame[]; start: string }) {
  const [at, setAt] = useState(Math.max(0, items.findIndex((g) => g.threadId === start)));
  const g = items[at];
  if (!g) return null;
  return (
    <div className="stack fdeck" style={{ gap: 8 }} data-testid="featured-deck">
      <div className="tiny muted" data-testid="lead-hint">{LEAD_HINT}</div>
      <LeadSwipe key={g.threadId} threadId={g.threadId} name={g.name || 'Névtelen játék'} choice={g.choice} enabled><Card g={g} /></LeadSwipe>
      <div className="row" style={{ gap: 4 }}>
        <button type="button" className="pbtn" disabled={at === 0} onClick={() => setAt(at - 1)} aria-label="Előző játék" data-testid="deck-prev">‹</button>
        <span className="small" data-testid="deck-pos">{at + 1} / {items.length}</span>
        <button type="button" className="pbtn" disabled={at >= items.length - 1} onClick={() => setAt(at + 1)} aria-label="Következő játék" data-testid="deck-next">Következő ›</button>
        <span className="spacer" /><Link href="/ma/lehetosegek" className="pbtn accent" data-testid="deck-all">Összes játék ›</Link>
      </div>
    </div>
  );
}
