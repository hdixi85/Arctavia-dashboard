'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/components/api';
import type { GameListItem } from '@/lib/games';
import { STAGE_LABEL, STAGES, VERDICT_LABEL } from '@/lib/games/util';

type SP = Record<string, string | undefined>;
const PLATFORM = [['', 'Mind'], ['pc', 'PC'], ['vr', 'VR / Quest'], ['mobil', 'Mobil'], ['egyeb', 'Egyéb']] as const;
const ORIGIN: Record<string, string> = { pitch: 'pitch', scout: 'felderítés', kezi: 'kézi', csv: 'CSV', versenytars: 'versenytárs' };
const VCLS: Record<string, string> = { teszteld: 'b-ok', kerj_adatot: 'b-warn', parkold: 'b-muted' };

export function GamesBoard({ sp, games, merges, sources }: { sp: SP; games: GameListItem[]; merges: { id: string; a_id: string; a_name: string; b_id: string; b_name: string; reason: string }[];
  sources: { key: string; label: string; active: boolean; last_run_at: string | null; last_result: string }[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [url, setUrl] = useState('');
  const [name, setName] = useState('');
  const href = (patch: SP) => { const x = { ...sp, ...patch }; const qs = Object.entries(x).filter(([, v]) => v).map(([k, v]) => `${k}=${encodeURIComponent(v!)}`).join('&'); return `/jatekok${qs ? '?' + qs : ''}`; };
  const run = async (fn: () => Promise<{ ok: boolean; data: { error?: string } & Record<string, unknown> }>, ok: (d: Record<string, unknown>) => string) => {
    setBusy(true); setMsg(''); const r = await fn(); setBusy(false); setMsg(r.ok ? ok(r.data) : r.data?.error ?? 'Nem sikerült.'); router.refresh();
  };
  const csv = async (file: File) => run(async () => api('/api/games/csv', 'POST', { text: await file.text() }),
    (d) => `CSV: ${d.created} új, ${d.existing} már megvolt${(d.errors as unknown[]).length ? `, ${(d.errors as unknown[]).length} hibás sor` : ''}.`);
  return (
    <div className="stack" data-testid="games">
      {msg && <div className="card small" role="status" data-testid="games-msg">{msg}</div>}
      <div className="chips2" role="group" aria-label="Platform">
        {PLATFORM.map(([k, l]) => <Link key={k} href={href({ p: k || undefined })} className={`chip2 ${((sp.p ?? '') === k) ? 'on' : ''}`} data-testid={`gp-${k || 'mind'}`}>{l}</Link>)}
      </div>
      <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
        <select aria-label="Állapot" value={sp.s ?? 'aktiv'} onChange={(e) => router.push(href({ s: e.target.value }))} style={{ width: 'auto', minHeight: 36 }} data-testid="g-stage">
          <option value="aktiv">Aktív folyamatok</option><option value="">Minden állapot</option>
          {STAGES.map((s) => <option key={s} value={s}>{STAGE_LABEL[s]}</option>)}
        </select>
        <select aria-label="Verdikt" value={sp.v ?? ''} onChange={(e) => router.push(href({ v: e.target.value || undefined }))} style={{ width: 'auto', minHeight: 36 }}>
          <option value="">Minden verdikt</option>{Object.entries(VERDICT_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
        <select aria-label="Rendezés" value={sp.sort ?? ''} onChange={(e) => router.push(href({ sort: e.target.value || undefined }))} style={{ width: 'auto', minHeight: 36 }}>
          <option value="">Pontszám szerint</option><option value="utolso">Utolsó kapcsolat</option><option value="ertekeles">Steam-értékelések száma</option><option value="uj">Legújabb</option>
        </select>
        <Link className={`chip2 ${sp.demo === '1' ? 'on' : ''}`} href={href({ demo: sp.demo === '1' ? undefined : '1' })}>Van demó</Link>
      </div>
      <form className="row" style={{ gap: 6 }} onSubmit={(e) => { e.preventDefault(); router.push(href({ q: (new FormData(e.currentTarget).get('q') as string) || undefined })); }}>
        <input type="text" name="q" defaultValue={sp.q ?? ''} placeholder="Keresés: játék vagy fejlesztő" aria-label="Keresés" style={{ flex: 1 }} />
        <button className="btn ghost">Keresés</button>
      </form>

      {merges.length > 0 && (
        <section className="stack" style={{ gap: 6 }} data-testid="merge-suggestions">
          <div className="sec">Lehet, hogy ugyanaz a játék – te döntesz ({merges.length})</div>
          {merges.map((m) => (
            <div key={m.id} className="card small stack" style={{ gap: 6 }} data-testid="merge-suggestion">
              <div><Link href={`/jatekok/${m.a_id}`}><b>{m.a_name}</b></Link> ↔ <Link href={`/jatekok/${m.b_id}`}><b>{m.b_name}</b></Link></div>
              <div className="tiny muted">{m.reason}</div>
              <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                <button className="btn small" disabled={busy} onClick={() => confirm(`Összevonod? A(z) „${m.b_name}” adatai átkerülnek ide: „${m.a_name}”.`) && run(() => api('/api/games/merge', 'POST', { action: 'merge', keep: m.a_id, drop: m.b_id }), () => 'Összevonva.')} data-testid="merge-yes">Összevonás</button>
                <button className="btn ghost small" disabled={busy} onClick={() => run(() => api('/api/games/merge', 'POST', { action: 'reject', id: m.id }), () => 'Külön maradnak.')}>Nem ugyanaz</button>
              </div>
            </div>
          ))}
        </section>
      )}

      <div className="sec">Játékok ({games.length}{games.length >= 60 ? '+' : ''})</div>
      {games.length === 0 && <p className="empty">Nincs a szűrésnek megfelelő játék.</p>}
      <ul className="list" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
        {games.map((g) => (
          <li key={g.id}>
            <Link href={`/jatekok/${g.id}`} className="card small dlink gcard" data-testid="game-card">
              <div className="row" style={{ gap: 8 }}>
                <b style={{ flex: 1, overflowWrap: 'anywhere' }}>{g.name}</b>
                {g.score !== null ? <span className="badge" title={`Lefedettség ${g.coverage}%`}>{g.score}/100</span> : <span className="badge b-muted">nincs pont</span>}
              </div>
              <div className="tiny muted">{[g.platforms.join(', ') || g.platform_group, g.genre, g.developer].filter(Boolean).join(' · ')}</div>
              <div className="row tiny" style={{ gap: 6, flexWrap: 'wrap', marginTop: 4 }}>
                <span className="badge b-info">{STAGE_LABEL[g.stage]}</span>
                {g.verdict && <span className={`badge ${VCLS[g.verdict]}`}>{VERDICT_LABEL[g.verdict as keyof typeof VERDICT_LABEL]}</span>}
                {g.has_demo && <span className="badge">demó</span>}
                {g.steam_reviews !== null && <span className="badge b-muted" title="Az értékelés nem eladás">Steam: {g.steam_reviews} értékelés{g.steam_pct ? `, ${Number(g.steam_pct)}%` : ''}</span>}
                <span className="tiny muted">{ORIGIN[g.origin]}{g.threads ? ` · ${g.threads} levélszál` : ''}</span>
              </div>
            </Link>
          </li>
        ))}
      </ul>

      <div className="sec">Játék felvétele</div>
      <form className="card stack" style={{ gap: 6 }} onSubmit={(e) => { e.preventDefault(); run(() => api('/api/games', 'POST', { url, name }), (d) => (d.existed ? 'Ez a játék már megvan – megnyitottam.' : 'Felvéve.') + (d.note ? ` ${d.note}` : '')).then(() => { setUrl(''); setName(''); }); }}>
        <input type="text" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="Store-link (Steam, Meta Quest, itch.io…)" aria-label="Store-link" required data-testid="add-url" />
        <input type="text" value={name} onChange={(e) => setName(e.target.value)} placeholder="Játék neve (Steam-linknél nem kell)" aria-label="Játék neve" />
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <button className="btn" disabled={busy} data-testid="add-game">Felvétel</button>
          <label className="btn ghost" style={{ cursor: 'pointer' }}>CSV-import<input type="file" accept=".csv,text/csv" hidden onChange={(e) => e.target.files?.[0] && csv(e.target.files[0])} data-testid="csv-file" /></label>
        </div>
        <div className="tiny muted">CSV-oszlopok: name, store_url, developer, platform, genre. Ami már megvan (store-azonosító vagy link alapján), nem duplikálódik.</div>
      </form>

      <details className="card small"><summary>Források ({sources.filter((s) => s.active).length} aktív)</summary>
        <div className="stack" style={{ gap: 4, marginTop: 6 }}>
          {sources.map((s) => <div key={s.key} className="tiny"><b className={s.active ? '' : 'muted'}>{s.active ? '●' : '○'} {s.label}</b>{s.last_run_at ? ` – ${new Date(s.last_run_at).toLocaleString('hu-HU')}: ${s.last_result}` : ''}</div>)}
          <button className="btn ghost small" disabled={busy} onClick={() => run(() => api('/api/games/scout', 'POST', {}), (d) => `Steam: ${d.seen} játék a listákon, ${d.added} új adatlap.`)} data-testid="scout-now">Steam-listák átnézése most</button>
        </div>
      </details>
    </div>
  );
}
