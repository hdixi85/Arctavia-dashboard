'use client';
import { useState } from 'react';
import { Note, useAct } from './MarketingPlan';
import { CHANNEL_LABEL, type Channel } from '@/lib/marketing-plan-shared';
import { Decide, decided, LinkImport, Pub, PublishBox, Trust, VideoMode } from './VideoPublish';
import { VideoUpload } from './VideoUpload';
import type { PubView } from '@/lib/video-results';
import type { GameVideos, IdeaRow, VideoView } from '@/lib/marketing-video';
import { avgShot, canReview, clock, CRITERIA, HOOK_TYPES, IDEA_STATUS_LABEL, MIN_VIDEOS, type PlatformLearning, SENTIMENT, type Sentiment, SEVERITY, TAGS, VERDICTS, VIDEO_STATUS_LABEL } from '@/lib/marketing-video-shared';

/** Videók (V1.8 13., 14.1; Dani 2026-12-23): heti ötlet → ti felveszitek → pontozás kiposztolás előtt → tanulás a kint lévőkből. Videótár, jóváhagyás, kitétel: Dani 2026-12-29. */
type AssetOpt = { id: string; title: string; url: string };
const hu = (n: number) => Math.round(n).toLocaleString('hu-HU');
const dec = (n: number) => String(n).replace('.', ',');
const BADGE = { mehet: 'b-ok', javitas: 'b-warn', ne: 'b-bad' } as const;
const DROPBOX = 'Dropboxban a videó mellett: Megosztás → Link másolása.';

function Idea({ i }: { i: IdeaRow }) {
  const { busy, msg, act } = useAct();
  const [ask, setAsk] = useState(false), [note, setNote] = useState('');
  const go = (body: unknown, ok: string) => act(`/api/marketing/ideas/${i.id}`, 'POST', body, ok);
  if (i.status === 'claude_irja') return <div className="card small muted" data-testid="mv-idea" data-status={i.status}>A Claude a következő munkanapi futásában ír egy videóötletet.</div>;
  return (
    <div className="card stack" style={{ gap: 8 }} data-testid="mv-idea" data-status={i.status}>
      <div className="row"><b>{i.title}</b><span className="spacer" /><span className={`badge ${i.status === 'uj' ? 'b-warn' : 'b-ok'}`}>{IDEA_STATUS_LABEL[i.status]}</span></div>
      <div className="small">{CHANNEL_LABEL[i.channel as Channel]} · {i.length_s} mp</div>
      <div className="small"><b>Így kezdődjön:</b> {i.hook}</div>
      {i.overlay && <div className="small"><b>Felirat a videón:</b> {i.overlay}</div>}
      <div className="small"><b>Ezt vegyétek fel:</b> {i.record}</div>
      <details className="box"><summary className="small">Jelenetek ({i.shots.length})</summary>
        <ol className="small" style={{ margin: '4px 0 0 18px', padding: 0 }}>{i.shots.map((s, n) => <li key={n}>{s.what} <span className="muted">({dec(s.seconds)} mp)</span></li>)}</ol></details>
      <div className="small"><b>Miért ez:</b> {i.why}</div>
      <div className="tiny muted" data-testid="mv-idea-basis">{i.from_data ? 'A saját videóitok számaira épül.' : 'Még nincs elég mért saját videó, ezért általános elvekre épül.'}</div>
      <Note msg={msg} id="mv-idea-msg" />
      {ask ? <div className="stack" style={{ gap: 6 }}>
        <div className="field"><label htmlFor={`n${i.id}`}>Milyen legyen helyette? (nem kötelező)</label><input id={`n${i.id}`} type="text" value={note} onChange={(e) => setNote(e.target.value)} data-testid="mv-idea-note" /></div>
        <div className="row"><button className="btn primary small" disabled={busy} onClick={() => go({ action: 'another', note }, 'A Claude ír helyette másikat.')} data-testid="mv-idea-another-save">Másikat kérek</button><button className="btn ghost small" onClick={() => setAsk(false)}>Mégse</button></div></div>
        : (i.status === 'uj' || i.status === 'felvesszuk') && <div className="row" style={{ gap: 6 }}>
          {i.status === 'uj' && <button className="btn primary small" disabled={busy} onClick={() => go({ action: 'record' }, 'Rendben. Ha kész a videó, itt lent pontoztasd.')} data-testid="mv-idea-record">Felvesszük</button>}
          <button className="btn ghost small" onClick={() => setAsk(true)} data-testid="mv-idea-another">Másikat kérek</button>
          <button className="btn ghost small" disabled={busy} onClick={() => go({ action: 'drop' }, 'Elvetve.')}>Nem kell</button></div>}
    </div>
  );
}

