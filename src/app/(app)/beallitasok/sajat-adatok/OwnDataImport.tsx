'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/components/api';
import type { Analysis, RowResult, RowStatus } from '@/lib/own-data';
import { type Field, FIELD_LABEL, FIELDS } from '@/lib/own-data/parse';

type Imp = { id: string; file_name: string; platform: string; status: string; rows_total: number; rows_loaded: number; rows_error: number; rows_skipped: number; uploaded_at: string; loaded_at: string | null };
const ST: Record<RowStatus, [string, string]> = {
  uj: ['új', 'b-ok'], kiegeszit: ['kiegészít', 'b-ok'], felulir: ['felülírná', 'b-warn'], azonos: ['már megvan', 'b-muted'], hiba: ['hibás', 'b-bad'], osszesito: ['összesítő sor', 'b-info'],
};
const day = (s: string | null) => (s ? new Intl.DateTimeFormat('hu-HU', { timeZone: 'Europe/Budapest', year: 'numeric', month: 'short', day: 'numeric' }).format(new Date(s)) : '—');
const nf = new Intl.NumberFormat('hu-HU', { maximumFractionDigits: 2 });
const SHOW: Field[] = ['units', 'gross', 'net', 'refund_units', 'wishlist_adds', 'wishlist_purchases', 'wishlist_balance', 'ad_spend'];

function Row({ r }: { r: RowResult }) {
  const vals = SHOW.filter((f) => typeof r.values[f] === 'number').map((f) => `${FIELD_LABEL[f]}: ${nf.format(r.values[f] as number)}`);
  return (
    <div className="card small stack" style={{ gap: 2, minWidth: 0 }} data-testid="od-row" data-status={r.status}>
      <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
        <span className="tiny muted">{r.line}. sor</span><span className={`badge ${ST[r.status][1]}`}>{ST[r.status][0]}</span>
        {r.gameName && <b>{r.gameName}</b>}{r.month && <span>{r.month.slice(0, 7)}</span>}{r.values.currency && <span className="tiny muted">{String(r.values.currency)}</span>}
      </div>
      {vals.length > 0 && <div className="tiny" style={{ overflowWrap: 'anywhere' }}>{vals.join(' · ')}</div>}
      {r.changes.map((c) => <div key={c} className="tiny b-warn">{c}</div>)}
      {r.errors.map((e) => <div key={e} className="tiny b-bad">{e}</div>)}
      {r.warnings.map((w) => <div key={w} className="tiny muted">{w}</div>)}
    </div>
  );
}

