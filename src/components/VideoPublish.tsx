'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from './api';
import { Note, useAct } from './MarketingPlan';
import { fileB64 } from './meta-ext';
import { Toggle } from './Toggle';
import { CHANNEL_LABEL, CHANNEL_RULES, type Channel } from '@/lib/marketing-plan-shared';
import { type Agreement, TRUST } from '@/lib/marketing-video-shared';
import type { VideoView } from '@/lib/marketing-video';
import type { PubView } from '@/lib/video-results';

/** A videó jóváhagyása, kitétele és eredménye (Dani 2026-12-29). Jóváhagyni az admin és a játék felelős marketingese tud, kitenni csak admin. */
const hu = (n: number) => Math.round(n).toLocaleString('hu-HU');
const dec = (n: number) => String(n).replace('.', ',');
const when = (s: string) => new Date(s).toLocaleString('hu-HU', { timeZone: 'Europe/Budapest', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });

/** Ki döntött a videóról – név szerint, mert ketten is dönthetnek. */
export const decided = (v: VideoView) => `${v.human === 'igen' ? '✓ Jóváhagyva' : '✕ Nem mehet ki'}${v.human_name ? ` – ${v.human_name}` : ''}`;
export function Decide({ v, admin }: { v: VideoView; admin: boolean }) {
  const { busy, msg, act } = useAct();
  const [mode, setMode] = useState<'' | 'igen' | 'nem'>(''), [rights, setRights] = useState(false), [note, setNote] = useState(''), [serious, setSerious] = useState(false);
  const go = async () => { if (await act(`/api/marketing/videos/${v.id}/decide`, 'POST', { decision: mode, note, serious: mode === 'nem' && serious, rightsOk: rights }, mode === 'igen' ? admin ? 'Jóváhagyva. Most már kiteheted.' : 'Jóváhagyva. Az admin értesítést kapott róla.' : 'Rendben, ez nem megy ki.')) setMode(''); };
  const needNote = (mode === 'igen') === (v.verdict !== 'mehet');   // ahol eltérsz a Claude ítéletétől, ott az indokból tanul
  return (
    <div className="stack" style={{ gap: 6 }} data-testid="vd">
      {v.human && <div className="small" data-testid="vd-state"><b>{decided(v)}</b>{v.human_note ? `: ${v.human_note}` : ''}</div>}
      {mode === '' ? <div className="row" style={{ gap: 6 }}>
        {v.human !== 'igen' && (admin || !v.human_admin) && <button className={`btn small${v.verdict === 'mehet' ? ' primary' : ''}`} onClick={() => setMode('igen')} data-testid="vd-yes">{v.human ? 'Mégis jóváhagyom' : 'Jóváhagyom'}</button>}
        {v.human !== 'nem' && <button className="btn ghost small" onClick={() => setMode('nem')} data-testid="vd-no">{v.human ? 'Mégsem mehet ki' : 'Nem mehet ki'}</button>}</div>
        : <div className="box stack" style={{ gap: 8 }}>
          {mode === 'igen' && <Toggle on={rights} onChange={setRights} label="Minden felhasználható benne" note="Zene, betűtípus, felvétel, más arca vagy hangja." testid="vd-rights" onText="IGEN" offText="NEM" />}
          {mode === 'nem' && v.verdict === 'mehet' && <Toggle on={serious} onChange={setSerious} label="Súlyos hibát nem vett észre a Claude" note="Például hamis állítás, jogvédett zene, rossz játék. Ebből tanulja meg, mire figyeljen." testid="vd-serious" onText="IGEN" offText="NEM" />}
          <div className="field"><label htmlFor={`vd-n${v.id}`}>{needNote ? (mode === 'igen' ? 'Miért engeded ki mégis?' : 'Mi a baj vele?') : mode === 'nem' ? 'Mi a baj vele? (nem kötelező)' : 'Megjegyzés (nem kötelező)'}</label><input id={`vd-n${v.id}`} type="text" value={note} onChange={(e) => setNote(e.target.value)} data-testid="vd-note" /></div>
          <div className="row"><button className="btn primary small" disabled={busy || (mode === 'igen' && !rights) || (needNote && note.trim().length < 3)} onClick={go} data-testid="vd-save">{mode === 'igen' ? 'Jóváhagyom a videót' : 'Nem mehet ki'}</button><button className="btn ghost small" onClick={() => setMode('')}>Mégse</button></div></div>}
      <Note msg={msg} id="vd-msg" />
    </div>
  );
}