type Ctx = { mode: 'gomb' | 'terv' | 'auto'; admin: boolean; approver: boolean; channels: Channel[]; youtube: string | null; pubs: PubView[] };
function Video({ v, onFixed, ctx }: { v: VideoView; onFixed?: () => void; ctx?: Ctx }) {
  const { busy, msg, act } = useAct();
  const [link, setLink] = useState('');
  const go = (body: unknown, ok: string) => act(`/api/marketing/videos/${v.id}`, 'POST', body, ok);
  const r = v.result, m = v.measures, pubs = ctx?.pubs.filter((p) => p.video_id === v.id) ?? [], playable = v.file?.status === 'kesz' && v.file_id;
  return (
    <div className="card stack" style={{ gap: 8 }} data-testid="mv-video" data-status={v.status} data-kind={v.kind}>
      <div className="row"><b>{v.title}</b><span className="spacer" />{v.status === 'kesz' && v.verdict ? <span className={`badge ${BADGE[v.verdict]}`} data-testid="mv-verdict">{v.kind === 'uj' ? `${VERDICTS[v.verdict]} · ` : ''}{v.score} pont</span> : <span className={`badge ${v.status === 'hiba' ? 'b-bad' : 'b-info'}`}>{VIDEO_STATUS_LABEL[v.status]}</span>}</div>
      <div className="tiny muted">{CHANNEL_LABEL[v.channel]}{m ? ` · ${dec(Math.round(m.durationS * 10) / 10)} mp · kb. ${m.cuts} vágás · egy snitt átlagosan kb. ${dec(avgShot(m))} mp` : ''}{v.prev_score !== null && v.score !== null ? ` · az előző változat ${v.prev_score} pont volt` : ''}</div>
      {playable && <video controls playsInline preload="metadata" src={`/api/media/${v.file_id}`} style={{ width: '100%', maxHeight: 420, borderRadius: 12, background: '#000' }} data-testid="mv-player" />}
      {v.file?.status === 'torolve' && <div className="tiny muted">A videófájlt 90 nappal a kitétel után töröltem a tárhelyről.</div>}
      {v.status === 'hiba' && <div className="alert bad small" data-testid="mv-error">{v.error}</div>}
      {r && <>
        <div className="small" data-testid="mv-diagnosis">{r.diagnosis}</div>
        {r.versus && <div className="small" data-testid="mv-versus"><b>A versenytársak trailereihez képest:</b> {r.versus}</div>}
        {r.critical && v.kind === 'uj' && <div className="alert bad small"><b>Így nem mehet ki:</b> {r.critical}</div>}
        {r.changes && <div className="small"><b>Az előzőhöz képest:</b> {r.changes}</div>}
        {v.kind === 'uj' && r.fixes.length > 0 && <div className="small" data-testid="mv-fixes"><b>Ezt javítsátok:</b>
          <ul style={{ margin: '4px 0 0 18px', padding: 0 }}>{r.fixes.map((f, n) => <li key={n}><b>{clock(f.from)}–{clock(f.to)}</b> {f.fix} <span className="muted">– {f.problem} ({SEVERITY[f.severity].toLowerCase()})</span></li>)}</ul></div>}
        <details className="box" data-testid="mv-details"><summary className="small">Részletes pontok</summary>
          <div className="stack" style={{ gap: 6, marginTop: 6 }}>
            {CRITERIA.map((c) => <div key={c.key} className="small"><b>{c.label}: {v.scores![c.key].points} / {c.max}</b><div className="tiny muted">{v.scores![c.key].why}</div></div>)}
            {r.promise && <div className="small"><b>Mit hisz el belőle a néző:</b> {r.promise}</div>}
            {r.risks && <div className="small"><b>Mit érthet félre:</b> {r.risks}</div>}
            {r.uncertain && <div className="small"><b>Amit nem tudtam megállapítani:</b> {r.uncertain}</div>}
            <div className="tiny muted">Kezdés: {HOOK_TYPES[r.hookType].toLowerCase()} · téma: {r.tags.map((t) => TAGS[t].toLowerCase()).join(', ')}</div>
            {r.segments.length > 0 && <ul className="tiny" style={{ margin: '0 0 0 18px', padding: 0 }}>{r.segments.map((s, n) => <li key={n}>{clock(s.from)}–{clock(s.to)} {s.what}</li>)}</ul>}
          </div></details>
        {v.kind === 'uj' && (r.hooks.length > 0 || r.title || r.caption) && <details className="box"><summary className="small">Másik kezdés, cím és szöveg</summary>
          <div className="stack small" style={{ gap: 6, marginTop: 6 }}>
            {r.hooks.map((h, n) => <div key={n}>{n + 1}. {h.what}{h.overlay && <> – felirat: „{h.overlay}”</>}</div>)}
            {r.title && <div><b>Cím:</b> {r.title}</div>}{r.caption && <div style={{ whiteSpace: 'pre-wrap' }}><b>Szöveg:</b> {r.caption}</div>}</div></details>}
        {r.themes.length > 0 && <details className="box"><summary className="small">Mit írtak a nézők</summary>
          <ul className="small" style={{ margin: '4px 0 0 18px', padding: 0 }}>{r.themes.map((t, n) => <li key={n}>{t.label} – {SENTIMENT[t.sentiment as Sentiment]}, {t.count} hozzászólás{t.count < 3 ? ' (egyedi jelzés)' : ''}{t.quotes[0] && <div className="tiny muted">„{t.quotes[0]}”</div>}</li>)}</ul></details>}
      </>}
      {v.hasComments && <div className="tiny muted">A bemásolt kommentek az átnézés után törlődnek.</div>}
      <Note msg={msg} id="mv-video-msg" />
      {v.kind === 'uj' && v.status === 'kesz' && ctx && !v.file_id && <div className="tiny muted">Kitenni innen csak a videótárba feltöltött videót lehet. Töltsd fel a fájlt.</div>}
      {v.kind === 'uj' && v.status === 'kesz' && v.file_id && ctx?.approver && <Decide v={v} admin={ctx.admin} />}
      {v.kind === 'uj' && v.status === 'kesz' && v.file_id && ctx && !ctx.approver && <div className="tiny muted">{v.human ? decided(v) : 'Az admin vagy a felelős marketinges jóváhagyására vár.'}</div>}
      {ctx?.approver && !ctx.admin && v.human === 'nem' && v.human_admin && <div className="tiny muted">Az admin utasította el, ezért csak ő engedheti ki.</div>}
      {ctx?.approver && !ctx.admin && v.human === 'igen' && playable && pubs.length === 0 && <div className="tiny muted">{ctx.mode === 'gomb' ? 'Kitenni az admin tudja.' : ctx.mode === 'terv' ? 'A YouTube-ra a jóváhagyott heti csomag szerint magától kimegy; gombbal kitenni az admin tudja.' : 'A YouTube-ra magától kimegy; máshová az admin teszi ki.'}</div>}
      {pubs.map((p) => <Pub key={`${p.id}${p.status}`} p={p} admin={ctx!.admin} fileId={playable ? v.file_id : null} />)}
      {ctx?.admin && v.human === 'igen' && playable && <PublishBox v={v} channels={ctx.channels} pubs={pubs} youtube={ctx.youtube} />}
      {v.status === 'hiba' && <div className="stack" style={{ gap: 6 }}>
        {!v.file_id && <div className="field"><label htmlFor={`f${v.id}`}>Új link a videófájlhoz (ha a régi rossz)</label><input id={`f${v.id}`} type="text" inputMode="url" value={link} onChange={(e) => setLink(e.target.value)} /></div>}
        <button className="btn small" disabled={busy} onClick={() => go({ action: 'retry', fileUrl: link }, 'A Claude újra megnézi.')} data-testid="mv-retry">Nézd meg újra</button></div>}
      <div className="row" style={{ gap: 6 }}>
        {v.kind === 'uj' && v.status === 'kesz' && v.verdict !== 'mehet' && v.human !== 'igen' && onFixed && <button className="btn primary small" onClick={onFixed} data-testid="mv-fixed">Kész a javított változat</button>}
        {!v.file_id && <a className="btn ghost small" href={v.file_url} target="_blank" rel="noopener noreferrer">Videó ↗</a>}
        {playable && <a className="btn ghost small" href={`/api/media/${v.file_id}?letoltes=1`}>Letöltés</a>}
        {v.post_url && <a className="btn ghost small" href={v.post_url} target="_blank" rel="noopener noreferrer">A poszt ↗</a>}
        <button className="btn ghost small" disabled={busy} onClick={() => confirm(`Leveszed a listáról: ${v.title}?`) && go({ action: 'archive' }, 'Levéve.')}>Levétel</button>
      </div>
    </div>
  );
}

