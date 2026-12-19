'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/components/api';
import { metricLabel, METRICS, PLATFORM_LABEL, PLATFORMS, type Metric, type Platform, type PostRow, type Snapshot } from '@/lib/content/shared';

type Status = { youtubeKey: boolean; channels: string[]; lastDiscover: { at?: string; added?: number; error?: string } | null; auto: Record<Platform, { auto: boolean; need: string }>; configured: Record<Platform, boolean> };
const nf = new Intl.NumberFormat('hu-HU');
const n = (x: number | null | undefined) => (x === null || x === undefined ? '—' : nf.format(Number(x)));
const day = (s: string | null) => (s ? new Intl.DateTimeFormat('hu-HU', { timeZone: 'Europe/Budapest', year: 'numeric', month: 'short', day: 'numeric' }).format(new Date(s)) : '—');
const when = (s: string | null) => (s ? new Intl.DateTimeFormat('hu-HU', { timeZone: 'Europe/Budapest', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(s)) : '—');
const ageDays = (s: string | null) => (s ? Math.max(0, Math.floor((Date.now() - new Date(s).getTime()) / 86_400_000)) : null);
const SRC: Record<string, string> = { youtube_api: 'YouTube API', kezi: 'kézi' };
const line = (s: Snapshot | null, p: Platform) => (s ? METRICS.filter((k) => s[k] !== null).map((k) => `${metricLabel(p, k)}: ${n(s[k])}`).join(' · ') || 'nincs szám' : '—');

function MetricsForm({ id, platform, onDone }: { id: string; platform: Platform; onDone: (msg: string, ok: boolean) => void }) {
  const [v, setV] = useState<Partial<Record<Metric, string>>>({});
  const [at, setAt] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    const body: Record<string, unknown> = { action: 'meres', id, measuredAt: at ? new Date(at).toISOString() : null, note: note || null };
    for (const k of METRICS) {
      const raw = (v[k] ?? '').replace(/[\s.]/g, '');
      if (raw === '') continue;
      if (!/^\d+$/.test(raw)) { onDone(`${metricLabel(platform, k)}: csak egész szám adható meg.`, false); return; }
      body[k] = Number(raw);
    }
    setBusy(true);
    const r = await api<{ error?: string }>('/api/content', 'POST', body);
    setBusy(false);
    onDone(r.ok ? 'Mentve.' : r.data?.error ?? 'Nem sikerült.', r.ok);
  };
  return (
    <div className="stack" style={{ gap: 6 }} data-testid="content-metrics-form">
      <div className="tiny muted">Csak a platformon látott számot írd be; amit nem látsz, hagyd üresen (az nem nulla).</div>
      <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
        {METRICS.map((k) => (
          <label key={k} className="tiny" style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>{metricLabel(platform, k)}
            <input type="text" inputMode="numeric" value={v[k] ?? ''} onChange={(e) => setV({ ...v, [k]: e.target.value })} style={{ width: 96 }} data-testid={`content-m-${k}`} />
          </label>
        ))}
      </div>
      <label className="tiny">Mikor láttad (üresen: most) <input type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} data-testid="content-m-at" /></label>
      <input type="text" placeholder="Megjegyzés (nem kötelező)" value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} />
      <button className="btn" disabled={busy} onClick={save} data-testid="content-metrics-save">Számok mentése</button>
    </div>
  );
}