export function PublishBox({ v, channels, pubs, youtube }: { v: VideoView; channels: Channel[]; pubs: PubView[]; youtube: string | null }) {
  const { busy, msg, act } = useAct();
  const free = channels.filter((c) => !pubs.some((p) => p.channel === c));
  const [open, setOpen] = useState(false), [ch, setCh] = useState<Channel | ''>(''), [title, setTitle] = useState(v.result?.title || v.title), [body, setBody] = useState(v.result?.caption ?? ''), [at, setAt] = useState(''), [meta, setMeta] = useState(''), [hidden, setHidden] = useState(false);
  const channel = (ch && free.includes(ch) ? ch : free.includes(v.channel) ? v.channel : free[0]) as Channel | undefined;
  if (!channel) return null;
  const yt = channel === 'youtube', r = CHANNEL_RULES[channel];
  const go = async () => { if (await act(`/api/marketing/videos/${v.id}/publish`, 'POST', { channel, title: r.titleMax === null ? '' : title, body, privacy: hidden ? 'unlisted' : 'public', at: at ? new Date(at).toISOString() : null, metaLink: meta }, yt ? (at ? 'Időzítve. A megadott időben magától kimegy.' : 'Rendben, néhány percen belül kimegy.') : 'Kész a szöveg és a link. Tedd ki, és másold be a poszt linkjét.')) { setOpen(false); setCh(''); } };
  if (!open) return <><div><button className="btn primary small" onClick={() => setOpen(true)} data-testid="vp-open">{pubs.length ? 'Kiteszem máshova is' : 'Kiteszem'}</button></div><Note msg={msg} id="vp-msg" /></>;
  return (
    <div className="box stack" style={{ gap: 8 }} data-testid="vp-form">
      <div className="field"><label htmlFor={`vp-c${v.id}`}>Hova?</label><select id={`vp-c${v.id}`} value={channel} onChange={(e) => setCh(e.target.value as Channel)} data-testid="vp-channel">{free.map((c) => <option key={c} value={c}>{CHANNEL_LABEL[c]}</option>)}</select></div>
      {yt ? (youtube ? <div className="tiny muted">Az app teszi ki a saját csatornára: {youtube}</div> : <div className="alert warn small" data-testid="vp-no-yt">Nincs összekapcsolt YouTube-csatorna. <Link href="/beallitasok?f=marketing#videotar">Beállítás</Link></div>)
        : <div className="tiny muted">Ide te teszed ki. Az app adja a videót, a szöveget és a linket.</div>}
      {r.titleMax !== null && <div className="field"><label htmlFor={`vp-t${v.id}`}>Cím</label><input id={`vp-t${v.id}`} type="text" value={title} maxLength={r.titleMax} onChange={(e) => setTitle(e.target.value)} data-testid="vp-title" /></div>}
      <div className="field"><label htmlFor={`vp-b${v.id}`}>Szöveg (angolul)</label><textarea id={`vp-b${v.id}`} rows={4} value={body} onChange={(e) => setBody(e.target.value)} data-testid="vp-body" />{r.clickable && <div className="tiny muted">A bolti linket az app teszi a végére, ha a profilban van bolti oldal.</div>}</div>
      {yt && <div className="field"><label htmlFor={`vp-a${v.id}`}>Mikor? (üresen: most)</label><input id={`vp-a${v.id}`} type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} data-testid="vp-at" /></div>}
      {yt && <Toggle on={!hidden} onChange={(x) => setHidden(!x)} label="Nyilvános" note="Ha nem, csak az látja, akinek elküldöd a linket." testid="vp-public" onText="IGEN" offText="NEM" />}
      <details className="box"><summary className="small">Meta rövid link (nem kötelező)</summary><div className="field" style={{ marginTop: 6 }}><label htmlFor={`vp-m${v.id}`}>A Metánál készített link</label><input id={`vp-m${v.id}`} type="text" inputMode="url" placeholder="https://vr.meta.me/s/…" value={meta} onChange={(e) => setMeta(e.target.value)} data-testid="vp-meta" /><div className="tiny muted">Meta Developer Dashboard → az app → Growth → Short Links. Ebből látszik, hány Quest-vásárlás jött a videóból.</div></div></details>
      <Note msg={msg} id="vp-msg" />
      <div className="row"><button className="btn primary small" disabled={busy || (yt && !youtube) || !body.trim() || (r.titleMax !== null && !title.trim())} onClick={go} data-testid="vp-save">{yt ? (at ? 'Időzítem' : 'Kiteszem most') : 'Előkészítem'}</button><button className="btn ghost small" onClick={() => setOpen(false)}>Mégse</button></div>
    </div>
  );
}

