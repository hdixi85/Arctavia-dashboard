'use client';
import { GOAL_LABEL } from '@/lib/outreach-goals';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api } from '@/components/api';
import type { ResultRow, SearchRow } from '@/lib/influencers';
import type { YtLink } from '@/lib/influencers/discovery';
import { CHANNEL_LABEL, FOLLOWER_WORD, HARDWARE_LABEL, type Channel } from '@/lib/influencers/util';

const n = (x: number | null | undefined) => (x === null || x === undefined ? null : Number(x).toLocaleString('hu-HU'));
const day = (s: string | null) => (s ? new Date(s).toLocaleDateString('hu-HU') : null);
const CONF: Record<string, string> = { magas: 'magas', kozepes: 'közepes', alacsony: 'alacsony' };
const PHASE: Record<string, string> = { yt_search: 'YouTube-keresés', yt_enrich: 'YouTube-csatornák mérése', tw_games: 'Twitch-kategóriák', tw_collect: 'Twitch-adások gyűjtése', tw_enrich: 'Twitch-csatornák mérése', rank: 'rangsorolás' };
const KIND: Record<string, string> = { reszleges: 'Részleges (maszkolt)', email: 'E-mail', contact_page: 'Kapcsolati oldal', x: 'X', instagram: 'Instagram', discord: 'Discord', website: 'Weboldal' };

function YtLinkLine({ y }: { y: YtLink }) {
  if (y.status === 'megerositett') return (
    <div className="tiny" data-testid="inf-ytlink" data-status="megerositett">YouTube: <a className="lnk" href={y.url} target="_blank" rel="noopener noreferrer">{y.title}</a> – <b className="b-ok">megerősítve</b> <span className="muted">({y.evidence})</span>
      {' · '}feliratkozók: {y.subscribers !== null && y.subscribers !== undefined ? <b>{n(y.subscribers)}</b> : <span className="muted">rejtett</span>} <span className="muted">(YouTube API)</span>
      {y.avgViews !== null && y.avgViews !== undefined ? <> · átlag nézés <b>{n(y.avgViews)}</b> · medián <b>{n(y.medianViews)}</b> · {y.sampleN} videó <span className="muted">({y.viewsNote})</span></> : null}</div>);
  if (y.status === 'nem_megerositett') return (
    <div className="tiny" data-testid="inf-ytlink" data-status="nem_megerositett">Lehetséges YouTube-csatorna: <a className="lnk" href={y.url} target="_blank" rel="noopener noreferrer">{y.title}</a> <span className="b-warn">nem megerősített</span> <span className="muted">({y.how}) – a számait ezért nem vesszük át.</span></div>);
  return <div className="tiny muted" data-testid="inf-ytlink" data-status="nincs">YouTube-csatorna: nem találtunk ({y.how}).</div>;
}

