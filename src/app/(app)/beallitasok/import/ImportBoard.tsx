'use client';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api } from '@/components/api';
import type { ImportStats } from '@/lib/history-import';

const fmt = (s: string | null) => (s ? new Intl.DateTimeFormat('hu-HU', { timeZone: 'Europe/Budapest', dateStyle: 'medium', timeStyle: 'short' }).format(new Date(s)) : '—');
const STATUS = { fut: 'Fut a háttérben', kesz: 'Kész', szunetel: 'Szünetel' } as const;

export function ImportBoard({ s }: { s: ImportStats }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  // futás közben 15 mp-enként frissül
  useEffect(() => { if (s.state?.status !== 'fut') return; const t = setInterval(() => router.refresh(), 15_000); return () => clearInterval(t); }, [s.state?.status, router]);
  const act = async (action: string, ok: string) => {
    setBusy(true); setMsg('');
    const r = await api<{ error?: string; retried?: number; sync?: { newMessages: number } }>('/api/import', 'POST', { action });
    setBusy(false);
    setMsg(!r.ok ? r.data?.error ?? 'Nem sikerült.' : action === 'retry' ? `${r.data.retried ?? 0} elem újra sorban.` : action === 'sync' ? `Szinkron kész – ${r.data.sync?.newMessages ?? 0} új levél.` : ok);
    router.refresh();
  };
  const n = (v: number) => v.toLocaleString('hu-HU');
  const row = (label: string, value: React.ReactNode, testid?: string) => <div className="irow" data-testid={testid}><span>{label}</span><b>{value}</b></div>;
  const st = s.state;
  return (
    <div className="stack" data-testid="import">
      {msg && <div className="card small" role="status">{msg}</div>}
      <div className="card stack">
        <div className="row"><b>{st ? STATUS[st.status] : 'Még nem indult'}</b><span className="spacer" />
          {s.percent !== null && <span className="badge" data-testid="import-percent">{s.percent}%</span>}</div>
        <div className="pbar"><i style={{ width: `${s.percent ?? 0}%` }} /></div>
        <div className="tiny muted">
          {st?.status === 'fut' && !st.listingDone ? 'A szálak listázása folyamatban (Gmailben becsült összes: ' + (st.estimate ?? '?') + ').' : ''}
          {st?.pausedReason ? ' ' + st.pausedReason : ''}
          {st?.finishedAt ? ` Befejezve: ${fmt(st.finishedAt)}.` : ''}
        </div>
        <div className="tiny muted">A háttérben fut, közben az app használható. Levelet nem küld, olvasottságot nem változtat; a {fmt(s.cutoff)} előtti levelekre nem készül tervezet („tiszta lap”).</div>
        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          {!st && <button className="btn" disabled={busy} onClick={() => act('start', 'Elindult.')} data-testid="import-start">Import indítása</button>}
          {st?.status === 'fut' && <button className="btn ghost" disabled={busy} onClick={() => act('step', 'Egy adag feldolgozva.')} data-testid="import-step">Következő adag most</button>}
          {st?.status === 'szunetel' && <button className="btn" disabled={busy} onClick={() => act('resume', 'Folytatódik.')}>Import folytatása</button>}
          {st?.status === 'kesz' && <button className="btn ghost" disabled={busy} onClick={() => act('start', 'Új szálak keresése elindult.')}>Újrafuttatás (csak az új szálak)</button>}
          {(s.queue.failed + s.queue.failedFinal) > 0 && <button className="btn ghost" disabled={busy} onClick={() => act('retry', '')} data-testid="import-retry">Hibás elemek újra</button>}
          <button className="btn ghost" disabled={busy} onClick={() => act('sync', '')} data-testid="import-sync">↻ Szinkron most</button>
        </div>
      </div>

      <div className="sec">Számok</div>
      <div className="card stack" style={{ gap: 4 }}>
        {row('Megtalált levelezési szálak (Gmail)', n(s.queue.total), 'import-total')}
        {row('Feldolgozva / kihagyva / várakozik', `${n(s.queue.done)} / ${n(s.queue.skipped)} / ${n(s.queue.pending)}`)}
        {row('Szálak az appban', n(s.threads.total), 'import-threads')}
        {row('Importált beérkező levelek', n(s.messages.inbound), 'import-in')}
        {row('Importált elküldött levelek', n(s.messages.outbound), 'import-out')}
        {row('Belső (csapaton belüli) szálak', n(s.threads.internal))}
        {row('Olvasatlan szálak', n(s.threads.unread), 'import-unread')}
        {row('Legrégebbi / legújabb levél', `${fmt(s.messages.first)} – ${fmt(s.messages.last)}`)}
        {row('PDF-mellékletek / beolvasva / nem olvasható', `${n(s.attachments.pdf)} / ${n(s.attachments.read)} / ${n(s.attachments.unreadable)}`)}
        {row('Egyéb mellékletek', n(s.attachments.other))}
        {row('Projektek (aktív / lezárt)', `${n(s.projects.active)} / ${n(s.projects.closed)}`)}
        {row('Utolsó sikeres szinkron', fmt(s.lastSync), 'import-lastsync')}
        {row('AI-költség az import óta', s.aiUsd === null ? 'nem számolható' : `≈ $${s.aiUsd.toFixed(2)} (keret: $${s.budgetUsd})`)}
      </div>
      <div className="tiny muted">A játékprojektek felépítése a teljes levelezésből (összevonás, adatlap, idővonal) a következő körben (E2) jön.</div>

      <div className="sec">Sikertelen elemek</div>
      {s.failures.length === 0 ? <div className="tiny muted" data-testid="import-nofail">Nincs sikertelen elem.</div> : (
        <div className="stack" style={{ gap: 6 }}>
          {s.failures.map((f) => (
            <div key={f.providerThreadId} className="card small" data-testid="import-failure">
              <b>{f.subject ?? f.providerThreadId}</b>
              <div className="tiny muted">{f.attempts >= 5 ? 'Végleges hiba – „Hibás elemek újra” gombbal újrapróbálható.' : `Automatikus újrapróbálás (${f.attempts}/5).`} {f.error}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