const SOURCE = { gomb: '', kezi: '', csomag: ' · a heti csomagból', auto: ' · automatikusan' } as const;
const LINKS = { steam: 'Steam', meta: 'Meta' } as const;
const SHIFT = { kivansaglista: 'kívánságlista', eladas: 'eladás' } as const;
export function Pub({ p, admin, fileId }: { p: PubView; admin: boolean; fileId: string | null }) {
  const { busy, msg, setMsg, act } = useAct();
  const [url, setUrl] = useState('');
  const go = (body: unknown, ok: string) => act(`/api/marketing/publications/${p.id}`, 'POST', body, ok);
  const manual = p.source === 'kezi' && p.status === 'varakozik', check = p.status === 'ellenorizni';
  const label = manual ? 'Rád vár' : p.status === 'varakozik' ? (new Date(p.scheduled_at) > new Date() ? `Kimegy: ${when(p.scheduled_at)}` : 'Sorban áll') : p.status === 'feltoltes' ? `Feltöltés ${p.progress ?? 0}%` : p.status === 'kesz' ? 'Kint van' : check ? 'Nézd meg, kint van-e' : 'Nem ment ki';
  const x = p.numbers;
  return (
    <div className="box stack" style={{ gap: 6 }} data-testid="vp" data-status={p.status} data-channel={p.channel}>
      <div className="row small"><b>{CHANNEL_LABEL[p.channel]}</b><span className="spacer" /><span className={`badge ${p.status === 'kesz' ? 'b-ok' : p.status === 'hiba' || check ? 'b-bad' : 'b-info'}`} data-testid="vp-status" suppressHydrationWarning>{label}</span></div>
      {(p.finished_at && p.status === 'kesz' || SOURCE[p.source]) && <div className="tiny muted">{p.finished_at && p.status === 'kesz' ? when(p.finished_at) : ''}{SOURCE[p.source]}{p.privacy === 'unlisted' ? ' · nem nyilvános' : ''}</div>}
      {p.error && <div className={`alert ${p.status === 'hiba' || check ? 'bad' : 'warn'} small`} data-testid="vp-error">{p.error}</div>}
      {p.note && <div className="alert warn small">{p.note}</div>}
      {manual && <><textarea readOnly rows={4} value={[p.title, p.copy].filter(Boolean).join('\n\n')} aria-label="A poszt szövege" data-testid="vp-copy" />
        <div className="row" style={{ gap: 6 }}>{fileId && <a className="btn small" href={`/api/media/${fileId}?letoltes=1`}>Videó letöltése</a>}
          <button className="btn small" onClick={async () => { try { await navigator.clipboard.writeText([p.title, p.copy].filter(Boolean).join('\n\n')); setMsg({ t: 'ok', m: 'Kimásolva.' }); } catch { setMsg({ t: 'bad', m: 'Nem tudtam kimásolni, jelöld ki a szöveget.' }); } }}>Szöveg másolása</button></div>
        {!CHANNEL_RULES[p.channel].clickable && p.link && <div className="tiny muted">Itt a szövegben a link nem kattintható.</div>}</>}
      {admin && (manual || check) && <><div className="field"><label htmlFor={`vp-u${p.id}`}>A kitett poszt linkje</label><input id={`vp-u${p.id}`} type="text" inputMode="url" value={url} onChange={(e) => setUrl(e.target.value)} data-testid="vp-url" /></div>
        <div><button className="btn primary small" disabled={busy || url.trim().length < 8} onClick={() => go({ action: 'posted', url }, 'Rögzítve, innentől mérjük.')} data-testid="vp-posted">Kint van</button></div></>}
      {p.status === 'kesz' && <div className="small" data-testid="vp-result">{x ? <><b>{x.views === null ? '–' : hu(x.views)}</b> nézés · {x.likes === null ? '–' : hu(x.likes)} kedvelés · {x.comments === null ? '–' : hu(x.comments)} komment <span className="muted">({x.day === 0 ? 'ma ment ki' : `${x.day}. nap`})</span>{p.ratio !== null && <div>{p.ratio >= 1.2 ? '🟢 Jobb a szokásosnál: ' : p.ratio <= 0.8 ? '🔴 Gyengébb a szokásosnál: ' : 'A szokásos szinten: '}a középső videótok {dec(p.ratio)}-szerese.</div>}</> : <span className="muted">Még nincs mért szám.</span>}</div>}
      {p.links.map((l) => <div key={l.source} className="small" data-testid="vp-links"><b>{LINKS[l.source]}, erről a linkről:</b> {[l.visits !== null && `${hu(l.visits)} látogatás`, l.wishlists !== null && `${hu(l.wishlists)} kívánságlista`, l.purchases !== null && `${hu(l.purchases)} vásárlás`].filter(Boolean).join(' · ')}</div>)}
      {p.shifts.length > 0 && <div className="tiny muted" data-testid="vp-shift">A kitétel utáni 3 napban, az előző héthez képest: {p.shifts.map((s) => `${SHIFT[s.what]} ${s.pct > 0 ? '+' : ''}${s.pct}%`).join(', ')} (Steam, naponta). Ez egybeesés is lehet.</div>}
      {p.why && <div className="small" data-testid="vp-why"><b>Miért ment ennyire?</b> {p.why.why}<div><b>Tanulság:</b> {p.why.lesson}</div>{p.why.sure === 'gyenge' && <div className="tiny muted">Kevés jel alapján, inkább sejtés.</div>}</div>}
      {p.why_status === 'claude_irja' && <div className="tiny muted">A Claude a következő futásában megírja, miért ment ennyire.</div>}
      <Note msg={msg} id="vp-act-msg" />
      <div className="row" style={{ gap: 6 }}>
        {p.url && <a className="btn ghost small" href={p.url} target="_blank" rel="noopener noreferrer">A poszt ↗</a>}
        {admin && p.status === 'hiba' && <button className="btn primary small" disabled={busy} onClick={() => go({ action: 'retry' }, 'Újra megpróbálom.')} data-testid="vp-retry">Próbáld újra</button>}
        {admin && check && <button className="btn small" disabled={busy} onClick={() => confirm('Megnézted a YouTube Stúdióban, és tényleg nincs kint? Ha mégis kint van, kétszer menne ki.') && go({ action: 'retry', notThere: true }, 'Újra megpróbálom.')} data-testid="vp-not-there">Nincs kint, újra</button>}
        {admin && (p.status === 'varakozik' || p.status === 'hiba') && <button className="btn ghost small" disabled={busy} onClick={() => go({ action: 'cancel' }, 'Visszavonva.')} data-testid="vp-cancel">{manual ? 'Mégsem kell' : 'Visszavonom'}</button>}
      </div>
    </div>
  );
}