function Item({ p, games, edit, onMsg }: { p: PostRow; games: { id: string; name: string }[]; edit: boolean; onMsg: (m: string, ok: boolean) => void }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const post = async (b: object, ok: string) => {
    const r = await api<{ error?: string }>('/api/content', 'POST', b);
    onMsg(r.ok ? ok : r.data?.error ?? 'Nem sikerült.', r.ok);
    if (r.ok) router.refresh();
  };
  const age = ageDays(p.published_at);
  return (
    <div className="card small stack" style={{ gap: 4, minWidth: 0 }} data-testid="content-item" data-platform={p.platform}>
      <div className="row" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'baseline' }}>
        <span className="badge b-info">{PLATFORM_LABEL[p.platform]}</span>
        {p.format && <span className="tiny muted">{p.format}</span>}
        <a href={p.url} target="_blank" rel="noopener noreferrer" style={{ overflowWrap: 'anywhere', flex: 1, minWidth: 0 }}>{p.title ?? p.url}</a>
      </div>
      <div className="tiny muted" style={{ overflowWrap: 'anywhere' }}>
        Megjelent: {day(p.published_at)}{age !== null ? ` (${age} napja)` : p.platform === 'youtube' ? ' – a YouTube-kulccsal magától kitöltődik' : ' – add meg a dátumot a mérföldkövekhez'}{p.published_source === 'youtube_api' ? ' · a YouTube szerint' : ''}
        {p.source === 'youtube_csatorna' ? ' · a csatornáról automatikusan felvéve' : ''}
      </div>
      <div className="tiny">
        {p.game_name ? <>Játék: <b>{p.game_name}</b></> : <span className="b-warn">Nincs játékhoz kötve</span>}
        {edit && <select value={p.game_id ?? ''} onChange={(e) => post({ action: 'modosit', id: p.id, gameId: e.target.value || null }, 'Játék mentve.')} style={{ marginLeft: 6, maxWidth: '60%' }} aria-label="Játék" data-testid="content-game">
          <option value="">— nincs —</option>{games.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select>}
      </div>
      <div className="small" data-testid="content-latest">Legutóbb ({p.latest ? `${when(p.latest.measured_at)}, ${SRC[p.latest.source] ?? p.latest.source}` : 'még nincs mérés'}): {line(p.latest, p.platform)}</div>
      <div className="tiny" style={{ overflowWrap: 'anywhere' }} data-testid="content-milestones">
        Nézés a megjelenés után: {p.milestones.map((m) => `${m.day}. nap: ${m.snap ? n(m.snap.views) : '—'}`).join(' · ')}
      </div>
      {p.last_fetch_error && <div className="tiny b-bad">Automatikus letöltés: {p.last_fetch_error}</div>}
      {edit && <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
        <button className="btn" onClick={() => setOpen(!open)} data-testid="content-metrics-open">{open ? 'Bezár' : 'Számok beírása'}</button>
        {!p.published_at && <input type="date" aria-label="Megjelenés napja" onChange={(e) => e.target.value && post({ action: 'modosit', id: p.id, publishedAt: new Date(`${e.target.value}T12:00:00`).toISOString() }, 'Dátum mentve.')} data-testid="content-date-set" />}
        <button className="btn" onClick={() => { if (confirm('Biztosan törlöd a listából? (A platformon nem töröl semmit.)')) post({ action: 'torol', id: p.id }, 'Törölve a listából.'); }} data-testid="content-delete">Törlés a listából</button>
      </div>}
      {open && <MetricsForm id={p.id} platform={p.platform} onDone={(m, ok) => { onMsg(m, ok); if (ok) { setOpen(false); router.refresh(); } }} />}
    </div>
  );
}