function Learning({ l }: { l: PlatformLearning }) {
  return (
    <div className="card stack" style={{ gap: 6 }} data-testid="mv-learning" data-channel={l.channel}>
      <b>{CHANNEL_LABEL[l.channel]}</b>
      {l.median === null ? <div className="small muted" data-testid="mv-missing">{l.n} mért videó. Összehasonlításhoz legalább {MIN_VIDEOS} kell, még {l.missing} hiányzik.</div> : <>
        <div className="small">A középső videó {hu(l.median)} nézést kapott ({l.n} videó, {l.basis === '7nap' ? '7 nap alatt' : 'a mai állás szerint'}).</div>
        {l.comparisons.length === 0 && <div className="small muted">Még nincs olyan különbség, amelynek mindkét oldalán van legalább 3 videó.</div>}
        {l.comparisons.map((c) => <div key={c.key} className="small" data-testid="mv-comparison">Többen nézték: <b>{c.better.label}</b> – {hu(c.better.median)} ({c.better.n} videó), szemben: {c.worse.label} – {hu(c.worse.median)} ({c.worse.n} videó)</div>)}
        <details className="box"><summary className="small">Videók sorrendben</summary><ol className="small" style={{ margin: '4px 0 0 18px', padding: 0 }}>{l.videos.map((v) => <li key={v.id}>{v.title} – {hu(v.views)}{v.ratio !== null ? ` (a középső ${dec(v.ratio)}-szerese)` : ''}</li>)}</ol></details>
        <div className="tiny muted">Ez együttjárás, nem bizonyíték.{l.basis === 'mai' ? ' A videók nem egyidősek, a régebbinek több ideje volt nézést gyűjteni.' : ''}</div></>}
    </div>
  );
}