const MODES = [['gomb', 'Csak gombra', 'Minden videót te teszel ki.'], ['terv', 'A jóváhagyott heti csomag szerint', 'A csomagban lévő YouTube-videó a megadott időben magától kimegy.'], ['auto', 'Automatikusan', 'A jóváhagyott YouTube-videók naponta legfeljebb egyesével, a megadott órában maguktól kimennek.']] as const;
export function VideoMode({ gameId, mode, hour }: { gameId: string; mode: 'gomb' | 'terv' | 'auto'; hour: number }) {
  const { busy, msg, act } = useAct();
  const save = (m: string, h: number) => act(`/api/marketing/games/${gameId}/video-mode`, 'PUT', { mode: m, hour: h }, 'Mentve.');
  return (
    <div className="card stack" style={{ gap: 6 }} data-testid="vm"><b>Hogyan menjenek ki a videók?</b>
      {MODES.map(([k, l, d]) => <label key={k} className="row" style={{ gap: 10, alignItems: 'flex-start', flexWrap: 'nowrap' }}><input type="radio" name="vm" style={{ flexShrink: 0 }} checked={mode === k} disabled={busy} onChange={() => save(k, hour)} data-testid={`vm-${k}`} /><span className="small" style={{ minWidth: 0 }}><b>{l}</b><div className="tiny muted">{d}</div></span></label>)}
      {mode === 'auto' && <div className="field"><label htmlFor="vm-h">Hány órakor?</label><select id="vm-h" value={hour} disabled={busy} onChange={(e) => save(mode, Number(e.target.value))} data-testid="vm-hour">{Array.from({ length: 24 }, (_, i) => <option key={i} value={i}>{i}:00</option>)}</select></div>}
      <div className="tiny muted">Mindhárom módban csak olyan videó mehet ki, amelyet te vagy a felelős marketinges jóváhagyott. Automatikus módban a bekapcsolás után jóváhagyottak.</div>
      <Note msg={msg} id="vm-msg" />
    </div>
  );
}

