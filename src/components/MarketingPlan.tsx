'use client';
import Link from 'next/link';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { api } from './api';
import { ThreadVideo } from './ThreadVideo';
import { Toggle } from './Toggle';
import {
  CHANNELS, type Channel, CHANNEL_LABEL, CHANNEL_RULES, type Claim, EVENT_KINDS, EVENT_LABEL, type EventKind, GOALS, GOAL_LABEL, type Goal, ITEM_STATUS_LABEL, PACKAGE_STATUS_LABEL, PROFILE_STATUS_LABEL,
} from '@/lib/marketing-plan-shared';
import type { EventRow, GameMarketing, ItemView, PackageView } from '@/lib/marketing-plan';
import { METRIC_LABEL } from '@/lib/content/shared';
import { VERDICTS } from '@/lib/marketing-video-shared';
import { budapestParts, fromBudapest } from '@/lib/tz';

/** Heti marketingcsomag (V1.8 12., 12.1). Jóváhagyás után ember másolja ki és teszi ki a posztot; kivétel a YouTube-videó, ha az admin a játéknál bekapcsolta (Videók fül). */
const TZ = 'Europe/Budapest';
const when = (s: string) => new Intl.DateTimeFormat('hu-HU', { timeZone: TZ, weekday: 'short', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(s));
const dayText = (s: string) => new Intl.DateTimeFormat('hu-HU', { timeZone: TZ, year: 'numeric', month: 'short', day: 'numeric' }).format(new Date(`${s}T12:00:00Z`));
const p2 = (n: number) => String(n).padStart(2, '0');
/** időpont ↔ űrlapmező, mindig budapesti idő szerint (a telefon időzónájától függetlenül) */
const toLocal = (iso: string) => { const p = budapestParts(new Date(iso)); return `${p.y}-${p2(p.mo)}-${p2(p.d)}T${p2(p.h)}:${p2(p.mi)}`; };
const fromLocal = (s: string) => { const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(s); return m ? fromBudapest(+m[1], +m[2], +m[3], +m[4], +m[5]).toISOString() : ''; };
type Msg = { t: 'ok' | 'warn' | 'bad'; m: string } | null;

export function useAct() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Msg>(null);
  const act = async (url: string, method: 'POST' | 'PUT' | 'DELETE', body: unknown, ok: string): Promise<boolean> => {
    setBusy(true);
    const r = await api<{ error?: string }>(url, method, body).catch(() => null);
    setBusy(false);
    if (!r?.ok) { setMsg({ t: 'bad', m: r?.data?.error ?? 'Nem sikerült – próbáld újra.' }); return false; }
    setMsg({ t: 'ok', m: ok });
    router.refresh();
    return true;
  };
  return { busy, msg, setMsg, act };
}
export const Note = ({ msg, id }: { msg: Msg; id: string }) => (msg ? <div className={`alert ${msg.t} small`} role="status" data-testid={id}>{msg.m}</div> : null);