export function Row({ r, rank, extra }: { r: ResultRow & { topics?: string; yt_link?: YtLink | null }; rank: number; extra?: React.ReactNode }) {
  return (
    <article className="card small stack" style={{ gap: 4 }} data-testid="inf-row">
      <div className="row" style={{ gap: 6, alignItems: 'baseline' }}>
        <span className="muted">#{rank}</span>
        <b style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>{r.url ? <a className="lnk" href={r.url} target="_blank" rel="noopener noreferrer">{r.name}</a> : r.name}</b>
        {r.known ? <span className="badge b-muted" data-testid="inf-known" title="Egy korábbi keresésben már megtaláltuk">már ismert · {day(r.first_seen_at)}</span> : <span className="badge b-ok" data-testid="inf-new">ÚJ</span>}
        {r.score !== null ? <span className="badge" title={r.why} data-testid="inf-score">{r.score} pont</span> : <span className="badge b-muted">nincs pont</span>}
      </div>
      <div className="tiny muted">{CHANNEL_LABEL[r.channel]}{r.url && !r.url_checked ? ' · a link a névből képezve, nem ellenőrzött' : ''} · adatbiztonság: {CONF[r.confidence] ?? r.confidence}{r.why ? ` · ${r.why}` : ''}</div>
      <dl className="kv small">
        <dt>{FOLLOWER_WORD[r.channel] === 'olvasó' ? 'Olvasottság' : FOLLOWER_WORD[r.channel] === 'feliratkozó' ? 'Feliratkozók' : 'Követők'}</dt>
        <dd data-testid="inf-followers">{r.followers !== null ? <><b>{n(r.followers)}</b> <span className="tiny muted">{r.followers_official ? `hivatalos (${r.followers_quote})` : <>nem hivatalos – forrás: {r.followers_source ? <a className="lnk" href={r.followers_source} target="_blank" rel="noopener noreferrer">„{r.followers_quote}”</a> : '—'}</>}{r.followers_at ? `, ${day(r.followers_at)}` : ''}</span></>
          : <span className="muted">{r.channel === 'sajto' ? 'nem mérhető' : 'nem ismert (nem nulla – nem találtunk ellenőrizhető számot)'}</span>}</dd>
        <dt>Nézettség</dt>
        <dd>{r.avg_views !== null ? <>átlag <b>{n(r.avg_views)}</b> · medián <b>{n(r.median_views)}</b> · {r.sample_n} tartalom <span className="tiny muted">({r.views_note})</span></> : <span className="muted">{r.views_note || 'nem mért'}</span>}</dd>
        <dt>Utolsó aktivitás</dt><dd>{day(r.last_activity) ?? <span className="muted">nem ismert</span>}</dd>
        {r.topics && <><dt>Témák</dt><dd className="small">{r.topics}</dd></>}
        <dt>Elérhetőség</dt>
        <dd data-testid="inf-contacts">{r.contacts.length ? r.contacts.map((c, i) => <div key={i}>{KIND[c.kind] ?? c.kind}: <b style={{ overflowWrap: 'anywhere' }}>{c.value}</b> <span className="tiny muted">(forrás: {c.source.startsWith('http') ? <a className="lnk" href={c.source.split(' ')[0]} target="_blank" rel="noopener noreferrer">{c.source.includes('(') ? c.source.slice(c.source.indexOf('(') + 1, -1) : new URL(c.source).hostname}</a> : c.source})</span></div>)
          : <span className="muted">nincs nyilvános elérhetőség</span>}</dd>
      </dl>
      {r.yt_link && <YtLinkLine y={r.yt_link} />}
      {r.relevance.length > 0 && <div className="tiny">Releváns tartalom: {r.relevance.map((x, i) => <span key={i}>{i ? ' · ' : ''}<a className="lnk" href={x.url} target="_blank" rel="noopener noreferrer">{x.title}</a>{x.date ? ` (${day(x.date)})` : ''}</span>)}</div>}
      <details className="tiny"><summary className="muted">Források ({r.sources.length}) és pontozás</summary>
        {r.sources.map((x, i) => <div key={i}><a className="lnk" href={x.url} target="_blank" rel="noopener noreferrer">{x.title}</a></div>)}
        <div className="muted" style={{ marginTop: 4 }}>{r.parts.map((p) => `${p.label} (${p.weight}): ${p.value === null ? 'nincs adat' : Math.round(p.value * 100) + '%'}`).join(' · ')}</div>
      </details>
      {extra}
    </article>
  );
}

type OkState = { status: string; draftId: string | null; note: string };
type GameOpt = { id: string; name: string };
// új creatornál az első megkeresés céljai (utánkövetés / köszönet csak korábbi megkeresés után; embargós anyaghoz időpont kell – azt a Lista fülről)
const GOALS: [string, string][] = (['bemutatkozas', 'tesztkulcs', 'preview', 'launch', 'fizetett', 'frissites'] as const).map((g) => [g, GOAL_LABEL[g]]);