export function Trust({ a }: { a: Agreement }) {
  return <div className="card small" data-testid="vt"><b>Mennyire ítél úgy a Claude, mint ti?</b>
    <div>{a.n === 0 ? 'Még nem döntöttetek egyetlen átnézett videóról sem.' : `${a.n} videóból ${a.same} esetben egyezett${a.pct !== null ? ` (${a.pct}%)` : ''}${a.serious ? `, ${a.serious} súlyos hibát nem vett észre` : ''}.`}</div>
    <div className="tiny muted">{a.ready ? 'Elérte a mércét. Ha szeretnéd, beszélhetünk a jóváhagyás nélküli módról.' : `A mérce: legalább ${TRUST.videos} videó, ${TRUST.pct}% egyezés és egyetlen súlyos tévedés sem. Addig (és utána is, amíg másképp nem döntesz) ti hagytok jóvá mindent.`}</div></div>;
}

/** A Steam UTM-riport és a Meta Short Links táblázat feltöltése. */
export function LinkImport() {
  const { busy, msg, setMsg } = useAct();
  const router = useRouter();
  const [wait, setWait] = useState(false);
  const send = async (source: 'steam' | 'meta', f: File | undefined) => {
    if (!f) return;
    setWait(true); setMsg(null);
    if (f.size > 3_000_000) { setWait(false); return setMsg({ t: 'bad', m: 'Túl nagy fájl (legfeljebb 3 MB).' }); }
    const r = await fileB64(f).then((data) => api<{ error?: string; matched?: number; other?: number; lower?: number }>('/api/marketing/links', 'POST', { source, data })).catch(() => null), j = r?.data;
    setWait(false);
    if (!r?.ok || !j) return setMsg({ t: 'bad', m: j?.error ?? 'Nem sikerült beolvasni.' });
    if (j.matched) router.refresh();
    setMsg(j.matched ? { t: 'ok', m: `Beolvasva: ${j.matched} videó számai.${j.lower ? ` ${j.lower} videónál a fájl kevesebbet mutat, mint a korábbi, ott a régi maradt (lehet, hogy rövidebb időszakot töltöttél le).` : ''}` } : { t: 'bad', m: `A fájlban nincs olyan sor, amely az innen kitett videók linkjéhez tartozna (${j.other ?? 0} más sor volt benne).` });
  };
  return (
    <details className="card" data-testid="vl"><summary><b>Mennyi kívánságlista és vásárlás jött a videókból?</b></summary>
      <div className="stack" style={{ marginTop: 8 }}>
        <div className="field"><label htmlFor="vl-s">Steam (CSV)</label><input id="vl-s" type="file" accept=".csv,text/csv" disabled={busy || wait} onChange={(e) => { void send('steam', e.target.files?.[0]); e.target.value = ''; }} data-testid="vl-steam" /><div className="tiny muted">Steamworks → a játék → Marketing &amp; Visibility → UTM Analytics → letöltés CSV-ben, a teljes időszakra.</div></div>
        <div className="field"><label htmlFor="vl-m">Meta (TSV)</label><input id="vl-m" type="file" accept=".tsv,.csv,text/tab-separated-values,text/csv" disabled={busy || wait} onChange={(e) => { void send('meta', e.target.files?.[0]); e.target.value = ''; }} data-testid="vl-meta" /><div className="tiny muted">Meta Developer Dashboard → az app → Growth → Short Links → export.</div></div>
        <Note msg={msg} id="vl-msg" />
        <div className="tiny muted">Csak admin látja. A Steam a linkre kattintás utáni 72 órán belüli műveletet számolja.</div></div></details>
  );
}