// ---------------------------------------------------------------------------------------------
// Új játék
// ---------------------------------------------------------------------------------------------
/** A listába felvett saját játék marketingjének indítása (csak admin): a Claude javaslatot kap feladatul, utána a profil nyílik meg. Posztolni ettől semmi nem posztol. */
export function MarketingStart({ gameId }: { gameId: string }) {
  const router = useRouter();
  const { busy, msg, act } = useAct();
  return (
    <>
      <button className="btn primary" disabled={busy} onClick={async () => { if (await act(`/api/marketing/games/${gameId}`, 'PUT', { askAi: true }, 'Elindítva.')) router.push(`/marketing/${gameId}?n=profil`); }} data-testid="mk-start">Marketing indítása</button>
      <Note msg={msg} id="mk-start-msg" />
    </>
  );
}
export function MarketingAdd({ games }: { games: { id: string; name: string }[] }) {
  const router = useRouter();
  const { busy, msg, setMsg } = useAct();
  const [game, setGame] = useState(''), [url, setUrl] = useState(''), [wait, setWait] = useState(false);
  const add = async () => {
    setWait(true);
    const r = await api<{ error?: string; gameId?: string }>('/api/marketing/games', 'POST', game ? { gameId: game } : { steamUrl: url }).catch(() => null);
    setWait(false);
    if (!r?.ok || !r.data.gameId) return setMsg({ t: 'bad', m: r?.data?.error ?? 'Nem sikerült – próbáld újra.' });
    router.push(`/marketing/${r.data.gameId}?n=profil`);
  };
  return (
    <details className="card box" data-testid="mk-add">
      <summary>+ Játék felvétele</summary>
      <div className="stack" style={{ marginTop: 8 }}>
        <div className="field"><label htmlFor="mk-g">Meglévő játék</label>
          <select id="mk-g" value={game} onChange={(e) => setGame(e.target.value)} data-testid="mk-add-game"><option value="">– válassz –</option>{games.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select></div>
        <div className="field"><label htmlFor="mk-u">vagy Steam-link</label><input id="mk-u" type="text" inputMode="url" value={url} disabled={!!game} placeholder="https://store.steampowered.com/app/…" onChange={(e) => setUrl(e.target.value)} data-testid="mk-add-url" /></div>
        <Note msg={msg} id="mk-add-msg" />
        <button className="btn primary" disabled={busy || wait || (!game && !url.trim())} onClick={add} data-testid="mk-add-save">Felvétel</button>
      </div>
    </details>
  );
}

// ---------------------------------------------------------------------------------------------
// Heti csomag
// ---------------------------------------------------------------------------------------------
type AssetOpt = { id: string; title: string; kind: 'video' | 'kep'; rights_ok: boolean };
type Form = { channel: Channel; place: string; language: string; at: string; hook: string; title: string; body: string; cta: string; hashtags: string; link: string; assetId: string; assetBrief: string; summary: string };
const formOf = (i: ItemView): Form => ({ channel: i.channel, place: i.place, language: i.language, at: toLocal(i.scheduled_at), hook: i.hook, title: i.title, body: i.body, cta: i.cta, hashtags: i.hashtags.map((h) => `#${h}`).join(' '), link: i.link, assetId: i.asset_id ?? '', assetBrief: i.asset_brief, summary: i.summary });
const payload = (f: Form) => ({ ...f, at: undefined, scheduledAt: fromLocal(f.at), hashtags: f.hashtags.split(/[\s,]+/).filter(Boolean), assetId: f.assetId || null });

function ItemForm({ f, set, assets, channels, languages, id }: { f: Form; set: (f: Form) => void; assets: AssetOpt[]; channels: Channel[]; languages: string[]; id: string }) {
  const r = CHANNEL_RULES[f.channel];
  return (
    <div className="stack" style={{ gap: 8 }} data-testid="mk-form">
      <div className="grid2">
        <div className="field"><label htmlFor={`c${id}`}>Csatorna</label><select id={`c${id}`} value={f.channel} onChange={(e) => set({ ...f, channel: e.target.value as Channel })} data-testid="mk-f-channel">{[...new Set([...channels, f.channel])].map((c) => <option key={c} value={c}>{CHANNEL_LABEL[c]}</option>)}</select></div>
        <div className="field"><label htmlFor={`l${id}`}>Nyelv</label><select id={`l${id}`} value={f.language} onChange={(e) => set({ ...f, language: e.target.value })}>{[...new Set([...languages, f.language])].map((l) => <option key={l} value={l}>{l}</option>)}</select></div>
      </div>
      <div className="field"><label htmlFor={`a${id}`}>Mikor (budapesti idő)</label><input id={`a${id}`} type="datetime-local" value={f.at} onChange={(e) => set({ ...f, at: e.target.value })} data-testid="mk-f-at" /></div>
      {f.channel === 'reddit' && <div className="field"><label htmlFor={`p${id}`}>Közösség (r/név)</label><input id={`p${id}`} type="text" value={f.place} onChange={(e) => set({ ...f, place: e.target.value })} data-testid="mk-f-place" /></div>}
      {r.titleMax !== null && <div className="field"><label htmlFor={`t${id}`}>Cím (max. {r.titleMax})</label><input id={`t${id}`} type="text" value={f.title} onChange={(e) => set({ ...f, title: e.target.value })} data-testid="mk-f-title" /></div>}
      <div className="field"><label htmlFor={`b${id}`}>Szöveg</label><textarea id={`b${id}`} rows={6} style={{ minHeight: 166 }} value={f.body} onChange={(e) => set({ ...f, body: e.target.value })} data-testid="mk-f-body" /></div>
      <div className="field"><label htmlFor={`k${id}`}>Felhívás a végén</label><input id={`k${id}`} type="text" value={f.cta} onChange={(e) => set({ ...f, cta: e.target.value })} data-testid="mk-f-cta" /></div>
      <div className="field"><label htmlFor={`h${id}`}>Hashtagek (max. 5)</label><input id={`h${id}`} type="text" value={f.hashtags} onChange={(e) => set({ ...f, hashtags: e.target.value })} data-testid="mk-f-tags" /></div>
      <div className="field"><label htmlFor={`s${id}`}>Videó / kép</label><select id={`s${id}`} value={f.assetId} onChange={(e) => set({ ...f, assetId: e.target.value })} data-testid="mk-f-asset"><option value="">– nincs –</option>{assets.map((a) => <option key={a.id} value={a.id}>{a.title}{a.rights_ok ? '' : ' (jog nincs jóváhagyva)'}</option>)}</select></div>
    </div>
  );
}

const BADGE: Record<ItemView['status'], string> = { tervezet: 'b-warn', javitasra: 'b-info', kizarva: 'muted', jovahagyva: 'b-ok', kiteve: 'b-ok', elmaradt: 'b-bad' };
function Item({ i, m, over }: { i: ItemView; m: GameMarketing; over: boolean }) {
  const { busy, msg, setMsg, act } = useAct();
  const [mode, setMode] = useState<'' | 'edit' | 'fix' | 'post'>('');
  const [f, setF] = useState<Form>(() => formOf(i));
  const [note, setNote] = useState(''), [url, setUrl] = useState('');
  const go = async (body: unknown, ok: string) => { if (await act(`/api/marketing/items/${i.id}`, 'POST', body, ok)) setMode(''); };
  const copy = async (text: string, what: string) => {
    try { await navigator.clipboard.writeText(text); setMsg({ t: 'ok', m: `${what} a vágólapon.` }); }
    catch { setMsg({ t: 'warn', m: 'A másolás nem sikerült – jelöld ki kézzel.' }); }
  };
  const due = !i.auto && i.status === 'jovahagyva' && new Date(i.scheduled_at).getTime() <= Date.now();
  const live = i.status !== 'kiteve' && !over;
  const postable = (i.status === 'jovahagyva' && !i.auto) || (i.status === 'elmaradt' && !!i.approval_id);
  return (
    <div className="card stack" style={{ gap: 8, opacity: i.status === 'kizarva' ? 0.6 : 1 }} data-testid="mk-item" data-status={i.status} data-channel={i.channel}>
      <div className="row"><b>{CHANNEL_LABEL[i.channel]}{i.place ? ` · ${i.place}` : ''}</b><span className="small muted" suppressHydrationWarning>{when(i.scheduled_at)}</span><span className="spacer" />
        <span className={`badge ${due ? 'b-bad' : BADGE[i.status]}`} data-testid="mk-item-status" suppressHydrationWarning>{due ? 'Ki kell tenni' : i.auto ? 'Magától kimegy' : ITEM_STATUS_LABEL[i.status]}</span></div>
      {i.summary && <div className="small" data-testid="mk-item-summary">{i.summary}</div>}
      {i.problems.length > 0 && <div className="alert bad small" data-testid="mk-item-problems">{i.status === 'jovahagyva' ? 'Ne tedd ki, amíg ezt nem rendezitek: ' : 'Így nem mehet: '}{i.problems.map((p) => p.text).join('; ')}.</div>}
      {i.video && <ThreadVideo m={{ name: i.asset?.title ?? i.title, image: null, videos: [i.video], mainStore: null }} />}
      {i.asset?.url.startsWith('/api/media/') && <OwnVideo src={i.asset.url} />}
      {i.asset && !i.video && !i.asset.url.startsWith('/api/media/') && <a href={i.asset.url} target="_blank" rel="noopener noreferrer" className="small" data-testid="mk-item-asset">{i.asset.kind === 'video' ? '🎬' : '🖼️'} {i.asset.title} ↗</a>}
      {i.review && i.status !== 'kiteve' && <Link href={`/marketing/${m.profile.game_id}?n=videok`} className={`small ${i.review.verdict === 'mehet' ? 'b-ok' : 'b-warn'}`} data-testid="mk-item-review">🎬 {i.review.verdict ? `${VERDICTS[i.review.verdict]} – ${i.review.score} pont` : i.review.status === 'hiba' ? 'A videót nem sikerült megnézni' : 'A Claude még nézi a videót'} ›</Link>}
      {!i.asset && i.asset_brief && <div className="small" data-testid="mk-item-brief"><b>Ilyen anyag kellene:</b> {i.asset_brief}</div>}
      {mode !== 'edit' && (
        <details className="box" open={i.status === 'tervezet' || due} data-testid="mk-item-text">
          <summary className="small">A poszt szövege</summary>
          {i.title && <div className="small" style={{ marginTop: 4 }}><b>{i.title}</b></div>}
          <blockquote className="small" style={{ margin: '4px 0 0', padding: '6px 8px', borderLeft: '3px solid var(--line)', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }} data-testid="mk-item-copytext">{i.copy}</blockquote>
          {i.link && !CHANNEL_RULES[i.channel].clickable && <div className="tiny muted" style={{ marginTop: 4 }}>Itt a szövegben nem kattintható a link – a profilod (bio) linkjébe való: {i.link}</div>}
        </details>)}
      {i.fix_note && <div className="tiny muted">Kért javítás: {i.fix_note}</div>}
      {i.post && (
        <div className="small stack" style={{ gap: 4 }} data-testid="mk-item-post">
          <a href={i.post.url} target="_blank" rel="noopener noreferrer">A kitett poszt ↗</a>
          <div className="tiny muted">{i.post.milestones.map((x) => `${x.day} nap: ${x.snap && x.snap.views !== null ? `${Number(x.snap.views).toLocaleString('hu-HU')} ${METRIC_LABEL.views.toLowerCase()}` : 'nincs adat'}`).join(' · ')}</div>
        </div>)}
      <Note msg={msg} id="mk-item-msg" />

      {postable && i.problems.length === 0 && (
        <div className="row" style={{ gap: 6 }}>
          {i.title && <button className="btn small" onClick={() => copy(i.title, 'A cím')} data-testid="mk-copy-title">Cím másolása</button>}
          <button className="btn small" onClick={() => copy(i.copy, 'A szöveg')} data-testid="mk-copy">Szöveg másolása</button>
          {i.asset && <a className="btn ghost small" href={i.asset.url} target="_blank" rel="noopener noreferrer">Anyag megnyitása ↗</a>}
        </div>)}
      {postable && mode !== 'post' && <button className="btn primary small" onClick={() => setMode('post')} data-testid="mk-posted">Kitettem</button>}
      {mode === 'post' && (
        <div className="stack" style={{ gap: 6 }}>
          <div className="field"><label htmlFor={`u${i.id}`}>A kitett poszt linkje</label><input id={`u${i.id}`} type="text" inputMode="url" value={url} onChange={(e) => setUrl(e.target.value)} data-testid="mk-posted-url" /></div>
          <div className="row"><button className="btn primary small" disabled={busy || !url.trim()} onClick={() => go({ action: 'posted', url }, 'Rögzítve – innentől mérjük.')} data-testid="mk-posted-save">Rögzítem</button><button className="btn ghost small" onClick={() => setMode('')}>Mégse</button></div>
        </div>)}
      {live && mode === 'edit' && (
        <div className="stack" style={{ gap: 8 }}>
          <ItemForm f={f} set={setF} assets={m.assets} channels={m.profile.channels} languages={m.profile.languages} id={i.id} />
          {i.status === 'jovahagyva' && <div className="tiny b-warn">Ha átírod, ezt a posztot újra jóvá kell hagyni.</div>}
          <div className="row"><button className="btn primary small" disabled={busy || !f.body.trim() || !f.at} onClick={() => go({ action: 'edit', version: i.version, fields: payload(f) }, 'Mentve – jóváhagyásra vár.')} data-testid="mk-edit-save">Mentés</button><button className="btn ghost small" onClick={() => { setMode(''); setF(formOf(i)); }}>Mégse</button></div>
        </div>)}
      {live && mode === 'fix' && (
        <div className="stack" style={{ gap: 6 }}>
          <div className="field"><label htmlFor={`x${i.id}`}>Mit javítson a Claude?</label><textarea id={`x${i.id}`} rows={2} style={{ minHeight: 70 }} value={note} onChange={(e) => setNote(e.target.value)} data-testid="mk-fix-note" /></div>
          <div className="row"><button className="btn primary small" disabled={busy || note.trim().length < 3} onClick={() => go({ action: 'fix', note }, 'A Claude a következő futásban átírja.')} data-testid="mk-fix-save">Kérem</button><button className="btn ghost small" onClick={() => setMode('')}>Mégse</button></div>
        </div>)}
      {live && mode === '' && (
        <div className="row" style={{ gap: 6 }}>
          {i.status === 'kizarva' ? <button className="btn ghost small" disabled={busy} onClick={() => go({ action: 'restore' }, 'Visszavéve.')} data-testid="mk-restore">Visszaveszem</button> : <>
            <button className="btn ghost small" onClick={() => { setF(formOf(i)); setMode('edit'); }} data-testid="mk-edit">Átírom</button>
            {i.status !== 'javitasra' && <button className="btn ghost small" onClick={() => setMode('fix')} data-testid="mk-fix">Javítást kérek</button>}
            <button className="btn ghost small" disabled={busy} onClick={() => go({ action: 'exclude' }, 'Kihagyva – ez nem megy ki.')} data-testid="mk-exclude">Kihagyom</button></>}
        </div>)}
    </div>
  );
}

/** A videótárból: rövid életű, aláírt címről játssza le. */
const OwnVideo = ({ src }: { src: string }) => <video controls playsInline preload="metadata" src={src} style={{ width: '100%', maxHeight: 420, borderRadius: 12, background: '#000' }} data-testid="mk-own-video" />;

function Package({ p, m, approver }: { p: PackageView; m: GameMarketing; approver: boolean }) {
  const { busy, msg, act } = useAct();
  const [no, setNo] = useState(false), [reason, setReason] = useState(''), [adding, setAdding] = useState(false);
  const open = p.items.filter((i) => i.status === 'tervezet'), bad = open.filter((i) => i.problems.length), good = open.length - bad.length;
  const empty: Form = { channel: m.profile.channels[0] ?? 'youtube', place: '', language: m.profile.languages[0] ?? 'en', at: `${p.week_start}T18:00`, hook: '', title: '', body: '', cta: '', hashtags: '', link: '', assetId: '', assetBrief: '', summary: '' };
  const [f, setF] = useState<Form>(empty);
  const approve = (skip: boolean) => act(`/api/marketing/packages/${p.id}`, 'POST', { action: 'approve', versions: Object.fromEntries(open.map((i) => [i.id, i.version])), skipProblems: skip }, open.some((i) => i.auto) ? 'Jóváhagyva. Ami „Magától kimegy”, azt az app kiteszi az időpontban; a többinél szólunk.' : 'Jóváhagyva. Az időpontban szólunk, hogy ki kell tenni.');
  const reject = async (again: boolean) => { if (await act(`/api/marketing/packages/${p.id}`, 'POST', { action: 'reject', reason, again }, again ? 'Elutasítva – a Claude új csomagot ír.' : 'Elutasítva.')) setNo(false); };
  const delta = p.status === 'jovahagyva';
  return (
    <section className="stack" data-testid="mk-package" data-status={p.status} data-week={p.week_start}>
      <div className="card stack" style={{ gap: 6 }}>
        <div className="row"><b>{dayText(p.week_start)} hete{p.week_start === m.weeks.this ? ' (ez a hét)' : p.week_start === m.weeks.next ? ' (jövő hét)' : ''}</b><span className="spacer" />
          <span className={`badge ${p.status === 'jovahagyva' ? (open.length ? 'b-warn' : 'b-ok') : p.status === 'claude_irja' ? 'b-info' : 'b-warn'}`} data-testid="mk-package-status">{delta && open.length ? `${open.length} poszt új jóváhagyásra vár` : PACKAGE_STATUS_LABEL[p.status]}</span></div>
        {p.status === 'claude_irja' && <div className="small muted">A Claude a következő munkanapi futásában írja meg. Szólunk, ha kész.</div>}
        {p.status === 'claude_irja' && p.ai_error && <div className="alert warn small" data-testid="mk-ai-error">Az app az előző változatot visszadobta, a Claude újra megpróbálja: {p.ai_error}</div>}
        {p.goal && <div className="small"><b>Cél:</b> {p.goal}</div>}
        {p.summary && <div className="small" data-testid="mk-summary">{p.summary}</div>}
        {p.market && <div className="tiny muted">Célpiac: {p.market}</div>}
        {p.learnings && <div className="small"><b>Mit mutatnak a számok:</b> {p.learnings}</div>}
        {p.request_note && <div className="tiny muted">Kérés: {p.request_note}</div>}
        {p.items.length > 0 && <div className="tiny muted">Fizetett hirdetés nincs benne.</div>}
        {p.approvals.map((a) => <div key={a.approved_at} className="tiny muted" data-testid="mk-approval" suppressHydrationWarning>✓ {a.item_count} poszt jóváhagyva: {a.approved_by ?? 'törölt felhasználó'}, {when(a.approved_at)} · jegyzék: {a.manifest_hash.slice(0, 8)}</div>)}
        {p.problems.length > 0 && <div className="alert bad small" data-testid="mk-package-problems">{p.problems.join('; ')}.</div>}
        <Note msg={msg} id="mk-package-msg" />
        {!p.over && approver && open.length > 0 && (
          <>
            {bad.length === 0
              ? <button className="btn primary" disabled={busy || p.problems.length > 0} onClick={() => approve(false)} data-testid="mk-approve">{delta ? `Jóváhagyom (${open.length} poszt)` : `Csomag jóváhagyása (${open.length} poszt)`}</button>
              : <><div className="small b-bad">{bad.length} posztnál gond van – lent pirossal látod.</div>
                {good > 0 && <button className="btn primary" disabled={busy || p.problems.length > 0} onClick={() => approve(true)} data-testid="mk-approve-skip">Jóváhagyom a jó {good} posztot</button>}</>}
          </>)}
        {!p.over && !approver && open.length > 0 && <div className="tiny muted" data-testid="mk-not-approver">Jóváhagyni az admin{m.profile.owner_name ? ` vagy ${m.profile.owner_name}` : ''} tud.</div>}
        {!p.over && approver && !delta && !no && <button className="btn ghost small" onClick={() => setNo(true)} data-testid="mk-reject">Nem jó ez a csomag</button>}
        {no && (
          <div className="stack" style={{ gap: 6 }}>
            <div className="field"><label htmlFor={`r${p.id}`}>Mi a baj vele?</label><textarea id={`r${p.id}`} rows={2} style={{ minHeight: 70 }} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="mk-reject-reason" /></div>
            <div className="row"><button className="btn primary small" disabled={busy || reason.trim().length < 3} onClick={() => reject(true)} data-testid="mk-reject-again">Újat kérek</button><button className="btn small" disabled={busy || reason.trim().length < 3} onClick={() => reject(false)} data-testid="mk-reject-save">Erre a hétre nem kell</button><button className="btn ghost small" onClick={() => setNo(false)}>Mégse</button></div>
          </div>)}
      </div>
      {p.items.map((i) => <Item key={`${i.id}-${i.version}-${i.status}`} i={i} m={m} over={p.over} />)}
      {!p.over && p.status !== 'claude_irja' && (adding
        ? <div className="card stack"><b>Új poszt</b><ItemForm f={f} set={setF} assets={m.assets} channels={m.profile.channels} languages={m.profile.languages} id={`n${p.id}`} />
          <div className="row"><button className="btn primary small" disabled={busy || !f.body.trim()} onClick={async () => { if (await act(`/api/marketing/packages/${p.id}`, 'PUT', payload(f), 'Hozzáadva – jóváhagyásra vár.')) { setAdding(false); setF(empty); } }} data-testid="mk-new-save">Hozzáadom</button><button className="btn ghost small" onClick={() => setAdding(false)}>Mégse</button></div></div>
        : <button className="btn ghost small" onClick={() => setAdding(true)} data-testid="mk-new">+ Saját poszt hozzáadása</button>)}
    </section>
  );
}

export function MarketingPackages({ m, approver }: { m: GameMarketing; approver: boolean }) {
  const { busy, msg, act } = useAct();
  const [note, setNote] = useState('');
  const has = (w: string) => m.packages.some((p) => p.week_start === w);
  const cur = m.packages.filter((p) => !p.over).sort((a, b) => a.week_start.localeCompare(b.week_start)), old = m.packages.filter((p) => p.over);
  const ask = (week: 'this' | 'next') => act(`/api/marketing/games/${m.profile.game_id}/packages`, 'POST', { week, note }, 'Kérve – a Claude a következő munkanapi futásában megírja.');
  if (m.profile.status !== 'aktiv' && !cur.length) return <div className="card stack" data-testid="mk-inactive"><div>Ez a játék még nem aktív a marketingben, ezért nem készül hozzá csomag.</div><Link className="btn primary small" href={`/marketing/${m.profile.game_id}?n=profil`}>Profil megnyitása</Link></div>;
  return (
    <div className="stack" data-testid="mk-packages">
      {m.profile.status !== 'aktiv' && <div className="alert warn small">A profil szünetel – semmit ne tegyetek ki, amíg újra nem aktív.</div>}
      {cur.map((p) => <Package key={p.id} p={p} m={m} approver={approver} />)}
      {m.profile.status === 'aktiv' && (!has(m.weeks.this) || !has(m.weeks.next)) && (
        <div className="card stack" style={{ gap: 8 }} data-testid="mk-ask">
          <div className="small">{has(m.weeks.next) ? 'Erre a hétre még nincs csomag. Ha szeretnéd, kérhetsz egyet:' : 'A jövő heti csomagot csütörtökön az app magától megkéri a Claude-tól. Kérheted hamarabb is:'}</div>
          <div className="field"><label htmlFor="mk-note">Miről szóljon? (nem kötelező)</label><textarea id="mk-note" rows={2} style={{ minHeight: 70 }} value={note} onChange={(e) => setNote(e.target.value)} data-testid="mk-ask-note" /></div>
          <Note msg={msg} id="mk-ask-msg" />
          <div className="row">
            {!has(m.weeks.next) && <button className="btn small" disabled={busy} onClick={() => ask('next')} data-testid="mk-ask-next">Jövő heti csomag kérése</button>}
            {!has(m.weeks.this) && <button className="btn ghost small" disabled={busy} onClick={() => ask('this')} data-testid="mk-ask-this">Erre a hétre kérek</button>}
          </div>
        </div>)}
      {old.length > 0 && <details className="box" data-testid="mk-old"><summary>Korábbi hetek ({old.length})</summary><div className="stack" style={{ marginTop: 8 }}>{old.map((p) => <Package key={p.id} p={p} m={m} approver={false} />)}</div></details>}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Naptár, anyagok
// ---------------------------------------------------------------------------------------------
export function MarketingCalendar({ gameId, events, approver }: { gameId: string; events: EventRow[]; approver: boolean }) {
  const { busy, msg, act } = useAct();
  const blank = { kind: 'frissites' as EventKind, title: '', startsOn: '', endsOn: '', note: '', publicOk: false };
  const [f, setF] = useState(blank);
  const url = `/api/marketing/games/${gameId}/events`;
  return (
    <div className="stack" data-testid="mk-calendar">
      {events.length === 0 && <div className="card muted small">Még nincs esemény. A Claude ezekhez igazítja a heti posztokat.</div>}
      {events.map((e) => (
        <div key={e.id} className="card stack" style={{ gap: 4 }} data-testid="mk-event">
          <div className="row"><b>{e.title}</b><span className="spacer" /><span className="badge">{EVENT_LABEL[e.kind]}</span></div>
          <div className="small">{dayText(e.starts_on)}{e.ends_on ? ` – ${dayText(e.ends_on)}` : ''}</div>
          <div className={`tiny ${e.public_ok ? 'b-ok' : 'muted'}`}>{e.public_ok ? 'A dátum posztba kerülhet.' : 'Csak belső – a dátumot nem írhatja le poszt.'}</div>
          {e.note && <div className="tiny muted">{e.note}</div>}
          <div><button className="btn ghost small" disabled={busy} onClick={() => confirm(`Törlöd az eseményt: ${e.title}?`) && act(url, 'DELETE', { id: e.id }, 'Törölve.')} data-testid="mk-event-del">Törlés</button></div>
        </div>))}
      <div className="card stack">
        <b>Új esemény</b>
        <div className="field"><label htmlFor="ek">Fajta</label><select id="ek" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as EventKind })}>{EVENT_KINDS.map((k) => <option key={k} value={k}>{EVENT_LABEL[k]}</option>)}</select></div>
        <div className="field"><label htmlFor="et">Mi történik?</label><input id="et" type="text" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} data-testid="mk-event-title" /></div>
        <div className="grid2"><div className="field"><label htmlFor="es">Kezdete</label><input id="es" type="date" value={f.startsOn} onChange={(e) => setF({ ...f, startsOn: e.target.value })} data-testid="mk-event-start" /></div>
          <div className="field"><label htmlFor="ee">Vége (ha van)</label><input id="ee" type="date" value={f.endsOn} onChange={(e) => setF({ ...f, endsOn: e.target.value })} /></div></div>
        <Toggle on={f.publicOk} onChange={(v) => setF({ ...f, publicOk: v })} disabled={!approver} label="A dátum nyilvános" note="Csak ekkor írhatja le a Claude egy posztban." testid="mk-event-public" />
        <Note msg={msg} id="mk-event-msg" />
        <button className="btn primary small" disabled={busy || !f.title.trim() || !f.startsOn} onClick={async () => { if (await act(url, 'POST', { ...f, endsOn: f.endsOn || null }, 'Felvéve.')) setF(blank); }} data-testid="mk-event-save">Felvétel</button>
      </div>
    </div>
  );
}