export function ContentBoard({ posts, status, games, filter, edit, admin, social = null }: { posts: PostRow[]; status: Status; games: { id: string; name: string }[]; filter: { game: string | null; platform: string | null }; edit: boolean; admin: boolean; social?: number | null }) {
  const router = useRouter();
  const [url, setUrl] = useState('');
  const [gameId, setGameId] = useState(filter.game ?? '');
  const [date, setDate] = useState('');
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null);
  const [chans, setChans] = useState(status.channels.join(', '));
  const [metaSteps, setMetaSteps] = useState<{ name: string; ok: boolean; detail: string }[] | null>(null);
  const checkMeta = async () => {
    setMetaSteps(null);
    const r = await api<{ error?: string; steps?: { name: string; ok: boolean; detail: string }[] }>('/api/content', 'POST', { action: 'meta-ellenorzes' });
    if (!r.ok) { onMsg(r.data?.error ?? 'Nem sikerült.', false); return; }
    setMetaSteps(r.data.steps ?? []);
  };
  const onMsg = (text: string, ok: boolean) => setMsg({ text, ok });
  const add = async () => {
    setBusy(true); setMsg(null);
    const r = await api<{ error?: string; platform?: Platform; externalId?: string | null }>('/api/content', 'POST',
      { action: 'hozzaad', url, gameId: gameId || null, publishedAt: date ? new Date(`${date}T12:00:00`).toISOString() : null, title: title || null });
    setBusy(false);
    if (!r.ok) { onMsg(r.data?.error ?? 'Nem sikerült.', false); return; }
    const p = r.data.platform!;
    onMsg(`Felvéve (${PLATFORM_LABEL[p]}). ${status.configured[p] ? 'A számok automatikusan jönnek (naponta).' : 'A számokat egyelőre kézzel lehet beírni.'}${r.data.externalId ? '' : p === 'facebook' ? ' Ez megosztási link, ezzel a számok nem jönnek automatikusan: a bejegyzés saját linkjét másold be (a bejegyzés dátumára kattintva).' : ' A linkből nem olvasható ki a poszt-azonosító – ellenőrizd, hogy a poszt saját linkje-e; az automatikus számokhoz az kell.'}`, true);
    setUrl(''); setTitle(''); setDate('');
    router.refresh();
  };
  const go = (k: 'game' | 'platform', v: string) => {
    const sp = new URLSearchParams();
    const f = { ...filter, [k]: v || null };
    if (f.game) sp.set('game', f.game);
    if (f.platform) sp.set('platform', f.platform);
    router.push(`/tartalmak${sp.toString() ? `?${sp}` : ''}`);
  };
  const saveChans = async () => {
    const r = await api<{ error?: string; channels?: string[] }>('/api/content', 'POST', { action: 'csatornak', channels: chans.split(/[\s,;]+/).filter(Boolean) });
    onMsg(r.ok ? `Mentve: ${(r.data.channels ?? []).join(', ') || 'nincs csatorna'}.` : r.data?.error ?? 'Nem sikerült.', r.ok);
    if (r.ok) router.refresh();
  };
  return (
    <div className="stack" data-testid="content">
      <div className="row" style={{ gap: 6 }}>
        <span className="chip2 on" data-testid="content-view-list">Lista</span>
        <Link href="/tartalmak/kimutatas" className="chip2" data-testid="content-view-stats">📊 Kimutatás</Link>
        {social !== null && <Link href="/tartalmak/social" className="chip2" data-testid="content-view-social">💬 Social Inbox{social > 0 ? ` (${social})` : ''}</Link>}
      </div>
      <div className="tiny muted">A kiment tartalmak listája. A számok csak a platform hivatalos adatából vagy kézi beírásból jönnek – amit nem tudunk, az „—”, nem nulla. Innen semmi nem kerül ki a platformokra.</div>
      {msg && <div className={`card small ${msg.ok ? '' : 'b-bad'}`} role="status" data-testid="content-msg">{msg.text}</div>}

      {edit && <div className="card stack" style={{ gap: 6 }}>
        <b>Új tartalom</b>
        <input type="url" placeholder="A poszt linkje (YouTube, TikTok, Instagram, Facebook, Reddit, X, Discord…)" value={url} onChange={(e) => setUrl(e.target.value)} data-testid="content-url" />
        <label className="small">Játék <select value={gameId} onChange={(e) => setGameId(e.target.value)} style={{ maxWidth: '100%' }} data-testid="content-add-game">
          <option value="">— később választom —</option>{games.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select></label>
        <label className="small">Megjelenés napja (YouTube-nál nem kell) <input type="date" value={date} onChange={(e) => setDate(e.target.value)} data-testid="content-add-date" /></label>
        <input type="text" placeholder="Cím (nem kötelező)" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={300} />
        <button className="btn" disabled={busy || url.length < 8} onClick={add} data-testid="content-add">Felvétel</button>
      </div>}

      <details className="card small" data-testid="content-auto">
        <summary><b>Automatikus számok platformonként</b> <span className="tiny muted">– mi működik és mi kell hozzá</span></summary>
        <div className="stack" style={{ gap: 4, marginTop: 6 }}>
          {PLATFORMS.filter((p) => p !== 'egyeb').map((p) => {
            const on = status.configured[p];
            return <div key={p} className="tiny" data-testid="content-auto-row"><span className={`badge ${on ? 'b-ok' : 'b-muted'}`}>{PLATFORM_LABEL[p]}: {on ? 'automatikus' : 'kézi'}</span> {on ? 'Naponta egyszer frissül.' : status.auto[p].need}</div>;
          })}
          {admin && <div className="stack" style={{ gap: 4, marginTop: 6 }}>
            <label className="tiny">Saját YouTube-csatornák (az új feltöltések automatikusan bekerülnek; formátum: @nev)
              <input type="text" value={chans} onChange={(e) => setChans(e.target.value)} placeholder="@arctavia" data-testid="content-channels" /></label>
            <button className="btn" onClick={saveChans} data-testid="content-channels-save">Csatornák mentése</button>
            {status.lastDiscover?.at && <div className="tiny muted">Utolsó csatorna-ellenőrzés: {when(status.lastDiscover.at)} ({status.lastDiscover.added ?? 0} új){status.lastDiscover.error ? ` – hiba: ${status.lastDiscover.error}` : ''}</div>}
            <button className="btn" onClick={checkMeta} disabled={!status.configured.facebook} data-testid="content-meta-check">Meta-kapcsolat ellenőrzése (Facebook + Instagram)</button>
            {!status.configured.facebook && <div className="tiny muted">Ehhez előbb a META_ACCESS_TOKEN és a META_PAGE_ID kell a Renderben.</div>}
            {metaSteps && <div className="stack" style={{ gap: 2 }} data-testid="content-meta-steps">{metaSteps.map((s, i) => <div key={i} className={`tiny ${s.ok ? 'b-ok' : 'b-bad'}`} style={{ overflowWrap: 'anywhere' }}>{s.ok ? '✓' : '✗'} {s.name}: {s.detail}</div>)}</div>}
          </div>}
        </div>
      </details>

      <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
        <select value={filter.platform ?? ''} onChange={(e) => go('platform', e.target.value)} aria-label="Platform" data-testid="content-filter-platform">
          <option value="">Minden platform</option>{PLATFORMS.map((p) => <option key={p} value={p}>{PLATFORM_LABEL[p]}</option>)}</select>
        <select value={filter.game ?? ''} onChange={(e) => go('game', e.target.value)} aria-label="Játék szűrő" style={{ maxWidth: '100%' }} data-testid="content-filter-game">
          <option value="">Minden játék</option>{games.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select>
      </div>

      {posts.length === 0 && <div className="card small muted" data-testid="content-empty">Még nincs felvett tartalom{filter.game || filter.platform ? ' ezzel a szűrővel' : ''}.</div>}
      {posts.length >= 300 && <div className="tiny b-warn" data-testid="content-limit">Az utolsó 300 tartalom látszik – szűrj játékra vagy platformra a többihez.</div>}
      {posts.map((p) => <Item key={p.id} p={p} games={games} edit={edit} onMsg={onMsg} />)}
    </div>
  );
}