/** „OK – felvesz és megkeres” (Dani 2026-12-18): Creator-listára + a Claude megírja a levelet; kiküldés csak a Megkeresésekben, az „Elküldöm” gombbal. */
function OkControl({ resultId, games, gameId, state }: { resultId: string; games: GameOpt[]; gameId: string | null; state?: OkState }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [game, setGame] = useState(gameId ?? '');
  const [goal, setGoal] = useState('bemutatkozas');
  const [brand, setBrand] = useState('arctavia');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  if (state?.status === 'chatre_var') return <div className="tiny b-info" data-testid="inf-ok-state" data-status="chatre_var">✍️ Felvéve a Creator-listára – a megkereső levelet a Claude írja (a következő futásban). Utána a Megkeresésekben látod, és te küldöd el.</div>;
  if (state?.status === 'kesz') return <div className="tiny b-ok" data-testid="inf-ok-state" data-status="kesz">✅ A levél kész – <Link className="lnk" href="/kreatorok/megkeresesek">Megkeresések</Link>: nézd át, és az „Elküldöm” gombbal küldd el.</div>;
  const skipped = state?.status === 'kihagyva' ? <div className="tiny b-warn" data-testid="inf-ok-state" data-status="kihagyva">A Claude nem írta meg: {state.note || 'kihagyta'}.</div> : null;
  if (!open) return <div className="stack" style={{ gap: 4 }}>{skipped}<div><button className="btn small" onClick={() => setOpen(true)} data-testid="inf-ok">👍 OK – felvesz és megkeres</button></div></div>;
  const send = async () => {
    setBusy(true); setMsg(null);
    const r = await api<{ error?: string; skipped?: string | null }>(`/api/influencers/results/${resultId}/ok`, 'POST', { gameId: game, goal, brand });
    setBusy(false);
    if (!r.ok) { setMsg(r.data.error ?? 'Nem sikerült.'); return; }
    if (r.data.skipped) { setMsg(`Felvéve a Creator-listára, de megkeresés nem készül: ${r.data.skipped}`); return; }
    router.refresh();
  };
  return (
    <div className="card small stack" style={{ gap: 6 }} data-testid="inf-ok-form">
      {skipped}
      <label className="small stack" style={{ gap: 2 }}>Melyik játékunkhoz?
        <select value={game} onChange={(e) => setGame(e.target.value)} aria-label="Játék" data-testid="inf-ok-game"><option value="">Válassz…</option>{games.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select></label>
      <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
        <label className="small stack" style={{ gap: 2 }}>Mit kérünk?<select value={goal} onChange={(e) => setGoal(e.target.value)} aria-label="Cél" data-testid="inf-ok-goal">{GOALS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
        <label className="small stack" style={{ gap: 2 }}>Kinek a nevében?<select value={brand} onChange={(e) => setBrand(e.target.value)} aria-label="Márka" data-testid="inf-ok-brand"><option value="arctavia">Arctavia</option><option value="xreal">XREAL Games</option></select></label>
      </div>
      <div className="tiny muted">Most semmi nem megy ki: a creator felkerül a Creator-listára, a levelet a Claude megírja (ár és díj nélkül), és eléd kerül a Megkeresésekben. Csak az „Elküldöm” gombbal megy ki (napi max. 25, Márk másolatban).</div>
      {msg && <div className="tiny b-warn" data-testid="inf-ok-msg">{msg}</div>}
      <div className="row" style={{ gap: 6 }}>
        <button className="btn small" disabled={!game || busy} onClick={send} data-testid="inf-ok-send">{busy ? 'Mentés…' : 'OK – kérem a levelet'}</button>
        <button className="btn ghost small" onClick={() => setOpen(false)}>Mégse</button>
      </div>
    </div>
  );
}

export function ResultsView({ d, sp, games = [], okStates = {}, canOk = false }: { d: { search: SearchRow; rows: ResultRow[]; counts: { channel: Channel; n: number }[] }; sp: { ch?: string; sort?: string }; games?: GameOpt[]; okStates?: Record<string, OkState>; canOk?: boolean }) {
  const router = useRouter();
  const s = d.search;
  const running = s.status === 'sorban' || s.status === 'fut';
  const api = s.kind === 'api';
  useEffect(() => { if (!running) return; const t = setInterval(() => router.refresh(), api ? 15000 : 5000); return () => clearInterval(t); }, [running, api, router]);
  const href = (p: Record<string, string | undefined>) => { const x = { ...sp, ...p }; const qs = Object.entries(x).filter(([, v]) => v).map(([k, v]) => `${k}=${encodeURIComponent(v!)}`).join('&'); return `/kreatorok/kereses/${s.id}${qs ? '?' + qs : ''}`; };
  const total = d.counts.reduce((a, c) => a + c.n, 0);
  const qs = Object.entries(sp).filter(([, v]) => v).map(([k, v]) => `${k}=${encodeURIComponent(v!)}`).join('&');
  return (
    <div className="stack" data-testid="inf-results">
      {s.demo && <div className="alert warn small" data-testid="inf-demo">DEMÓ – nincs AI-kulcs, ezek nem valódi influencerek, csak a felület kipróbálásához.</div>}
      <div className="card small">
        <b>{HARDWARE_LABEL[s.hardware]}</b> · {s.channels.map((c) => CHANNEL_LABEL[c] ?? c).join(', ')} · nyelv: {s.language}
        {s.game_id && <div className="tiny" data-testid="inf-game-line">Játékunk: <b>{games.find((g) => g.id === s.game_id)?.name ?? 'ismeretlen'}</b> – ehhez illő creatorokat kerestünk.</div>}
        <div className="tiny muted">{new Date(s.created_at).toLocaleString('hu-HU', { dateStyle: 'short', timeStyle: 'short' })} · {total} találat{s.searches ? ` · ${s.searches} webes keresés` : ''}{Number(s.cost_usd) ? ` · költség ≈ $${Number(s.cost_usd).toFixed(2)}` : ''}</div>
        {api && running && <div className="tiny b-info" data-testid="inf-running">Felderítés folyamatban – {PHASE[s.progress.phase ?? ''] ?? 'indul'}{Object.entries(s.progress.pool ?? {}).filter(([, v]) => v).map(([c, v]) => ` · ${CHANNEL_LABEL[c as Channel]}: ${v} jelölt`).join('')}. Több órát, nagy célnál több napot is igénybe vehet (a YouTube napi keretén belül); az oldal magától frissül.</div>}
        {api && s.progress.waiting && <div className="tiny b-warn" data-testid="inf-waiting-quota">{s.progress.waiting}</div>}
        {!api && running && <div className="tiny b-info" data-testid="inf-running">Fut… {s.progress.current ? `most: ${CHANNEL_LABEL[s.progress.current]}` : 'indul'} · kész: {(s.progress.done ?? []).length} / {s.channels.length} csatorna. Az oldal magától frissül.</div>}
        {s.status === 'hiba' && <div className="alert bad small">{s.error}</div>}
        {s.status === 'chatre_var' && <div className="alert info small" data-testid="inf-waiting">A keresés a chatre vár: az esti futás (hétköznap 19:10) elvégzi, vagy azonnal, ha a chatben szólsz („futtasd a creator-kéréseket”). Az eredmény magától betöltődik ide.</div>}
        {Object.entries(s.progress.errors ?? {}).map(([c, e]) => <div key={c} className="tiny b-bad">{CHANNEL_LABEL[c as Channel]}: {e}</div>)}
        {api && <div className="tiny muted" data-testid="inf-mode">Mély felderítés a hivatalos API-val (AI és költség nélkül) · cél csatornánként: {s.per_channel}
          {s.params?.queries?.length ? ` · YouTube-kulcsszavak: ${s.params.queries.join(', ')}` : ''}{s.params?.twitchGames?.length ? ` · Twitch-kategóriák: ${s.params.twitchGames.join(', ')}` : ''}
          {s.progress.tw?.missing?.length ? ` · nem található Twitch-kategória: ${s.progress.tw.missing.join(', ')}` : ''}. Csak az került be, akinek a célhardverre utaló friss tartalma van; a már ismertek „már ismert” jelölést kapnak.</div>}
        {api && (s.progress.notes ?? []).map((x, i) => <div key={i} className="tiny muted">{x}</div>)}
        {!api && <div className="tiny muted" data-testid="inf-mode">{s.refresh_known ? 'Mód: a már ismerteket is mutatja, frissített számokkal.' : 'Mód: csak új jelöltek.'}{Object.entries(s.progress.known ?? {}).filter(([, v]) => v).map(([c, v]) => ` ${CHANNEL_LABEL[c as Channel]}: ${v} már ismert ${s.refresh_known ? 'frissítve' : 'kihagyva'}.`).join('')}</div>}
        {Object.entries(s.progress.filtered ?? {}).filter(([, v]) => v).map(([c, v]) => <div key={c} className="tiny muted">{CHANNEL_LABEL[c as Channel]}: {v} jelölt kimaradt, mert nem volt hozzá forrás.</div>)}
      </div>
      <nav className="chips2" aria-label="Csatorna">
        <Link href={href({ ch: undefined })} className={`chip2 ${!sp.ch ? 'on' : ''}`} data-testid="inf-ch-all">Mind ({total})</Link>
        {s.channels.map((c) => <Link key={c} href={href({ ch: c })} className={`chip2 ${sp.ch === c ? 'on' : ''}`} data-testid={`inf-tab-${c}`}>{CHANNEL_LABEL[c]} ({d.counts.find((x) => x.channel === c)?.n ?? 0})</Link>)}
      </nav>
      <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
        <select aria-label="Rendezés" value={sp.sort ?? ''} onChange={(e) => router.push(href({ sort: e.target.value || undefined }))} style={{ width: 'auto' }} data-testid="inf-sort">
          <option value="">Fontossági sorrend (pontszám)</option><option value="kovetok">Követők szerint</option><option value="nezettseg">Átlagos nézettség szerint</option></select>
        <a className="btn ghost small" href={`/api/influencers/${s.id}/export${qs ? '?' + qs : ''}`} download data-testid="inf-export">Letöltés (CSV / Excel)</a>
      </div>
      {!sp.ch && <div className="tiny muted">A pontszám csatornán belül számol (a különböző platformok követőszámát nem hasonlítjuk össze); csatornánkénti rangsorhoz válassz fent csatornát.</div>}
      {d.rows.length === 0 && !running && <p className="empty">Nincs találat.</p>}
      {d.rows.map((r, i) => <Row key={r.id} r={r} rank={i + 1} extra={canOk && !s.demo ? <OkControl resultId={r.id} games={games} gameId={s.game_id ?? null} state={okStates[r.id]} /> : undefined} />)}
    </div>
  );
}
