'use client';
import { GOAL_LABEL, GOALS } from '@/lib/outreach-goals';
import Link from 'next/link';
import { Icon } from '@/components/Icon';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api } from '@/components/api';
import type { CreatorListItem } from '@/lib/creators';
import { FORMAT_LABEL, PLATFORM_LABEL, PROFILE_LABEL, type Profile } from '@/lib/creators/util';

type SP = Record<string, string | undefined>;
const n = (x: number | string | null | undefined) => (x === null || x === undefined ? 'nem ismert' : Number(x).toLocaleString('hu-HU'));
const day = (s: string | null) => (s ? new Date(s).toLocaleDateString('hu-HU') : '—');
const CONF: Record<string, string> = { magas: 'magas', kozepes: 'közepes', alacsony: 'alacsony' };
const CK: Record<string, string> = { x: 'X', instagram: 'Instagram DM', discord: 'Discord', tiktok: 'TikTok DM', egyeb: 'egyéb kontakt' };

export function CreatorsBoard({ sp, data, games, youtube, templates, refresh, canRefresh = false }: { canRefresh?: boolean; sp: SP; data: { items: CreatorListItem[]; profile: Profile; game: { name: string } | null; truncated?: boolean }; games: { id: string; name: string }[]; youtube: boolean;
  templates: { id: string; name: string }[]; refresh?: { lastSuccessAt: string | null; pending: number; requested: boolean } }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [f, setF] = useState({ url: '', name: '', followers: '', country: '', languages: '', focus: '', email: '', emailSource: '' });
  const [yq, setYq] = useState('');
  const [sel, setSel] = useState<string[]>([]);
  const [o, setO] = useState({ goal: 'bemutatkozas', brand: 'arctavia', embargo: '', channel: 'email', tpl: '', mode: 'ai', cc: true });
  const selectable = data.items.filter((c) => !c.blocked).map((c) => c.id);
  // szűrésváltáskor a kijelölés csak a látható creatorokra vonatkozhat
  useEffect(() => { setSel((x) => x.filter((id) => selectable.includes(id))); }, [data.items]); // eslint-disable-line react-hooks/exhaustive-deps
  const qs = Object.entries(sp).filter(([, v]) => v).map(([k, v]) => `${k}=${encodeURIComponent(v!)}`).join('&');
  const [yres, setYres] = useState<{ id: string; title: string; description: string; url: string; known: boolean }[]>([]);
  const href = (patch: SP) => { const x = { ...sp, ...patch }; const qs = Object.entries(x).filter(([, v]) => v).map(([k, v]) => `${k}=${encodeURIComponent(v!)}`).join('&'); return `/kreatorok${qs ? '?' + qs : ''}`; };
  const run = async (p: Promise<{ ok: boolean; data: { error?: string } & Record<string, unknown> }>, ok: (d: Record<string, unknown>) => string) => {
    setBusy(true); setMsg(''); const r = await p; setBusy(false); setMsg(r.ok ? ok(r.data) : r.data?.error ?? 'Nem sikerült.'); if (r.ok) router.refresh(); return r.ok;
  };
  const add = (url: string, name = '') => run(api('/api/creators', 'POST', {
    url, name: name || f.name || undefined, followers: f.followers ? Number(f.followers.replace(/\s/g, '')) : null, country: f.country.toUpperCase() || undefined,
    languages: f.languages.split(/[,;]/).map((x) => x.trim()).filter(Boolean), focus: f.focus.split(/[,;]/).map((x) => x.trim()).filter(Boolean),
    businessEmail: f.email || undefined, emailSource: f.emailSource || undefined,
  }), (d) => (d.existed ? 'Ez a csatorna már szerepel.' : 'Felvéve.') + (d.measured ? ' Mérés kész.' : '') + (d.note ? ` ${d.note}` : ''));
  const activeFilters = [sp.sort, sp.g, sp.pl, sp.q, sp.c, sp.l, sp.mu, sp.fmin, sp.fmax, sp.med, sp.rel, sp.akt].filter(Boolean).length;
  return (
    <div className="stack" data-testid="creators">
      {msg && <div className="card small" role="status" data-testid="creators-msg">{msg}</div>}
      {refresh && (
        <div className="row tiny muted" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center' }} data-testid="creator-refresh">
          <span>Creatorlista utolsó teljes frissítése: <b>{refresh.lastSuccessAt ? new Date(refresh.lastSuccessAt).toLocaleDateString('hu-HU', { timeZone: 'Europe/Budapest' }) : 'még nem volt'}</b>
            {' '}· magától havonta egyszer (a hónap 1-jétől){refresh.pending > 0 && youtube ? ` · ${refresh.requested ? 'kézi frissítés folyamatban' : 'frissítésre vár'}: ${refresh.pending} csatorna` : ''}{!youtube ? ' · YouTube-kulcs nélkül nem fut' : ''}</span>
          {canRefresh && <button className="btn ghost small" disabled={busy || !youtube} title={youtube ? '' : 'YOUTUBE_API_KEY kell'} data-testid="creator-refresh-btn"
            onClick={() => run(api('/api/creators/refresh', 'POST', {}), () => 'A frissítés elindult – adagokban, a YouTube-keretet kímélve.')}>↻ Creator-lista frissítése</button>}
        </div>
      )}
      <div className="chips2" role="group" aria-label="Profil">
        {(['vr', 'pc', 'mobil', 'egyeb'] as Profile[]).map((p) => <Link key={p} href={href({ prof: p })} className={`chip2 ${data.profile === p ? 'on' : ''}`} data-testid={`prof-${p}`}>{PROFILE_LABEL[p]}</Link>)}
      </div>
      <details className="filters" open={activeFilters > 0} data-testid="c-filters">
        <summary className="filters-sum"><Icon name="filter" size={18} /> Szűrők és keresés{activeFilters ? <span className="ibadge">{activeFilters}</span> : null}</summary>
        <div className="stack filters-body" style={{ gap: 8 }}>
      <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
        <select aria-label="Rendezés" value={sp.sort ?? ''} onChange={(e) => router.push(href({ sort: e.target.value || undefined }))} style={{ width: 'auto', minHeight: 36 }} data-testid="c-sort">
          <option value="">Fit-pont szerint</option><option value="kovetok">Feliratkozók / követők szerint</option><option value="nezettseg">Átlagos nézettség szerint</option>
        </select>
        <select aria-label="Játék" value={sp.g ?? ''} onChange={(e) => router.push(href({ g: e.target.value || undefined }))} style={{ width: 'auto', minHeight: 36, maxWidth: 200 }} data-testid="c-game">
          <option value="">Játékhoz illesztés: nincs</option>{games.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
        </select>
        <select aria-label="Platform" value={sp.pl ?? ''} onChange={(e) => router.push(href({ pl: e.target.value || undefined }))} style={{ width: 'auto', minHeight: 36 }}>
          <option value="">Minden platform</option>{Object.entries(PLATFORM_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
      </div>
      <form className="stack" style={{ gap: 6 }} data-testid="c-filter" onSubmit={(e) => { e.preventDefault(); const fd = new FormData(e.currentTarget); const v = (k: string) => (fd.get(k) as string)?.trim() || undefined;
        router.push(href({ q: v('q'), c: v('c'), l: v('l'), mu: v('mu'), fmin: v('fmin'), fmax: v('fmax'), med: v('med'), rel: fd.get('rel') ? '1' : undefined, akt: fd.get('akt') ? '1' : undefined })); }}>
        <div className="row" style={{ gap: 6 }}>
          <input type="text" name="q" defaultValue={sp.q ?? ''} placeholder="Név, csatorna vagy téma" aria-label="Keresés" style={{ flex: 1, minWidth: 0 }} />
          <button className="btn ghost" data-testid="c-filter-go">Szűrés</button>
        </div>
        <details open={!!(sp.mu || sp.c || sp.l || sp.fmin || sp.fmax || sp.med || sp.rel || sp.akt)}>
          <summary className="small muted">További szűrők (műfaj, méret, ország, aktivitás)</summary>
          <div className="stack" style={{ gap: 6, marginTop: 6 }}>
            <input type="text" name="mu" defaultValue={sp.mu ?? ''} placeholder="Műfaj (pl. shooter, horror)" aria-label="Műfaj" data-testid="c-genre" />
            <div className="grid2">
              <input type="text" name="fmin" defaultValue={sp.fmin ?? ''} placeholder="Követő legalább" aria-label="Követők legalább" inputMode="numeric" data-testid="c-fmin" />
              <input type="text" name="fmax" defaultValue={sp.fmax ?? ''} placeholder="Követő legfeljebb" aria-label="Követők legfeljebb" inputMode="numeric" data-testid="c-fmax" />
              <input type="text" name="med" defaultValue={sp.med ?? ''} placeholder="Medián nézés legalább" aria-label="Medián nézettség legalább" inputMode="numeric" data-testid="c-med" />
              <div className="grid2" style={{ gap: 6 }}>
                <input type="text" name="c" defaultValue={sp.c ?? ''} placeholder="Ország" aria-label="Ország" />
                <input type="text" name="l" defaultValue={sp.l ?? ''} placeholder="Nyelv" aria-label="Nyelv" />
              </div>
            </div>
            <label className="row small" style={{ gap: 6 }}><input type="checkbox" name="rel" defaultChecked={sp.rel === '1'} data-testid="c-rel" />Csak releváns videóval (a kiválasztott játék / műfaj)</label>
            <label className="row small" style={{ gap: 6 }}><input type="checkbox" name="akt" defaultChecked={sp.akt === '1'} data-testid="c-akt" />Aktív az utolsó 30 napban</label>
            <div className="tiny muted">A méretsáv csatornánként számít (a platformok követőszámát nem adjuk össze). Ország és nyelv: a csatorna saját megadása.</div>
          </div>
        </details>
      </form>
        </div>
      </details>
      <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
        <b className="small" data-testid="c-count">{data.items.length} creator a szűrésben</b>
        {data.truncated && <span className="tiny b-warn">A keresés a legutóbb felvett 300 creatoron fut – szűkíts névvel / témával, hogy a többi is látsszon.</span>}
        <a className="btn ghost small" href={`/api/creators/export${qs ? '?' + qs : ''}`} download data-testid="c-export">Lista letöltése (CSV / Excel)</a>
        {selectable.length > 0 && <label className="row small" style={{ gap: 6 }}><input type="checkbox" checked={selectable.every((id) => sel.includes(id))} onChange={(e) => setSel(e.target.checked ? selectable : [])} data-testid="c-select-all" />Mind kijelölése ({selectable.length} szűrt)</label>}
      </div>
      <div className="tiny muted">{data.game ? `Fit a(z) „${data.game.name}” játékhoz, ` : ''}{PROFILE_LABEL[data.profile]} profillal. Az ország és a nyelv a csatorna saját megadása – a nézők összetételét egyik platform sem adja ki. A követőszámokat platformonként mutatjuk, nem adjuk össze. A fit-pont nem írja felül a nyers rendezést.</div>

      <ul className="list" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
        {data.items.length === 0 && <p className="empty">Nincs a szűrésnek megfelelő creator.</p>}
        {data.items.map((c) => (
          <li key={c.id}>
            <div className="card small stack" style={{ gap: 6 }} data-testid="creator-card">
              <div className="row" style={{ gap: 8 }}>
                {!c.blocked && <input type="checkbox" aria-label={`${c.name} kijelölése megkereséshez`} checked={sel.includes(c.id)} onChange={(e) => setSel(e.target.checked ? [...sel, c.id] : sel.filter((x) => x !== c.id))} data-testid="c-select" />}
                <Link href={`/kreatorok/${c.id}`} style={{ flex: 1, overflowWrap: 'anywhere' }}><b>{c.name}</b></Link>
                {c.blocked && <span className="badge b-bad">tiltólistán</span>}
                {c.fit?.score !== null && c.fit?.score !== undefined ? <span className="badge" data-testid="fit-score" title={c.fit.why}>fit {c.fit.score}</span> : <span className="badge b-muted">fit: nincs adat</span>}
              </div>
              {c.fit && <div className="tiny muted">{c.fit.why}{c.fit.why ? ' · ' : ''}adatbiztonság: {CONF[c.fit.confidence]}</div>}
              {c.channels.map((ch) => (
                <div key={ch.id} className="tiny" data-testid="channel-row">
                  <b>{PLATFORM_LABEL[ch.platform]}</b> · {ch.platform === 'youtube' ? 'feliratkozó' : 'követő'}: <b>{n(ch.followers)}</b> <span className="muted">({ch.source === 'youtube_api' ? 'YouTube API' : ch.source === 'csv' ? 'CSV' : 'kézi'}{ch.followers_at ? `, ${day(ch.followers_at)}` : ''})</span>
                  {ch.stats.map((s) => <div key={s.format} data-testid="stat-row">{FORMAT_LABEL[s.format] ?? s.format}: átlag <b>{n(s.avg_views)}</b> · medián <b>{n(s.median_views)}</b> · minta {s.sample_n} videó ({day(s.period_from)} – {day(s.period_to)})
                    {s.flags.insufficient && <span className="b-warn"> · kevés minta</span>}{s.flags.outliers.length > 0 && <span className="b-warn"> · {s.flags.outliers.length} kiugró videó</span>}{s.flags.tooFresh > 0 && <span className="muted"> · {s.flags.tooFresh} db 7 napnál frissebb (külön ablak)</span>}</div>)}
                  {ch.stats.length === 0 && <div className="muted">Nincs nézettségi minta (nem nulla – nem mértük).</div>}
                  {ch.examples.length > 0 && <div className="muted">Példa: {ch.examples.map((v, i) => <span key={v.url}>{i ? ' · ' : ''}<a className="lnk" href={v.url} target="_blank" rel="noopener noreferrer">{v.title.slice(0, 50) || 'videó'}</a></span>)}</div>}
                </div>
              ))}
              <div className="tiny muted">{c.business_email ? 'Van nyilvános üzleti e-mail' : 'Nincs nyilvános üzleti e-mail'}{c.contacts.length ? ` · ${c.contacts.map((k) => CK[k.kind] ?? k.kind).join(', ')}` : ''}{data.game || sp.mu ? ` · releváns videó: ${c.relevant}` : ''} · utolsó megkeresés: {c.lastOutreach ? `${day(c.lastOutreach.at)} (${c.lastOutreach.status})` : 'még nem'}</div>
            </div>
          </li>
        ))}
      </ul>

      {sel.length > 0 && (
        <div className="card stack" style={{ gap: 6 }} data-testid="outreach-bar">
          <b className="small">Megkeresés {sel.length} creatornak – mindenki külön, szerkeszthető piszkozatot kap (semmi nem megy ki)</b>
          {!sp.g && <div className="tiny b-warn">Előbb válaszd ki fent a játékot („Játékhoz illesztés”).</div>}
          <div className="grid2">
            <select value={o.goal} onChange={(e) => setO({ ...o, goal: e.target.value })} aria-label="Cél" data-testid="o-goal">
              {GOALS.map((g) => <option key={g} value={g}>{GOAL_LABEL[g]}{g === 'fizetett' ? ' (árígéret nélkül)' : g === 'utankovetes' ? ' (csak válasz nélküli után, egyszer, a 12. napon)' : ''}</option>)}</select>
            <select value={o.brand} onChange={(e) => setO({ ...o, brand: e.target.value })} aria-label="Márka"><option value="arctavia">Arctavia</option><option value="xreal">XREAL Games</option></select>
            <select value={o.channel} onChange={(e) => setO({ ...o, channel: e.target.value })} aria-label="Csatorna" data-testid="o-channel">
              <option value="email">E-mail (az appból küldhető)</option><option value="x">X – kézi küldés</option><option value="instagram">Instagram – kézi küldés</option><option value="discord">Discord – kézi küldés</option><option value="tiktok">TikTok – kézi küldés</option><option value="egyeb">Egyéb – kézi küldés</option></select>
            <select value={o.tpl ? `${o.mode}|${o.tpl}` : 'ai'} onChange={(e) => { const [m, id] = e.target.value.split('|'); setO({ ...o, mode: m, tpl: id ?? '' }); }} aria-label="Szöveg" data-testid="o-text">
              <option value="ai">Szöveg: AI-tervezet</option>
              {templates.map((t) => <option key={`s${t.id}`} value={`sablon|${t.id}`}>Sablon szó szerint: {t.name}</option>)}
              {templates.map((t) => <option key={`a${t.id}`} value={`sablon_ai|${t.id}`}>Sablon + AI személyre szabás: {t.name}</option>)}
            </select>
          </div>
          {o.channel === 'email' && <label className="row small" style={{ gap: 6 }}><input type="checkbox" checked={o.cc} onChange={(e) => setO({ ...o, cc: e.target.checked })} data-testid="o-cc" />Márk másolatban (CC) – levelenként levehető</label>}
          <input type="datetime-local" value={o.embargo} onChange={(e) => setO({ ...o, embargo: e.target.value })} aria-label="Embargo (nem kötelező)" />
          {o.mode !== 'sablon' && sel.length > 20 && <div className="tiny b-warn">AI-val egyszerre legfeljebb 20 készülhet – válassz kevesebbet, vagy „Sablon szó szerint” módot (max. 200).</div>}
          <button className="btn" disabled={busy || !sp.g || (o.mode !== 'sablon' && sel.length > 20)} data-testid="o-create" onClick={async () => {
            const ok = await run(api('/api/outreach', 'POST', { creatorIds: sel, gameId: sp.g, goal: o.goal, brand: o.brand, embargoAt: o.embargo ? new Date(o.embargo).toISOString() : null,
              channel: o.channel, templateId: o.tpl || null, mode: o.tpl ? o.mode : 'ai', ccMark: o.cc }),
              (d) => `${(d.created as unknown[]).length} piszkozat készült${((d.requested as unknown[] | undefined) ?? []).length ? `, ${(d.requested as unknown[]).length} levelet a Claude ír meg (a következő futásban; utána itt jelenik meg)` : ''}${(d.skipped as { reason: string }[]).length ? `; kihagyva: ${(d.skipped as { reason: string }[]).map((x) => x.reason).join(' ')}` : ''}. Semmi nem ment ki.`);
            if (ok) router.push('/kreatorok/megkeresesek'); }}>Piszkozatok készítése ({sel.length})</button>
        </div>
      )}
      {youtube ? (
        <details className="card small"><summary>YouTube-keresés</summary>
          <form className="row" style={{ gap: 6, marginTop: 6 }} onSubmit={async (e) => { e.preventDefault(); setBusy(true); const r = await api<{ items?: typeof yres; error?: string }>('/api/creators/youtube', 'POST', { q: yq }); setBusy(false); if (r.ok) setYres(r.data.items ?? []); else setMsg(r.data?.error ?? 'Nem sikerült.'); }}>
            <input type="text" value={yq} onChange={(e) => setYq(e.target.value)} placeholder="pl. quest 3 shooter" aria-label="YouTube keresőszó" style={{ flex: 1 }} /><button className="btn ghost" disabled={busy}>Keresés</button>
          </form>
          {yres.map((y) => <div key={y.id} className="row tiny" style={{ gap: 6, marginTop: 6 }}><span style={{ flex: 1 }}><b>{y.title}</b> <span className="muted">{y.description.slice(0, 80)}</span></span>
            {y.known ? <span className="muted">már szerepel</span> : <button className="btn small" disabled={busy} onClick={() => add(y.url, y.title)}>Felvétel</button>}</div>)}
          <div className="tiny muted">Hivatalos YouTube Data API; egy keresés 100 kvótaegység.</div>
        </details>
      ) : <div className="tiny muted">YouTube API-kulcs nélkül a csatornaadatok kézzel vagy CSV-ből vihetők fel. TikTok-hoz nincs kereskedelmi célra engedélyezett adat-API: kézi / CSV.</div>}

      <div className="section-title">Creator felvétele</div>
      <form className="card stack" style={{ gap: 6 }} onSubmit={async (e) => { e.preventDefault(); if (await add(f.url)) setF({ url: '', name: '', followers: '', country: '', languages: '', focus: '', email: '', emailSource: '' }); }}>
        <input type="text" value={f.url} onChange={(e) => setF({ ...f, url: e.target.value })} placeholder="Csatorna linkje (YouTube, TikTok, Instagram, Twitch)" aria-label="Csatorna linkje" required data-testid="c-url" />
        <div className="grid2">
          <input type="text" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Név" aria-label="Név" data-testid="c-name" />
          <input type="text" value={f.followers} onChange={(e) => setF({ ...f, followers: e.target.value })} placeholder="Követők (ha nem YouTube)" aria-label="Követők" inputMode="numeric" data-testid="c-followers" />
          <input type="text" value={f.country} onChange={(e) => setF({ ...f, country: e.target.value })} placeholder="Ország (HU, US…)" aria-label="Ország kód" maxLength={2} />
          <input type="text" value={f.languages} onChange={(e) => setF({ ...f, languages: e.target.value })} placeholder="Nyelvek (en, hu)" aria-label="Nyelvek" />
        </div>
        <input type="text" value={f.focus} onChange={(e) => setF({ ...f, focus: e.target.value })} placeholder="Témák (vr, quest, horror…)" aria-label="Témák" data-testid="c-focus" />
        <div className="grid2">
          <input type="text" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} placeholder="Nyilvános üzleti e-mail" aria-label="Üzleti e-mail" />
          <input type="text" value={f.emailSource} onChange={(e) => setF({ ...f, emailSource: e.target.value })} placeholder="Hol tette közzé? (link)" aria-label="E-mail forrása" />
        </div>
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <button className="btn" disabled={busy} data-testid="c-add">Felvétel</button>
          <label className="btn ghost" style={{ cursor: 'pointer' }}>CSV-import<input type="file" accept=".csv,text/csv" hidden data-testid="c-csv"
            onChange={async (e) => { const file = e.target.files?.[0]; if (file) await run(api('/api/creators/csv', 'POST', { text: await file.text() }), (d) => `CSV: ${d.created} új creator, ${d.existing} már megvolt, ${d.videos} videó${(d.errors as unknown[]).length ? `, ${(d.errors as unknown[]).length} hibás sor` : ''}.`); }} /></label>
        </div>
        <div className="tiny muted">Csak nyilvánosan megadott üzleti kontaktot tárolunk, a forrásával; privát címet nem. CSV: name, url, followers, country, languages, focus, business_email, email_source, x, discord, instagram_dm, contact_source – vagy videóminta: channel_url, video_url, published, views, format (short / long / live / reel / tiktok).</div>
      </form>
      <Link className="lnk small" href={href({ blk: sp.blk === '1' ? undefined : '1' })}>{sp.blk === '1' ? 'Tiltólistások elrejtése' : 'Tiltólistán lévők mutatása'}</Link>
    </div>
  );
}
