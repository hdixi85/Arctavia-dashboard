'use client';
import { useState } from 'react';
import { api } from '@/components/api';

type Entry = { on: boolean; by: string | null; byName?: string | null; at: string | null; reason: string | null };
type View = { email: Entry; spend: Entry; workers: Entry; slack: { on: boolean } };
type Key = 'email' | 'spend' | 'workers' | 'slack';

const ROWS: { key: Key; label: string; explain: string }[] = [
  { key: 'email', label: 'Levélküldés', explain: 'Semmilyen levél nem megy ki: válasz, creator-megkeresés, csapat-összefoglaló, továbbítás, meghívó. A tervezetek megmaradnak.' },
  { key: 'spend', label: 'Költés', explain: 'Nincs fizetős hívás: az Anthropic API (API módban) és az X posztszám-lekérés szünetel. Az ingyenes adatgyűjtés fut.' },
  { key: 'workers', label: 'Háttérfolyamatok', explain: 'A háttérfeladatok szünetelnek (feldolgozás, emlékeztető, megkeresés-sor, adatletöltés, Slack-sor). A Gmail-levelek beolvasása tovább fut.' },
  { key: 'slack', label: 'Slack-üzenetek', explain: 'Semmilyen Slack-üzenet nem megy ki; a sor megmarad.' },
];

const when = (s: string | null) => (s ? new Date(s).toLocaleString('hu-HU', { timeZone: 'Europe/Budapest', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : '');

/** 20. Vészleállítás: bekapcsolni Admin és Csapattag tudja, feloldani csak admin. */
export function StopsPanel({ initial, isAdmin }: { initial: View; isAdmin: boolean }) {
  const [v, setV] = useState<View>(initial);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const flip = async (key: Key, on: boolean) => {
    if (on && !confirm(`Biztosan leállítod: ${ROWS.find((r) => r.key === key)!.label}? Feloldani csak admin tudja.`)) return;
    setBusy(true); setMsg('');
    const r = await api<View & { error?: string }>('/api/stops', 'POST', { key, on });
    setBusy(false);
    if (!r.ok) { setMsg(r.data?.error ?? 'Nem sikerült.'); return; }
    setV(r.data); setMsg(on ? 'Leállítva.' : 'Feloldva.');
  };
  return (
    <div className="stack" style={{ gap: 8 }} data-testid="stops">
      {ROWS.map((r) => {
        const e = v[r.key] as Entry | { on: boolean };
        const full = 'by' in e ? e : null;
        return (
          <div key={r.key} className="row" style={{ gap: 8, alignItems: 'flex-start', flexWrap: 'wrap' }} data-testid={`stop-${r.key}`} data-on={e.on ? '1' : '0'}>
            <div style={{ flex: 1, minWidth: 200 }}>
              <div><span className={`badge ${e.on ? 'b-bad' : 'b-ok'}`}>{e.on ? '⛔ LEÁLLÍTVA' : 'Fut'}</span> <b>{r.label}</b></div>
              <div className="tiny muted">{r.explain}</div>
              {e.on && full?.at && <div className="tiny muted">Leállította: {full.byName ?? '—'}, {when(full.at)}</div>}
            </div>
            {e.on
              ? <button className="btn small" disabled={busy || !isAdmin} title={isAdmin ? '' : 'Feloldani csak admin tudja'} data-testid={`stop-${r.key}-off`} onClick={() => flip(r.key, false)}>Feloldás</button>
              : <button className="btn danger small" disabled={busy} data-testid={`stop-${r.key}-on`} onClick={() => flip(r.key, true)}>STOP</button>}
          </div>
        );
      })}
      <div className="tiny muted" data-testid="stop-publish"><b>Publikálás:</b> az app nem publikál automatikusan sehová – nincs mit leállítani.</div>
      {!isAdmin && <div className="tiny muted">A leállítást te is bekapcsolhatod; feloldani csak admin tudja.</div>}
      {msg && <div className="tiny muted" role="status">{msg}</div>}
    </div>
  );
}
