'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/components/api';
import type { SpamCandidate } from '@/lib/spam';
import { fmtShort } from '@/lib/time';

const CHIPS: [string, string][] = [['lezart', 'Lezárt'], ['kesobbre', 'Későbbre'], ['osszes', 'Összes'], ['spam', 'Spam-ellenőrzés'], ['tajekoztato', 'Elrejtett (hírlevél, kéretlen)'], ['torolt', 'Törölt']];

/** A Spam mappában talált, valószínűleg valódi levelek – áthelyezés csak kézzel. */
export function SpamList({ items }: { items: SpamCandidate[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ k: string; t: string } | null>(null);
  const decide = async (id: string, rescue: boolean) => {
    setBusy(id); setMsg(null);
    const r = await api<{ error?: string }>(`/api/spam/${id}`, 'POST', { rescue });
    setBusy(null);
    setMsg(r.ok ? { k: 'ok', t: rescue ? 'Áthelyezve a Beérkezőbe – pár percen belül megjelenik a levelek között.' : 'Rendben, spam marad.' } : { k: 'bad', t: r.data?.error ?? 'Nem sikerült.' });
    router.refresh();
  };
  const scan = async () => {
    setBusy('scan'); setMsg(null);
    const r = await api<{ error?: string; checked?: number; flagged?: number }>('/api/spam/scan', 'POST', {});
    setBusy(null);
    setMsg(r.ok ? { k: 'ok', t: `Átnézve: ${r.data.checked ?? 0} új spam, ebből ${r.data.flagged ?? 0} lehet fontos.` } : { k: 'bad', t: r.data?.error ?? 'Nem sikerült.' });
    router.refresh();
  };
  return (
    <div className="stack">
      <nav className="chips" aria-label="Lezárt nézetek">
        {CHIPS.map(([k, l]) => <Link key={k} className="chip" href={`/levelek?f=${k}`} aria-current={k === 'spam' ? 'true' : undefined}>{l}</Link>)}
      </nav>
      <div className="small muted">A Gmail Spam mappáját félóránként átnézzük (utolsó 14 nap). Itt csak azok jelennek meg, amik valószínűleg valódi, nektek szóló levelek. Adathalászat-gyanús levelet nem jelölünk; áthelyezni csak kézzel lehet.</div>
      <div className="row"><button className="tbtn sub" disabled={busy === 'scan'} onClick={scan} data-testid="spam-scan">{busy === 'scan' ? 'Átnézés…' : 'Átnézés most'}</button></div>
      {msg && <div className={`alert ${msg.k}`} role="status">{msg.t}</div>}
      {items.length === 0 && <p className="empty">Nincs a spamben olyan levél, ami fontosnak tűnik.</p>}
      <ul className="list" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
        {items.map((s) => (
          <li key={s.id} className="lrow" data-testid="spam-item">
            <div className="row small" style={{ gap: 6, flexWrap: 'nowrap' }}><b className="ellipsis">{s.from_name || s.from_addr}</b><span className="muted tiny ellipsis">{s.from_addr}</span>
              <span className="spacer" /><span className="tiny muted">{fmtShort(s.sent_at)}</span></div>
            <div className="bold" style={{ fontSize: 15 }}>{s.subject || '(nincs tárgy)'}</div>
            <div className="gist">{s.snippet}</div>
            <div className="tiny muted">Miért: {s.reason}</div>
            <div className="row" style={{ gap: 8 }}>
              <button className="tbtn" disabled={busy === s.id} onClick={() => decide(s.id, true)} data-testid="spam-rescue">Nem spam – a Beérkezőbe</button>
              <button className="tbtn sub" disabled={busy === s.id} onClick={() => decide(s.id, false)} data-testid="spam-confirm">Valóban spam</button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