export function MarketingAssets({ gameId, assets }: { gameId: string; assets: GameMarketing['assets'] }) {
  const { busy, msg, act } = useAct();
  const blank = { kind: 'video' as 'video' | 'kep', title: '', url: '', note: '', rightsOk: false };
  const [f, setF] = useState(blank);
  const url = `/api/marketing/games/${gameId}/assets`;
  return (
    <div className="stack" data-testid="mk-assets">
      <Note msg={msg} id="mk-asset-msg" />
      {assets.length === 0 && <div className="card muted small">Még nincs anyag. Videó nélkül YouTube- és TikTok-poszt nem hagyható jóvá.</div>}
      {assets.map((a) => (
        <div key={a.id} className="card stack" style={{ gap: 6 }} data-testid="mk-asset">
          <div className="row"><b>{a.title}</b><span className="spacer" /><span className="badge">{a.kind === 'video' ? 'Videó' : 'Kép'}</span></div>
          {a.video ? <ThreadVideo m={{ name: a.title, image: null, videos: [a.video], mainStore: null }} /> : a.open.startsWith('/api/media/') ? <OwnVideo src={a.open} /> : <a className="small" href={a.open} target="_blank" rel="noopener noreferrer">Megnyitás ↗</a>}
          {a.note && <div className="tiny muted">{a.note}</div>}
          <Toggle on={a.rights_ok} busy={busy} onChange={(v) => act(url, 'PUT', { id: a.id, rightsOk: v }, v ? 'Felhasználható.' : 'Nem használható – a vele tervezett posztok megállnak.')} label="Felhasználhatjuk" note="Miénk, vagy van rá engedélyünk (a zenére is)." testid="mk-asset-rights" />
          <div><button className="btn ghost small" disabled={busy} onClick={() => confirm(`Leveszed a listáról: ${a.title}? A vele tervezett posztok megállnak.`) && act(url, 'PUT', { id: a.id, archive: true }, 'Levéve.')}>Levétel a listáról</button></div>
        </div>))}
      <div className="card stack">
        <b>Új anyag</b>
        <div className="field"><label htmlFor="ak">Fajta</label><select id="ak" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as 'video' | 'kep' })}><option value="video">Videó</option><option value="kep">Kép</option></select></div>
        <div className="field"><label htmlFor="at">Név</label><input id="at" type="text" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} data-testid="mk-asset-title" /></div>
        <div className="field"><label htmlFor="au">Link (YouTube, Drive, Dropbox…)</label><input id="au" type="text" inputMode="url" value={f.url} onChange={(e) => setF({ ...f, url: e.target.value })} data-testid="mk-asset-url" /></div>
        <div className="field"><label htmlFor="an">Mi látszik rajta?</label><input id="an" type="text" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} data-testid="mk-asset-note" /></div>
        <Toggle on={f.rightsOk} onChange={(v) => setF({ ...f, rightsOk: v })} label="Felhasználhatjuk" note="Miénk, vagy van rá engedélyünk (a zenére is)." testid="mk-asset-new-rights" />
        <button className="btn primary small" disabled={busy || !f.title.trim() || !f.url.trim()} onClick={async () => { if (await act(url, 'POST', f, 'Felvéve.')) setF(blank); }} data-testid="mk-asset-save">Felvétel</button>
        <div className="tiny muted">Az app a linket tárolja, a fájlt nem.</div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Profil