export function OwnDataImport({ imports, games }: { imports: Imp[]; games: { id: string; name: string }[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [platform, setPlatform] = useState<'steam' | 'meta'>('steam');
  const [gameId, setGameId] = useState('');
  const [currency, setCurrency] = useState('');
  const [a, setA] = useState<Analysis | null>(null);
  const [approve, setApprove] = useState(false);
  const [onlyProblems, setOnlyProblems] = useState(false);

  const post = async (b: object) => {
    setBusy(true);
    const r = await api<{ error?: string; analysis?: Analysis; loaded?: number; skipped?: number; errors?: number }>('/api/own-data', 'POST', b);
    setBusy(false);
    if (!r.ok) setMsg(r.data?.error ?? 'Nem sikerült.');
    return r;
  };
  const upload = async (f: File | undefined) => {
    if (!f) return;
    if (f.size > 2_000_000) { setMsg('A fájl túl nagy (legfeljebb 2 MB).'); return; }
    if (!/\.(csv|tsv|txt)$/i.test(f.name)) { setMsg('CSV fájlt tölts fel (Excelből: Mentés másként → CSV).'); return; }
    setMsg('');
    const r = await post({ action: 'feltoltes', fileName: f.name, text: await f.text(), platform, gameId: gameId || null, currency: currency || null });
    if (r.ok && r.data.analysis) { setA(r.data.analysis); setApprove(false); }
  };
  const set = async (b: object) => { if (!a) return; const r = await post({ action: 'beallitas', importId: a.importId, ...b }); if (r.ok && r.data.analysis) setA(r.data.analysis); };
  const setMap = (f: Field, h: string) => { if (!a) return; const m = { ...a.mapping } as Record<string, string>; if (h) m[f] = h; else delete m[f]; set({ mapping: m }); };
  const commit = async () => {
    if (!a) return;
    const r = await post({ action: 'betoltes', importId: a.importId, approveOverwrite: approve });
    if (r.ok) { setMsg(`Betöltve: ${r.data.loaded} sor${r.data.skipped ? `, kihagyva ${r.data.skipped}` : ''}${r.data.errors ? `, hibás ${r.data.errors} (nem került be)` : ''}.`); setA(null); router.refresh(); }
  };
  const discard = async () => { if (!a) return; const r = await post({ action: 'elvetes', importId: a.importId }); if (r.ok) { setA(null); setMsg('Elvetve – semmi nem került be.'); router.refresh(); } };

  const loadable = a ? a.counts.uj + a.counts.kiegeszit + (approve ? a.counts.felulir : 0) : 0;
  const rows = a ? a.rows.filter((r) => !onlyProblems || r.status === 'hiba' || r.status === 'felulir' || r.status === 'osszesito').slice(0, 150) : [];
  return (
    <div className="stack" data-testid="own-data">
      <div className="alert small">Bizalmas: csak admin látja. Külső partnernek és más játék nyilvános összevetéséhez engedély nélkül nem használható. A nyers fájl változatlanul megmarad; meglévő adatot csak jóváhagyással írok felül, a régi érték akkor is megmarad.</div>
      {msg && <div className="card small" role="status" data-testid="od-msg">{msg}</div>}

      {!a && <div className="card stack" style={{ gap: 8 }}>
        <b>Új fájl (havi adat, CSV)</b>
        <label className="small">Platform <select value={platform} onChange={(e) => setPlatform(e.target.value as 'steam' | 'meta')} data-testid="od-platform"><option value="steam">Steam</option><option value="meta">Meta Quest</option></select></label>
        <label className="small">Játék (ha a fájlban nincs játék-oszlop) <select value={gameId} onChange={(e) => setGameId(e.target.value)} data-testid="od-game" style={{ maxWidth: '100%' }}>
          <option value="">— a fájl játék-oszlopa szerint —</option>{games.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select></label>
        <label className="small">Deviza (ha a fájlban nincs deviza-oszlop) <input type="text" value={currency} onChange={(e) => setCurrency(e.target.value.toUpperCase().slice(0, 3))} placeholder="pl. USD" style={{ width: 90 }} data-testid="od-currency" /></label>
        <input type="file" accept=".csv,.tsv,.txt,text/csv" disabled={busy} onChange={(e) => upload(e.target.files?.[0])} data-testid="od-file" />
        <div className="tiny muted">Oszlopok például: hónap, játék (név vagy Steam-azonosító), deviza, eladott darab, bruttó / nettó bevétel, visszatérítés, kívánságlista (új / törölt / vásárlás / állomány), hirdetési és influencer-költség. A fejlécet felismerem, de átállíthatod. Hiányzó mező üres marad, nem nulla. Excel-fájlt CSV-be mentve tölts fel.</div>
      </div>}

      {a && <>
        <div className="card stack" style={{ gap: 6 }} data-testid="od-preview">
          <b style={{ overflowWrap: 'anywhere' }}>Előnézet: {a.fileName}</b>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }} data-testid="od-counts">
            {(Object.keys(ST) as RowStatus[]).filter((k) => a.counts[k]).map((k) => <span key={k} className={`badge ${ST[k][1]}`}>{ST[k][0]}: {a.counts[k]}</span>)}
          </div>
          {a.fileWarnings.map((w) => <div key={w} className="tiny b-warn">{w}</div>)}
          <details className="small" data-testid="od-mapping"><summary>Oszlopok, tizedesjel, deviza, játék</summary>
            <div className="stack" style={{ gap: 4, marginTop: 6 }}>
              <label className="tiny">Tizedesjel <select value={a.decimal} onChange={(e) => set({ decimal: e.target.value })} data-testid="od-decimal"><option value=".">pont (1234.56)</option><option value=",">vessző (1234,56)</option></select></label>
              <label className="tiny">Platform <select value={a.platform} onChange={(e) => set({ platform: e.target.value })}><option value="steam">Steam</option><option value="meta">Meta Quest</option></select></label>
              <label className="tiny">Játék (ha nincs oszlop) <select value={a.gameId ?? ''} onChange={(e) => set({ gameId: e.target.value || null })} style={{ maxWidth: '100%' }}>
                <option value="">—</option>{games.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select></label>
              <label className="tiny">Deviza (ha nincs oszlop) <input type="text" defaultValue={a.currency ?? ''} onBlur={(e) => set({ currency: e.target.value || null })} style={{ width: 90 }} /></label>
              {FIELDS.map((f) => <label key={f} className="tiny row" style={{ gap: 6 }}><span style={{ flex: 1, minWidth: 0 }}>{FIELD_LABEL[f]}</span>
                <select value={a.mapping[f] ?? ''} onChange={(e) => setMap(f, e.target.value)} style={{ maxWidth: '55%' }} data-testid={`od-map-${f}`}>
                  <option value="">—</option>{a.headers.map((h) => <option key={h} value={h}>{h}</option>)}</select></label>)}
            </div>
          </details>
          {a.counts.felulir > 0 && <label className="small row" style={{ gap: 6 }}><input type="checkbox" checked={approve} onChange={(e) => setApprove(e.target.checked)} data-testid="od-approve" />
            Jóváhagyom {a.counts.felulir} meglévő hónap felülírását (a régi érték verzióként megmarad)</label>}
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            <button className="btn" disabled={busy || loadable === 0} onClick={commit} data-testid="od-commit">Betöltés ({loadable} sor)</button>
            <button className="btn ghost" disabled={busy} onClick={discard} data-testid="od-discard">Elvetés</button>
          </div>
          <div className="tiny muted">A hibás sorok nem kerülnek be; az okuk lent látszik. Az összesítő sort nem töltöm be, csak egyeztetek vele.</div>
        </div>
        <label className="small row" style={{ gap: 6 }}><input type="checkbox" checked={onlyProblems} onChange={(e) => setOnlyProblems(e.target.checked)} /> Csak a hibás / felülíró / összesítő sorok</label>
        {rows.map((r) => <Row key={r.line} r={r} />)}
        {a.rows.length > 150 && <div className="tiny muted">Az első 150 sor látszik; a betöltés mindet feldolgozza.</div>}
      </>}

      <div className="sec">Korábbi importok</div>
      <div className="card stack" style={{ gap: 4 }} data-testid="od-imports">
        {imports.length === 0 && <div className="tiny muted">Még nincs import.</div>}
        {imports.map((i) => <div key={i.id} className="small" style={{ overflowWrap: 'anywhere' }}><b>{i.file_name}</b> <span className="tiny muted">{i.platform === 'meta' ? 'Meta Quest' : 'Steam'} · {i.status === 'betoltve'
          ? `betöltve ${day(i.loaded_at)}: ${i.rows_loaded} sor${i.rows_skipped ? `, kihagyva ${i.rows_skipped}` : ''}${i.rows_error ? `, hibás ${i.rows_error}` : ''}` : `előnézet (${day(i.uploaded_at)})`}</span></div>)}
      </div>
    </div>
  );
}
