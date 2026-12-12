'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/components/api';

type Item = { id: string; pattern: string; status: 'javaslat' | 'aktiv' | 'elvetve' | 'visszavonva'; source: 'kezi' | 'valasz'; note: string; excerpt: string;
  thread_id: string | null; thread_subject: string | null; created_at: string; created_by_name: string | null; decided_at: string | null; decided_by_name: string | null };
const day = (s: string | null) => (s ? new Date(s).toLocaleDateString('hu-HU', { timeZone: 'Europe/Budapest' }) : '');
const ST: Record<Item['status'], string> = { javaslat: 'jóváhagyásra vár', aktiv: 'leiratkozott', elvetve: 'elvetve', visszavonva: 'levéve a listáról' };

/** Javaslatok (felismert kérések) jóváhagyása, kézi felvétel, levétel. */
export function OptoutAdmin({ items }: { items: Item[] }) {
  const router = useRouter();
  const [pattern, setPattern] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ t: 'ok' | 'bad'; m: string } | null>(null);
  const call = async (b: object, ok: string) => {
    setBusy(true); setMsg(null);
    const r = await api<{ error?: string }>('/api/optouts', 'POST', b);
    setBusy(false);
    setMsg(r.ok ? { t: 'ok', m: ok } : { t: 'bad', m: r.data?.error ?? 'Nem sikerült.' });
    if (r.ok) router.refresh();
    return r.ok;
  };
  const pending = items.filter((i) => i.status === 'javaslat');
  const active = items.filter((i) => i.status === 'aktiv');
  const past = items.filter((i) => i.status === 'elvetve' || i.status === 'visszavonva');
  const src = (i: Item) => i.thread_id ? <a href={`/levelek/${i.thread_id}`}>{i.thread_subject || 'levél'} ›</a> : null;
  return (
    <div className="stack">
      <div className="card small stack" style={{ gap: 6 }}>
        <div>Akik kérték, hogy ne keressük őket. Nekik az app <b>nem készít és nem küld</b> creator-megkeresést és utánkövetést; válaszlevelet csak egyenként, külön megerősítéssel lehet küldeni (pl. ha ő írt nekünk kérdést).</div>
        <div className="muted">Ha egy levélben ilyen kérést lát („unsubscribe me”, „ne keressenek” stb.), javaslatot tesz – a döntés mindig a tiéd.</div>
      </div>

      <div className="section-title">Jóváhagyásra vár ({pending.length})</div>
      {pending.length === 0 && <div className="card small muted">Nincs új javaslat.</div>}
      {pending.map((i) => (
        <div key={i.id} className="card small stack" style={{ gap: 6 }} data-testid="optout-pending">
          <div><b>{i.pattern}</b> <span className="tiny muted">· {day(i.created_at)}</span></div>
          {i.excerpt && <div>„<i>{i.excerpt}</i>”</div>}
          {src(i)}
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            <button className="btn small" disabled={busy} data-testid="optout-pending-approve" onClick={() => call({ action: 'approve', id: i.id }, `${i.pattern} felkerült a listára.`)}>Igen, leiratkozott</button>
            <button className="btn small ghost" disabled={busy} data-testid="optout-pending-reject" onClick={() => call({ action: 'reject', id: i.id }, 'Javaslat elvetve.')}>Nem az</button>
          </div>
        </div>
      ))}

      <div className="section-title">Leiratkozottak ({active.length})</div>
      <div className="card stack small">
        {active.length === 0 && <div className="muted">Még senki.</div>}
        {active.map((i) => (
          <div key={i.id} className="row" style={{ gap: 6, flexWrap: 'wrap' }} data-testid="optout-row">
            <span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}><b>{i.pattern}</b>
              <span className="tiny muted"> · {i.source === 'valasz' ? 'levélből' : 'kézzel'} · {day(i.decided_at ?? i.created_at)}{i.decided_by_name ? ` · ${i.decided_by_name}` : ''}{i.note ? ` · ${i.note}` : ''}</span>
              {i.thread_id && <span className="tiny"> · {src(i)}</span>}</span>
            <button className="btn small ghost" disabled={busy} data-testid="optout-remove" onClick={() => confirm(`Leveszed ${i.pattern} címet a listáról? Utána újra megkereshető lesz.`) && call({ action: 'remove', id: i.id }, `${i.pattern} levéve a listáról.`)}>Levétel</button>
          </div>
        ))}
        <div className="lbl" style={{ marginTop: 8 }}>Kézi felvétel</div>
        <input type="text" aria-label="Cím vagy domain" placeholder="nev@ceg.com vagy @ceg.com (egész cég)" value={pattern} onChange={(e) => setPattern(e.target.value)} data-testid="optout-input" />
        <input type="text" aria-label="Megjegyzés" placeholder="Megjegyzés (nem kötelező), pl. telefonon kérte" value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} data-testid="optout-note" />
        <button className="btn" disabled={busy || pattern.trim().length < 3} data-testid="optout-add" onClick={async () => { if (await call({ action: 'add', pattern, note }, 'Felvéve a listára.')) { setPattern(''); setNote(''); } }}>Felvétel a listára</button>
        <div className="tiny muted">Egész domain (@ceg.com) csak céges címnél adható meg; ingyenes levelezőnél (pl. @gmail.com) a teljes cím kell.</div>
      </div>
      {msg && <div className={`alert ${msg.t}`} role="status" data-testid="optout-msg">{msg.m}</div>}

      {past.length > 0 && <>
        <div className="section-title">Korábbi döntések (90 nap)</div>
        <div className="card small stack" style={{ gap: 4 }}>
          {past.map((i) => <div key={i.id} className="muted">{i.pattern} – {ST[i.status]} · {day(i.decided_at)}{i.decided_by_name ? ` · ${i.decided_by_name}` : ''}</div>)}
        </div>
      </>}
    </div>
  );
}
