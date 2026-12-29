'use client';
import { useState } from 'react';
import { api } from '@/components/api';
import { Toggle } from '@/components/Toggle';

type Entry = { on: boolean; by: string | null; byName?: string | null; at: string | null; reason: string | null };
type View = { email: Entry; spend: Entry; workers: Entry; publish: Entry; slack: { on: boolean } };
type Key = 'email' | 'spend' | 'workers' | 'publish' | 'slack';

const ROWS: { key: Key; label: string; explain: string }[] = [
  { key: 'email', label: 'Levélküldés', explain: 'Semmilyen levél nem megy ki: válasz, creator-megkeresés, csapat-összefoglaló, továbbítás, meghívó. A tervezetek megmaradnak.' },
  { key: 'spend', label: 'Költés', explain: 'Nincs fizetős hívás: az Anthropic API (API módban) és az X posztszám-lekérés szünetel. Az ingyenes adatgyűjtés fut.' },
  { key: 'workers', label: 'Háttérfolyamatok', explain: 'A háttérfeladatok szünetelnek (feldolgozás, emlékeztető, megkeresés-sor, adatletöltés, Slack-sor). A Gmail-levelek beolvasása tovább fut.' },
  { key: 'publish', label: 'Videók kitétele', explain: 'Egyetlen videó sem megy ki a YouTube-ra; a félbehagyott feltöltés feloldás után folytatódik. A már kint lévő videókat nem veszi le.' },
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
          <div key={r.key} data-testid={`stop-${r.key}`} data-on={e.on ? '1' : '0'}>
            {/* Dani 2026-12-21: egységes kapcsoló – zöld FUT, piros LEÁLLÍTVA; leállítani bárki tud, feloldani csak admin */}
            <Toggle on={!e.on} onChange={(run) => flip(r.key, !run)} label={r.label} testid={`stop-${r.key}-switch`} busy={busy}
              disabled={e.on && !isAdmin} onText="FUT" offText="LEÁLLÍTVA"
              note={<>{r.explain}{e.on && full?.at ? <><br />Leállította: {full.byName ?? '—'}, {when(full.at)}{!isAdmin ? ' · feloldani csak admin tudja' : ''}</> : null}</>} />
          </div>
        );
      })}
      {!isAdmin && <div className="tiny muted">A leállítást te is bekapcsolhatod; feloldani csak admin tudja.</div>}
      {msg && <div className="tiny muted" role="status">{msg}</div>}
    </div>
  );
}
