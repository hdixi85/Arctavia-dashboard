'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api } from '@/components/api';
import type { DbRow } from '@/lib/influencers/database';
import { CHANNEL_LABEL, CHANNELS, HARDWARE_LABEL, type Channel, type Hardware } from '@/lib/influencers/util';
import { Row } from '../[id]/ResultsView';

const HW_SHORT: Record<string, string> = { vr: 'VR', psvr: 'PS VR2', pc: 'PC' };
type SP = { ch?: string; hw?: string; sort?: string; q?: string };

export function DatabaseView({ d, sp, keys }: { d: { rows: DbRow[]; counts: { channel: Channel; n: number }[]; refresh: { pending: number; last: string | null } | null }; sp: SP; keys: { youtube: boolean; twitch: boolean } }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const pending = d.refresh?.pending ?? 0;
  useEffect(() => { if (!pending) return; const t = setInterval(() => router.refresh(), 8000); return () => clearInterval(t); }, [pending, router]);
  const href = (p: SP) => { const x = { ...sp, ...p }; const qs = Object.entries(x).filter(([, v]) => v).map(([k, v]) => `${k}=${encodeURIComponent(v!)}`).join('&'); return `/kreatorok/kereses/adatbazis${qs ? '?' + qs : ''}`; };
  const qs = Object.entries(sp).filter(([, v]) => v).map(([k, v]) => `${k}=${encodeURIComponent(v!)}`).join('&');
  const total = d.counts.reduce((a, c) => a + c.n, 0);
  const add = async (ids: string[]) => {
    setBusy(true); let ok = 0, fail = 0;
    for (const id of ids) { const r = await api<{ error?: string }>(`/api/influencers/results/${id}/add`, 'POST', {}); if (r.ok) ok++; else fail++; }
    setBusy(false); setMsg(`${ok} felvéve a Creator-listába${fail ? `, ${fail} nem sikerült (pl. nincs profil-link)` : ''}.`); router.refresh();
  };
  const notAdded = d.rows.filter((r) => !r.creator_id && r.url);
  return (
    <div className="stack" data-testid="inf-db">
      <div className="card small">
        <b>{total} profil</b> · minden keresésből és betöltésből, csatornánként egyszer
        <div className="tiny muted">Frissítés ingyen: YouTube{keys.youtube ? ' (API ✓)' : ' (kulcs még nincs)'}, Twitch{keys.twitch ? ' (API ✓)' : ' (kulcs még nincs)'}, sajtó / podcast: hírfolyam. TikTok / Instagram / X: nincs ingyenes adatforrás – ezek a chatben gyűjtve, betöltéssel frissülnek.
          {d.refresh?.last ? ` Utolsó frissítés: ${new Date(d.refresh.last).toLocaleString('hu-HU', { dateStyle: 'short', timeStyle: 'short' })}.` : ''}</div>
        <div className="row" style={{ gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
          <button className="btn small" disabled={busy || pending > 0} data-testid="db-refresh" onClick={async () => { setBusy(true); const r = await api<{ queued?: number; error?: string }>('/api/influencers/db/refresh', 'POST', {}); setBusy(false); setMsg(r.ok ? `${r.data.queued} profil frissítése elindult (háttérben, adagokban).` : r.data?.error ?? 'Nem sikerült.'); router.refresh(); }}>
            {pending ? `Frissítés folyamatban… (${pending} hátra)` : 'Frissítés (ingyenes)'}</button>
          <a className="btn ghost small" href={`/api/influencers/db/export${qs ? '?' + qs : ''}`} download data-testid="db-export">Letöltés (CSV / Excel)</a>
          {notAdded.length > 0 && <button className="btn ghost small" disabled={busy} data-testid="db-add-all" onClick={() => confirm(`${notAdded.length} profil felvétele a Creator-listába?`) && add(notAdded.map((r) => r.id))}>Mind a Creator-listába ({notAdded.length})</button>}
        </div>
        {msg && <div className="tiny" role="status" data-testid="db-msg">{msg}</div>}
      </div>
      <nav className="chips2" aria-label="Piac">
        <Link href={href({ hw: undefined })} className={`chip2 ${!sp.hw ? 'on' : ''}`}>Minden piac</Link>
        {(Object.keys(HARDWARE_LABEL) as Hardware[]).map((h) => <Link key={h} href={href({ hw: h })} className={`chip2 ${sp.hw === h ? 'on' : ''}`} data-testid={`db-hw-${h}`}>{HARDWARE_LABEL[h]}</Link>)}
      </nav>
      <nav className="chips2" aria-label="Csatorna">
        <Link href={href({ ch: undefined })} className={`chip2 ${!sp.ch ? 'on' : ''}`}>Mind ({total})</Link>
        {CHANNELS.filter((c) => d.counts.some((x) => x.channel === c)).map((c) => <Link key={c} href={href({ ch: c })} className={`chip2 ${sp.ch === c ? 'on' : ''}`} data-testid={`db-ch-${c}`}>{CHANNEL_LABEL[c]} ({d.counts.find((x) => x.channel === c)?.n ?? 0})</Link>)}
      </nav>
      <form className="row" style={{ gap: 6, flexWrap: 'wrap' }} onSubmit={(e) => { e.preventDefault(); router.push(href({ q: (new FormData(e.currentTarget).get('q') as string) || undefined })); }}>
        <input type="search" name="q" defaultValue={sp.q ?? ''} placeholder="Név vagy téma (pl. Hard Bullet, podcast)" aria-label="Keresés" style={{ flex: 1, minWidth: 140 }} />
        <select aria-label="Rendezés" value={sp.sort ?? ''} onChange={(e) => router.push(href({ sort: e.target.value || undefined }))} style={{ width: 'auto' }}>
          <option value="">Fontossági sorrend</option><option value="kovetok">Követők</option><option value="nezettseg">Átlagos nézettség</option><option value="valtozas">Követő-növekedés</option></select>
      </form>
      {d.rows.length === 0 && <p className="empty">Nincs találat. Indíts keresést, vagy tölts be egy listát.</p>}
      {d.rows.map((r, i) => (
        <Row key={r.id} r={r} rank={i + 1} extra={
          <div className="row tiny" style={{ gap: 6, flexWrap: 'wrap' }}>
            {(r.hardware ?? []).map((h) => <span key={h} className="badge">{HW_SHORT[h] ?? h}</span>)}
            {r.tags.includes('loves') && <span className="badge b-warn">lövöldözős / akció</span>}
            {r.prev_followers !== null && r.followers !== null && <span className={r.followers >= r.prev_followers ? 'b-ok' : 'b-bad'}>{r.followers >= r.prev_followers ? '+' : ''}{(r.followers - r.prev_followers).toLocaleString('hu-HU')} követő a legutóbbi frissítés óta</span>}
            {r.refreshed_at && <span className="muted">frissítve {new Date(r.refreshed_at).toLocaleDateString('hu-HU')}: {r.refresh_note}</span>}
            <span className="spacer" />
            {r.creator_id ? <Link className="lnk" href={`/kreatorok/${r.creator_id}`}>✓ a Creator-listában</Link>
              : r.url ? <button className="btn ghost small" disabled={busy} onClick={() => add([r.id])} data-testid="db-add">Felvétel a Creator-listába</button> : null}
          </div>} />
      ))}
    </div>
  );
}
