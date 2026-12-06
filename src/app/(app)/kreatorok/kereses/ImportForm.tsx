'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/components/api';
import { CHANNEL_LABEL, CHANNELS, HARDWARE_LABEL, type Channel, type Hardware } from '@/lib/influencers/util';

/** Admin: forrással ellenőrzött lista (JSON, a chatben gyűjtve) betöltése az adatbázisba. */
export function ImportForm() {
  const router = useRouter();
  const [hw, setHw] = useState<Hardware>('vr');
  const [ch, setCh] = useState<Channel>('tiktok');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <details className="card small" data-testid="inf-import"><summary>Lista betöltése (JSON, admin)</summary>
      <div className="stack" style={{ gap: 6, marginTop: 6 }}>
        <div className="grid2">
          <select value={hw} onChange={(e) => setHw(e.target.value as Hardware)} aria-label="Piac">{(Object.keys(HARDWARE_LABEL) as Hardware[]).map((h) => <option key={h} value={h}>{HARDWARE_LABEL[h]}</option>)}</select>
          <select value={ch} onChange={(e) => setCh(e.target.value as Channel)} aria-label="Csatorna" data-testid="imp-ch">{CHANNELS.map((c) => <option key={c} value={c}>{CHANNEL_LABEL[c]}</option>)}</select>
        </div>
        <label className="btn ghost" style={{ cursor: 'pointer', textAlign: 'center' }}>{busy ? 'Betöltés…' : 'JSON-fájl kiválasztása'}
          <input type="file" accept=".json,application/json" hidden data-testid="imp-file" onChange={async (e) => {
            const f = e.target.files?.[0]; if (!f) return;
            let data: unknown; try { data = JSON.parse(await f.text()); } catch { setMsg('A fájl nem érvényes JSON.'); return; }
            const isBundle = !!(data as { csomag?: unknown }).csomag;
            setBusy(true); const r = await api<{ rows?: number; skipped?: number; error?: string }>('/api/influencers/import', 'POST', isBundle ? data : { hardware: hw, channel: ch, label: f.name.replace(/\.json$/i, ''), data }); setBusy(false);
            setMsg(r.ok ? `Betöltve: ${r.data.rows} profil${r.data.skipped ? `, ${r.data.skipped} kimaradt (nem volt forrása)` : ''}.` : r.data?.error ?? 'Nem sikerült.'); router.refresh(); e.target.value = '';
          }} /></label>
        {msg && <div className="tiny" role="status" data-testid="imp-msg">{msg}</div>}
        <div className="tiny muted">Csomagfájl (több csatorna egyben) esetén a piac és a csatorna a fájlból jön. Csak forrással igazolt sor kerül be. Akit már ismer az adatbázis, az „már ismert” jelölést kap, és a legfrissebb adata látszik.</div>
      </div>
    </details>
  );
}