const NEW = { title: '', channel: '' as Channel | '', fileUrl: '', caption: '', assetId: '', prevId: '', ideaId: '' };
const OLD = { title: '', fileUrl: '', postUrl: '', publishedAt: '', views: '', likes: '', comments: '', shares: '', saves: '', text: '' };
const NUMS = [['views', 'Nézés'], ['likes', 'Lájk'], ['comments', 'Komment'], ['shares', 'Megosztás'], ['saves', 'Mentés']] as const;
const int = (s: string) => { const t = s.replace(/[\s.\u00a0\u202f]/g, ''); return t === '' ? null : /^\d+$/.test(t) ? Number(t) : NaN; };

export function MarketingVideos({ gameId, d, channels, assets, admin, approver, pubs, youtube, store, mode, hour }: { gameId: string; d: GameVideos; channels: Channel[]; assets: AssetOpt[]; admin: boolean; approver: boolean; pubs: PubView[]; youtube: string | null; store: boolean; mode: 'gomb' | 'terv' | 'auto'; hour: number }) {
  const { busy, msg, setMsg, act } = useAct();
  const [f, setF] = useState({ ...NEW, channel: channels[0] ?? '' }), [o, setO] = useState(OLD);
  const [fix, setFix] = useState<{ id: string; title: string; channel: Channel; caption: string } | null>(null), [openUp, setOpenUp] = useState(false);
  const ctx: Ctx = { mode, admin, approver, channels, youtube, pubs };
  const [openNew, setOpenNew] = useState(false), [openOld, setOpenOld] = useState(false);
  const url = `/api/marketing/games/${gameId}/videos`;
  const news = d.videos.filter((v) => v.kind === 'uj'), olds = d.videos.filter((v) => v.kind === 'regi');
  const superseded = new Set(news.map((v) => v.prev_id).filter(Boolean));
  const live = d.ideas.filter((i) => i.status !== 'kesz');
  const a = assets.find((x) => x.id === f.assetId);
  const saveNew = async () => {
    if (await act(url, 'POST', { kind: 'uj', title: f.title, channel: f.channel, fileUrl: f.fileUrl, caption: f.caption, assetId: f.assetId || null, prevId: f.prevId || null, ideaId: f.ideaId || null }, 'Felvéve. A Claude a következő munkanapi futásában megnézi.')) { setF({ ...NEW, channel: channels[0] ?? '' }); setOpenNew(false); }
  };
  const saveOld = async () => {
    const metrics = Object.fromEntries(NUMS.map(([k]) => [k, int(o[k])]));
    if (Object.values(metrics).some((x) => Number.isNaN(x))) return setMsg({ t: 'bad', m: 'A számokhoz csak számjegyet írj (pl. 12400).' });
    if (await act(url, 'POST', { kind: 'regi', title: o.title, fileUrl: o.fileUrl, postUrl: o.postUrl, publishedAt: o.publishedAt || null, metrics, comments: o.text }, 'Felvéve. A Claude a következő munkanapi futásában megnézi.')) { setO(OLD); setOpenOld(false); }
  };
  const fixed = (v: VideoView) => { if (store) { setFix({ id: v.id, title: v.title, channel: v.channel, caption: v.caption }); setOpenUp(true); setTimeout(() => document.getElementById('mv-up')?.scrollIntoView({ block: 'start' }), 50); return; } setF({ title: v.title, channel: v.channel, fileUrl: '', caption: v.caption, assetId: '', prevId: v.id, ideaId: '' }); setOpenNew(true); setTimeout(() => document.getElementById('mv-new')?.scrollIntoView({ block: 'start' }), 50); };
  return (
    <div className="stack" data-testid="mk-videos">
      <Note msg={msg} id="mv-msg" />
      <h2 style={{ margin: 0 }}>Videóötlet</h2>
      {live.map((i) => <Idea key={`${i.id}${i.status}`} i={i} />)}
      {live.length === 0 && <div className="card stack" data-testid="mv-no-idea"><div className="small muted">{d.active ? 'Most nincs ötlet. Csütörtökönként magától kérek egyet a következő hétre.' : 'Ötlet akkor készül, ha a játék profilja aktív.'}</div>
        {d.active && <div><button className="btn small" disabled={busy} onClick={() => act(`/api/marketing/games/${gameId}/ideas`, 'POST', {}, 'A Claude a következő munkanapi futásában megírja.')} data-testid="mv-idea-ask">Kérek egy ötletet</button></div>}</div>}

      <h2 id="mv-new" style={{ margin: 0 }}>Videóitok</h2>
      <div className="tiny muted" data-testid="mv-queue">Ezen a héten a Claude még {d.queue.left} videót tud átnézni ({d.queue.max} a heti keret). A többi sorban vár.</div>
      {store ? <details className="card" id="mv-up" open={openUp} onToggle={(e) => setOpenUp(e.currentTarget.open)} data-testid="mv-up"><summary><b>{fix ? `Javított változat: ${fix.title}` : 'Videók feltöltése'}</b></summary>
        <div className="stack" style={{ marginTop: 8 }}><VideoUpload key={fix?.id ?? 'uj'} gameId={gameId} channels={channels} prev={fix} ideas={d.ideas.filter((i) => i.status === 'uj' || i.status === 'felvesszuk').map((i) => ({ id: i.id, title: i.title }))} />
          {fix && <div><button className="btn ghost small" onClick={() => setFix(null)}>Mégsem javított változat</button></div>}</div></details>
        : <div className="card small muted" data-testid="mv-no-store">Feltölteni akkor lehet, ha a videótár be van kötve.{admin && <> <a href="/beallitasok?f=marketing#videotar">Beállítás</a></>}</div>}
      {news.filter((v) => !superseded.has(v.id)).map((v) => <Video key={`${v.id}${v.status}`} v={v} onFixed={() => fixed(v)} ctx={ctx} />)}
      <details className="card" open={openNew} onToggle={(e) => setOpenNew(e.currentTarget.open)} data-testid="mv-new-form"><summary><b>{f.prevId ? 'Javított változat' : 'Csak pontozás, linkről'}</b></summary>
        <div className="stack" style={{ marginTop: 8 }}>
          <div className="field"><label htmlFor="vt">A videó neve</label><input id="vt" type="text" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} data-testid="mv-new-title" /></div>
          <div className="field"><label htmlFor="vc">Hova kerül ki?</label><select id="vc" value={f.channel} onChange={(e) => setF({ ...f, channel: e.target.value as Channel })} data-testid="mv-new-channel">{channels.map((c) => <option key={c} value={c}>{CHANNEL_LABEL[c]}</option>)}</select></div>
          {assets.length > 0 && <div className="field"><label htmlFor="va">Melyik anyag az Anyagok közül? (nem kötelező)</label><select id="va" value={f.assetId} onChange={(e) => setF({ ...f, assetId: e.target.value })} data-testid="mv-new-asset"><option value="">– nincs köztük –</option>{assets.map((x) => <option key={x.id} value={x.id}>{x.title}</option>)}</select></div>}
          {!(a && canReview(a.url)) && <div className="field"><label htmlFor="vf">A videófájl linkje (Dropbox vagy Google Drive)</label><input id="vf" type="text" inputMode="url" value={f.fileUrl} onChange={(e) => setF({ ...f, fileUrl: e.target.value })} data-testid="mv-new-file" /><div className="tiny muted">{DROPBOX}</div></div>}
          <div className="field"><label htmlFor="vk">Tervezett cím és szöveg (nem kötelező)</label><textarea id="vk" rows={2} style={{ minHeight: 70 }} value={f.caption} onChange={(e) => setF({ ...f, caption: e.target.value })} /></div>
          {!f.prevId && d.ideas.some((i) => i.status === 'uj' || i.status === 'felvesszuk') && <div className="field"><label htmlFor="vi">Melyik ötletből készült?</label><select id="vi" value={f.ideaId} onChange={(e) => setF({ ...f, ideaId: e.target.value })} data-testid="mv-new-idea"><option value="">– egyikből sem –</option>{d.ideas.filter((i) => i.status === 'uj' || i.status === 'felvesszuk').map((i) => <option key={i.id} value={i.id}>{i.title}</option>)}</select></div>}
          <div className="row"><button className="btn primary small" disabled={busy || !f.title.trim() || !f.channel || (!f.fileUrl.trim() && !(a && canReview(a.url)))} onClick={saveNew} data-testid="mv-new-save">Pontozást kérek</button>{f.prevId && <button className="btn ghost small" onClick={() => setF({ ...NEW, channel: channels[0] ?? '' })}>Mégsem javított változat</button>}</div>
        </div></details>
      {admin && <VideoMode key={`${mode}${hour}`} gameId={gameId} mode={mode} hour={hour} />}
      {admin && <Trust a={d.agreement} />}
      {admin && <LinkImport />}

      <h2 style={{ margin: 0 }}>Versenytársak trailerei</h2>
      <div className="card small stack" style={{ gap: 4 }} data-testid="mv-rivals">
        {d.rivals.length === 0 && <span className="muted">{d.rivalsPending ? 'A Claude a következő futásaiban nézi meg őket.' : 'A játék Versenytársak listájából jönnek, ha van Steam-oldaluk és trailerük.'}</span>}
        {d.rivals.map((x) => <div key={x.title}><b>{x.title}</b> · {dec(Math.round(x.durationS))} mp · egy snitt kb. {dec(x.avgShotS)} mp{x.firstActionS !== null ? ` · az első akció ${dec(Math.round(x.firstActionS * 10) / 10)} mp-nél` : ''}</div>)}</div>

      <h2 style={{ margin: 0 }}>Mi működött eddig?</h2>
      {olds.length === 0 && <div className="card small muted" data-testid="mv-no-old">Még nincs régi videó. Vegyetek fel platformonként legalább {MIN_VIDEOS} videót: jól és gyengén sikerültet is.</div>}
      {d.learnings.map((l) => <Learning key={l.channel} l={l} />)}
      {d.themes.length > 0 && <div className="card stack" style={{ gap: 4 }} data-testid="mv-themes"><b>Visszatérő hozzászólások</b>{d.themes.map((t, n) => <div key={n} className="small">{t.label} – {SENTIMENT[t.sentiment as Sentiment]}, {t.count} hozzászólás</div>)}</div>}
      <details className="card" open={openOld} onToggle={(e) => setOpenOld(e.currentTarget.open)} data-testid="mv-old-form"><summary><b>Régi videó felvétele</b></summary>
        <div className="stack" style={{ marginTop: 8 }}>
          <div className="field"><label htmlFor="ot">A videó neve</label><input id="ot" type="text" value={o.title} onChange={(e) => setO({ ...o, title: e.target.value })} data-testid="mv-old-title" /></div>
          <div className="field"><label htmlFor="of">A videófájl linkje (Dropbox vagy Google Drive)</label><input id="of" type="text" inputMode="url" value={o.fileUrl} onChange={(e) => setO({ ...o, fileUrl: e.target.value })} data-testid="mv-old-file" /><div className="tiny muted">{DROPBOX}</div></div>
          <div className="field"><label htmlFor="op">A kitett poszt linkje</label><input id="op" type="text" inputMode="url" value={o.postUrl} onChange={(e) => setO({ ...o, postUrl: e.target.value })} data-testid="mv-old-post" /></div>
          <div className="field"><label htmlFor="od">Mikor került ki?</label><input id="od" type="date" value={o.publishedAt} onChange={(e) => setO({ ...o, publishedAt: e.target.value })} data-testid="mv-old-date" /></div>
          <div className="small"><b>Mai számok</b> <span className="muted">(amit nem tudsz, hagyd üresen)</span></div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>{NUMS.map(([k, label]) => <div key={k} className="field"><label htmlFor={`o${k}`}>{label}</label><input id={`o${k}`} type="text" inputMode="numeric" value={o[k]} onChange={(e) => setO({ ...o, [k]: e.target.value })} data-testid={`mv-old-${k}`} /></div>)}</div>
          {admin && <div className="field"><label htmlFor="oc">Kommentek bemásolva (nem kötelező)</label><textarea id="oc" rows={3} value={o.text} onChange={(e) => setO({ ...o, text: e.target.value })} data-testid="mv-old-comments" /><div className="tiny muted">A Claude megkapja, az átnézés után törlöm. A neveket hagyd ki.</div></div>}
          <div><button className="btn primary small" disabled={busy || !o.title.trim() || !o.fileUrl.trim() || !o.postUrl.trim()} onClick={saveOld} data-testid="mv-old-save">Felvétel</button></div>
        </div></details>
      {olds.length > 0 && <details className="card"><summary><b>Felvett régi videók ({olds.length})</b></summary><div className="stack" style={{ marginTop: 8 }}>{olds.map((v) => <Video key={`${v.id}${v.status}`} v={v} />)}</div></details>}
      <p className="tiny muted" style={{ margin: 0 }}>Az app nem vág videót, és csak azt teszi ki, amit az admin vagy a felelős marketinges jóváhagyott. A pontszám tanács.</p>
    </div>
  );
}
