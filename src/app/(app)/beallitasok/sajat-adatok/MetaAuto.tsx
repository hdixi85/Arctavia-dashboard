'use client';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/components/api';
import { askExt, type ExtInfo } from '@/components/meta-ext';
import { Toggle } from '@/components/Toggle';
import type { MetaView } from '@/lib/meta-sales';

const when = (s: string | null) => (s ? new Intl.DateTimeFormat('hu-HU', { timeZone: 'Europe/Budapest', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(s)) : 'még soha');

/** Meta (Quest) eladások: engedély + kapcsoló, a böngésző-bővítmény összekapcsolása, ismeretlen játék elnevezése. Csak admin. */
export function MetaAuto({ v }: { v: MetaView }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [note, setNote] = useState(v.settings.note);
  const [ext, setExt] = useState<ExtInfo | null | undefined>(undefined);
  const [names, setNames] = useState<Record<string, string>>({});
  const look = useCallback(() => { void askExt('ping').then(setExt); }, []);
  useEffect(look, [look]);

  const post = async <T,>(b: object, ok: string) => {
    setBusy(true); setMsg(null);
    const r = await api<T & { error?: string }>('/api/own-data/meta', 'POST', b);
    setBusy(false);
    setMsg(r.ok ? { ok: true, text: ok } : { ok: false, text: r.data?.error ?? 'Nem sikerült.' });
    if (r.ok) router.refresh();
    return r;
  };
  const pair = async () => {
    const r = await post<{ key: string; id: string }>({ action: 'kulcs', label: /Windows/.test(navigator.userAgent) ? 'Windows-gép böngészője' : 'Böngésző' }, 'Összekapcsolva. Következő lépés: egyszer mutasd meg neki a letöltést (4. lépés).');
    if (!r.ok) return;
    const e = await askExt('par', { key: r.data.key }, 4000);
    setExt(e);
    if (!e?.paired) { await api('/api/own-data/meta', 'POST', { action: 'kulcs_vissza', id: r.data.id }); router.refresh(); setMsg({ ok: false, text: 'A bővítmény nem vette át a kapcsolatot. Töltsd újra ezt az oldalt, és próbáld újra.' }); }
  };
  const unknown = v.apps.filter((a) => !a.name);
  return (
    <div className="card stack" style={{ gap: 8 }} data-testid="meta-auto">
      <b>Meta Quest-eladások (napi)</b>
      <div className="tiny muted">Forrás: a Meta havi pénzügyi jelentése, napi bontásban. A letöltést a te gépeden futó böngésző-bővítmény végzi, ott, ahol már be vagy lépve. Meta-jelszót az app nem kér és nem lát.</div>
      <div className="small" data-testid="meta-range">{v.last ? <>Adat: {v.first} – {v.last}{v.timezone ? ` (${v.timezone})` : ''}{v.companies > 1 ? ` · ${v.companies} cég` : ''}</> : 'Még nincs betöltött nap.'}
        {v.missing > 0 && <div className="tiny b-warn">{v.missing} nap hiányzik közben (pl. {v.missingSample.join(', ')}). Az adott hónap jelentését kézzel feltöltve pótolható.</div>}</div>

      <label className="stack small" style={{ gap: 4 }}>Mire kaptatok engedélyt a Metától? (ki mondta, mikor, mire)
        <textarea style={{ minHeight: 64 }} maxLength={500} value={note} disabled={v.settings.auto || busy} onChange={(e) => setNote(e.target.value)} data-testid="meta-note" /></label>
      <Toggle on={v.settings.auto} busy={busy} testid="meta-auto-toggle" label="Meta-letöltés a gépemről" note="Az „Eladások frissítése” gombra, egy kattintással az összes játék. A Facebook feltételei ehhez a Meta engedélyét kérik."
        onChange={(on) => void post({ action: 'auto', on, note }, on ? 'Bekapcsolva.' : 'Kikapcsolva.')} />
      {v.settings.auto && <Toggle on={v.settings.daily} busy={busy} testid="meta-daily-toggle" label="Naponta egyszer magától is" note="10 óra után, gombnyomás nélkül, ha a géped és a böngésző fut."
        onChange={(on) => void post({ action: 'napi', on }, on ? 'Naponta magától is lefut.' : 'Csak gombnyomásra fut.')} />}

      <details open={v.settings.auto && !v.keys.some((k) => k.taught)} data-testid="meta-setup">
        <summary className="small" style={{ cursor: 'pointer' }}><b>Egyszeri beállítás a gépeden</b></summary>
        <ol className="small stack" style={{ gap: 6, margin: '6px 0 0', paddingLeft: 20 }}>
          <li><a className="lnk" href="/api/own-data/meta/bovitmeny" download data-testid="meta-ext-download">Töltsd le a bővítményt</a>, majd a fájlon jobb gomb → „Az összes kibontása”. A kibontott mappát később se töröld.</li>
          <li>Chrome-ban nyisd meg a <b>chrome://extensions</b> címet (Edge-ben: edge://extensions). Kapcsold be a „Fejlesztői módot”, nyomd meg a „Kicsomagolt bővítmény betöltése” gombot, és válaszd ki a kibontott mappát.</li>
          <li>Töltsd újra ezt az oldalt, és nyomd meg: <button className="btn small" disabled={busy || !ext} onClick={pair} data-testid="meta-pair">{ext?.paired ? 'Összekapcsolás újra' : 'Összekapcsolás'}</button></li>
          <li>Nyisd meg a <a className="lnk" href="https://developers.meta.com/vr/manage/" target="_blank" rel="noreferrer">Meta fejlesztői oldalát</a> → Organization → Financial Reports. Itt frissítsd az oldalt, majd töltsd le egyszer a legfelső (folyó havi) „Monthly Report (.csv)” jelentést. A bővítmény ebből megtanulja, és a fájlt rögtön be is küldi.</li>
        </ol>
        <div className="small" style={{ marginTop: 6 }} data-testid="meta-ext-state">{ext === undefined ? 'Bővítmény keresése…' : ext === null ? 'Ebben a böngészőben nincs bővítmény.'
          : `Bővítmény: ${ext.version} · ${ext.paired ? 'összekapcsolva' : 'még nincs összekapcsolva'} · ${ext.taught ? 'ismeri a letöltést' : 'a letöltést még nem mutattad meg'}${ext.version !== v.version ? ` · új változat érhető el (${v.version}), töltsd le újra` : ''}`}{ext?.issue && <div className="tiny b-warn">{ext.issue}</div>}</div>
      </details>

      {v.keys.map((k) => <div key={k.id} className="row small" style={{ gap: 6, flexWrap: 'wrap' }} data-testid="meta-key"><span>{k.label} · utoljára jelentkezett: {when(k.last_seen_at)}{k.taught ? '' : ' · még nem ismeri a letöltést'}</span>
        <button className="btn small" disabled={busy} onClick={() => { if (confirm('Leválasztod ezt a böngészőt? Utána nem tud több adatot küldeni.')) void post({ action: 'kulcs_vissza', id: k.id }, 'Leválasztva.'); }} data-testid="meta-key-revoke">Leválasztás</button></div>)}

      {unknown.length > 0 && <div className="stack" style={{ gap: 6 }} data-testid="meta-unknown">
        <b className="small">Melyik játék ez?</b>
        <div className="tiny muted">A Meta jelentésében csak azonosító van, név nincs. Válaszd ki egyszer, utána mindig névvel látszik.</div>
        {unknown.map((a) => <div key={a.app_id} className="row small" style={{ gap: 6, flexWrap: 'wrap' }}>
          <span>{a.app_id} · {a.units} db</span>
          <select style={{ width: 'auto', maxWidth: '100%' }} value={names[a.app_id] ?? ''} onChange={(e) => setNames({ ...names, [a.app_id]: e.target.value })} data-testid="meta-name"><option value="">Válassz…</option>{v.studio.map((x) => <option key={x}>{x}</option>)}</select>
          <button className="btn small" disabled={busy || !names[a.app_id]} onClick={() => void post({ action: 'nev', appId: a.app_id, name: names[a.app_id] }, 'Név mentve.')} data-testid="meta-name-save">Mentés</button></div>)}
      </div>}
      {msg && <div className={`small ${msg.ok ? '' : 'b-bad'}`} role="status" data-testid="meta-msg">{msg.text}</div>}
    </div>
  );
}