// ---------------------------------------------------------------------------------------------
export function MarketingProfile({ m, admin, approver, people, budget }: { m: GameMarketing; admin: boolean; approver: boolean; people: { id: string; name: string }[]; budget: { month: string; budgetHuf: number | null; usedHuf: number } | null }) {
  const p = m.profile;
  const { busy, msg, act } = useAct();
  const url = `/api/marketing/games/${p.game_id}`;
  const [f, setF] = useState({ goal: p.goal as Goal, audience: p.audience, tone: p.tone, positioning: p.positioning, usp: p.usp, languages: p.languages.join(', '), channels: p.channels, postsPerWeek: String(p.posts_per_week),
    avoid: p.avoid_terms.join('\n'), embargo: p.embargo_until ? toLocal(p.embargo_until) : '', embargoNote: p.embargo_note });
  const [claims, setClaims] = useState<Claim[]>(p.claims), [fresh, setFresh] = useState('');
  const saveClaims = async (next: Claim[], ok: string) => { const old = claims; setClaims(next); if (!(await act(url, 'PUT', { claims: next.map((c) => ({ text: c.text, ok: c.ok })) }, ok))) setClaims(old); };
  const save = () => act(url, 'PUT', { goal: f.goal, audience: f.audience, tone: f.tone, positioning: f.positioning, usp: f.usp, languages: f.languages.split(/[\s,;]+/).filter(Boolean), channels: f.channels, postsPerWeek: Number(f.postsPerWeek),
    embargoNote: f.embargoNote, ...(approver ? { avoidTerms: f.avoid.split('\n').map((x) => x.trim()).filter(Boolean), embargoUntil: f.embargo ? fromLocal(f.embargo) : null } : {}) }, 'Mentve.');
  const area = (k: 'audience' | 'tone' | 'positioning' | 'usp', label: string, hint: string) => (
    <div className="field"><label htmlFor={`pf-${k}`}>{label}</label><textarea id={`pf-${k}`} rows={2} style={{ minHeight: 70 }} value={f[k]} placeholder={hint} onChange={(e) => setF({ ...f, [k]: e.target.value })} data-testid={`mk-p-${k}`} /></div>);
  return (
    <div className="stack" data-testid="mk-profile">
      <div className="card stack" style={{ gap: 8 }}>
        <div className="row"><b>Állapot</b><span className="spacer" /><span className={`badge ${p.status === 'aktiv' ? 'b-ok' : 'b-warn'}`} data-testid="mk-status">{p.started_at ? PROFILE_STATUS_LABEL[p.status] : 'Nem indult'}</span></div>
        {!p.started_at && <div className="small" data-testid="mk-not-started">Ez a játék még csak a listában van, a Claude nem dolgozik rajta.</div>}
        {!p.started_at && admin && <MarketingStart gameId={p.game_id} />}
        {p.ai_pending ? <div className="small muted" data-testid="mk-ai-wait">A Claude a következő munkanapi futásában javaslatot ír az üres mezőkbe, a hivatalos bolti oldal alapján.</div> : p.ai_note && <div className="small muted">{p.ai_note}</div>}
        {p.status !== 'aktiv' && m.missing.length > 0 && <div className="alert warn small" data-testid="mk-missing">Az indításhoz még kell: {m.missing.join(', ')}.</div>}
        <Note msg={msg} id="mk-profile-msg" />
        {approver && p.started_at && (p.status === 'aktiv'
          ? <button className="btn small" disabled={busy} onClick={() => act(url, 'PUT', { status: 'szunetel' }, 'Szünetel – semmi nem készül és semmit nem kell kitenni.')} data-testid="mk-pause">Szüneteltetem</button>
          : <button className="btn primary" disabled={busy || m.missing.length > 0} onClick={() => act(url, 'PUT', { status: 'aktiv' }, 'Aktív. A heti csomagot csütörtökönként kéri az app, vagy kérd most a „Heti csomag” nézetben.')} data-testid="mk-activate">Aktiválom</button>)}
      </div>
      <div className="card stack">
        <Toggle on={p.rights_ok} busy={busy} disabled={!admin} adminOnly onChange={(v) => act(url, 'PUT', { rightsOk: v }, v ? 'Rögzítve.' : 'Visszavonva – a profil szünetel.')} label="Jogunk van a játékot reklámozni" note={p.rights_ok && p.rights_by_name ? `Rögzítette: ${p.rights_by_name}` : 'Saját játéknál, vagy aláírt megállapodás után.'} testid="mk-rights" />
        <div className="field"><label htmlFor="pf-o">Felelős marketinges (ő is jóváhagyhat)</label><select id="pf-o" value={p.owner_id ?? ''} disabled={!admin || busy} onChange={(e) => act(url, 'PUT', { ownerId: e.target.value || null }, 'Mentve.')} data-testid="mk-owner"><option value="">nincs – az admin dönt</option>{people.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></div>
        {budget && <div className="small">Havi keret: {budget.budgetHuf === null ? 'nincs megadva' : `${budget.budgetHuf.toLocaleString('hu-HU')} Ft`}, felhasználva: {budget.usedHuf.toLocaleString('hu-HU')} Ft · <Link href={`/jatekok/${p.game_id}`}>módosítás a játék lapján</Link></div>}
      </div>
      <div className="card stack" data-testid="mk-claims">
        <b>Elfogadott állítások</b>
        <div className="tiny muted">Szám, dátum és konkrét állítás csak innen kerülhet posztba. Amit bekapcsolsz, azt igaznak vesszük.</div>
        {claims.map((c, n) => (
          <div key={c.text} data-testid="mk-claim">
            <Toggle on={c.ok} busy={busy} disabled={!approver} onChange={(v) => saveClaims(claims.map((x, k) => (k === n ? { ...x, ok: v } : x)), v ? 'Elfogadva.' : 'Visszavonva.')} label={c.text} note={c.source} testid="mk-claim-ok" onText="IGAZ" offText="NEM" />
            {approver && <button className="btn ghost small" disabled={busy} onClick={() => saveClaims(claims.filter((_, k) => k !== n), 'Törölve.')} data-testid="mk-claim-del">Törlés</button>}
          </div>))}
        {approver && <div className="field"><label htmlFor="pf-c">Új állítás (angolul, ahogy a posztban állhat)</label><input id="pf-c" type="text" value={fresh} onChange={(e) => setFresh(e.target.value)} data-testid="mk-claim-new" /></div>}
        {approver && <button className="btn small" disabled={busy || fresh.trim().length < 3 || claims.some((c) => c.text === fresh.trim())} onClick={() => { void saveClaims([...claims, { text: fresh.trim(), source: 'kézzel felvéve', ok: true }], 'Felvéve.'); setFresh(''); }} data-testid="mk-claim-add">Hozzáadom</button>}
      </div>
      <div className="card stack">
        <div className="field"><label htmlFor="pf-g">Fő cél</label><select id="pf-g" value={f.goal} onChange={(e) => setF({ ...f, goal: e.target.value as Goal })}>{GOALS.map((g) => <option key={g} value={g}>{GOAL_LABEL[g]}</option>)}</select></div>
        {area('audience', 'Célközönség', 'kinek szól a játék')}
        {area('tone', 'Hangnem', 'pl. közvetlen, katonás, humoros')}
        {area('usp', 'Miért egyedi?', 'egy-két mondat')}
        {area('positioning', 'Pozicionálás', 'mihez hasonlít, miben más')}
        <div className="field"><span className="lbl">Csatornák</span><div className="row" style={{ gap: 6 }}>{CHANNELS.map((c) => <button key={c} type="button" className={`chip2${f.channels.includes(c) ? ' on' : ''}`} aria-pressed={f.channels.includes(c)} onClick={() => setF({ ...f, channels: f.channels.includes(c) ? f.channels.filter((x) => x !== c) : [...f.channels, c] })} data-testid={`mk-ch-${c}`}>{CHANNEL_LABEL[c]}</button>)}</div></div>
        <div className="grid2"><div className="field"><label htmlFor="pf-l">Nyelvek (pl. en, de)</label><input id="pf-l" type="text" value={f.languages} onChange={(e) => setF({ ...f, languages: e.target.value })} /></div>
          <div className="field"><label htmlFor="pf-n">Poszt hetente (max.)</label><input id="pf-n" type="number" min={1} max={21} value={f.postsPerWeek} onChange={(e) => setF({ ...f, postsPerWeek: e.target.value })} data-testid="mk-p-posts" /></div></div>
        <div className="field"><label htmlFor="pf-e">Embargó vége (ha van)</label><input id="pf-e" type="datetime-local" value={f.embargo} disabled={!approver} onChange={(e) => setF({ ...f, embargo: e.target.value })} data-testid="mk-p-embargo" /></div>
        <div className="field"><label htmlFor="pf-a">Tiltott szavak, témák (soronként egy)</label><textarea id="pf-a" rows={2} style={{ minHeight: 70 }} value={f.avoid} disabled={!approver} onChange={(e) => setF({ ...f, avoid: e.target.value })} data-testid="mk-p-avoid" /></div>
        <Note msg={msg} id="mk-profile-msg2" />
        <button className="btn primary" disabled={busy} onClick={save} data-testid="mk-p-save">Mentés</button>
        {!p.ai_pending && p.started_at && <button className="btn ghost small" disabled={busy} onClick={() => act(url, 'PUT', { askAi: true }, 'Kérve – a Claude csak az üres mezőket tölti ki.')} data-testid="mk-ask-ai">Javaslatot kérek a Claude-tól az üres mezőkhöz</button>}
      </div>
      {p.store_facts && <details className="card box"><summary>{p.store_facts.url.includes('steampowered') ? 'Hivatalos bolti adatok' : 'A Meta-oldal adatai (a vrdb.app másolatából)'}</summary><div className="stack small" style={{ marginTop: 6 }}><div>{p.store_facts.description}</div><div className="muted">Megjelenés a boltban: {p.store_facts.releaseText ?? 'nincs megadva'}</div><a href={p.store_facts.url} target="_blank" rel="noopener noreferrer">Bolti oldal ↗</a>
        <button className="btn ghost small" disabled={busy} onClick={() => act(url, 'POST', {}, 'Frissítve.')}>Frissítés most</button></div></details>}
    </div>
  );
}
