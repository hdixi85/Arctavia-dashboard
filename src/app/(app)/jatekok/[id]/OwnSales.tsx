'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/components/api';
import type { MonthRow } from '@/lib/own-data';
import { type Field, FIELD_LABEL } from '@/lib/own-data/parse';

/** Saját havi eladási adatok a játék adatlapján (leírás 15.) – BIZALMAS, csak admin látja. Deviza nincs összevonva, nincs átváltás. */
const nf = new Intl.NumberFormat('hu-HU', { maximumFractionDigits: 2 });
const n = (x: number | string | null) => (x === null || x === undefined ? '–' : nf.format(Number(x)));
const EDIT: Field[] = ['units', 'gross', 'net', 'refund_units', 'wishlist_adds', 'wishlist_purchases', 'wishlist_balance', 'currency'];

export function OwnSales({ rows }: { rows: MonthRow[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [edit, setEdit] = useState<{ id: string; field: Field; value: string; reason: string } | null>(null);
  const save = async () => {
    if (!edit) return;
    setBusy(true);
    const r = await api<{ error?: string }>('/api/own-data', 'POST', { action: 'javitas', rowId: edit.id, field: edit.field, value: edit.value, reason: edit.reason });
    setBusy(false);
    setMsg(r.ok ? 'Javítva – a régi érték verzióként megmaradt.' : r.data?.error ?? 'Nem sikerült.');
    if (r.ok) { setEdit(null); router.refresh(); }
  };
  // összesítés platformonként és devizánként (különböző devizát nem adunk össze)
  const sums = new Map<string, { units: number; net: number; months: number; hasNet: boolean }>();
  for (const r of rows) {
    const k = `${r.platform === 'meta' ? 'Meta Quest' : 'Steam'}${r.currency ? ` · ${r.currency}` : ''}`;
    const s = sums.get(k) ?? { units: 0, net: 0, months: 0, hasNet: false };
    s.units += r.units ?? 0; if (r.net !== null) { s.net += Number(r.net); s.hasNet = true; } s.months++;
    sums.set(k, s);
  }
  return (
    <>
      <div className="sec">Saját eladási adatok (bizalmas)</div>
      <div className="card stack small" style={{ gap: 6, minWidth: 0 }} data-testid="own-sales">
        <div className="tiny muted">Csak admin látja. Havi adat az importból; napi bontás nincs (nem találjuk ki). <Link className="lnk" href="/beallitasok/sajat-adatok">Import</Link></div>
        {msg && <div className="tiny" role="status">{msg}</div>}
        {rows.length === 0 && <div className="tiny muted">Még nincs feltöltött havi adat ehhez a játékhoz.</div>}
        {[...sums].map(([k, s]) => <div key={k} data-testid="own-sales-sum"><b>{k}:</b> {n(s.units)} db{s.hasNet ? ` · nettó ${n(s.net)}` : ''} <span className="tiny muted">({s.months} hónap)</span></div>)}
        {rows.map((r) => (
          <div key={r.id} className="stack" style={{ gap: 2, borderTop: '1px solid var(--line)', paddingTop: 4, minWidth: 0 }} data-testid="own-sales-row">
            <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
              <b>{r.month.slice(0, 7)}</b><span className="tiny muted">{r.platform === 'meta' ? 'Meta Quest' : 'Steam'}{r.currency ? ` · ${r.currency}` : ''} · {r.version}. verzió</span>
              <button className="btn ghost small" style={{ marginLeft: 'auto' }} onClick={() => setEdit({ id: r.id, field: 'units', value: '', reason: '' })} data-testid="own-sales-edit">Javítás</button>
            </div>
            <div className="tiny" style={{ overflowWrap: 'anywhere' }}>{[`${n(r.units)} db`, r.gross !== null && `bruttó ${n(r.gross)}`, r.net !== null && `nettó ${n(r.net)}`, r.refund_units !== null && `visszatérítés ${n(r.refund_units)} db`,
              r.wishlist_adds !== null && `kívánságlista +${n(r.wishlist_adds)}`, r.wishlist_purchases !== null && `ebből vásárlás ${n(r.wishlist_purchases)}`, r.wishlist_balance !== null && `állomány ${n(r.wishlist_balance)}`].filter(Boolean).join(' · ')}</div>
            <div className="tiny muted" style={{ overflowWrap: 'anywhere' }}>Forrás: {r.file_name ?? '—'}{r.correction_reason ? ` · kézi javítás: ${r.correction_reason}` : ''}</div>
            {edit?.id === r.id && <div className="stack" style={{ gap: 4 }}>
              <select value={edit.field} onChange={(e) => setEdit({ ...edit, field: e.target.value as Field })} aria-label="Mező">{EDIT.map((f) => <option key={f} value={f}>{FIELD_LABEL[f]}</option>)}</select>
              <input type="text" value={edit.value} onChange={(e) => setEdit({ ...edit, value: e.target.value })} placeholder="Új érték (üres = nincs adat)" aria-label="Új érték" />
              <input type="text" value={edit.reason} onChange={(e) => setEdit({ ...edit, reason: e.target.value })} placeholder="Miért javítod? (kötelező)" aria-label="Indoklás" data-testid="own-sales-reason" />
              <div className="row" style={{ gap: 6 }}><button className="btn small" disabled={busy} onClick={save} data-testid="own-sales-save">Mentés</button><button className="btn ghost small" onClick={() => setEdit(null)}>Mégse</button></div>
            </div>}
          </div>
        ))}
      </div>
    </>
  );
}
