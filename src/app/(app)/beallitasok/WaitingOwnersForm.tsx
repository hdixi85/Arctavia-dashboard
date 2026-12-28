'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { TOPIC_HELP, TOPIC_LABEL, type TopicOwners, WAITING_TOPICS, type WaitingTopic } from '@/lib/waiting-topics';

/** Ki mit kap a „Rád vár” listában (Dani 2026-12-28) – témánként egy ember; választás után rögtön ment. Csak admin. */
export function WaitingOwnersForm({ owners, people }: { owners: TopicOwners; people: { id: string; name: string; role: string }[] }) {
  const router = useRouter();
  const [val, setVal] = useState<Partial<Record<WaitingTopic, string>>>(Object.fromEntries(Object.entries(owners).map(([k, v]) => [k, v!.id])));
  const [busy, setBusy] = useState<WaitingTopic | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const save = async (t: WaitingTopic, id: string) => {
    const before = val[t] ?? '';
    setVal({ ...val, [t]: id }); setBusy(t); setMsg(null);
    try {
      const r = await fetch('/api/settings/waiting-owners', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ owners: { [t]: id || null } }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.message ?? d.error ?? 'A mentés nem sikerült.');
      setMsg({ ok: true, text: `Mentve: ${TOPIC_LABEL[t]} → ${people.find((p) => p.id === id)?.name ?? 'admin'}.` });
      router.refresh();
    } catch (e) { setVal((v) => ({ ...v, [t]: before })); setMsg({ ok: false, text: e instanceof Error ? e.message : 'A mentés nem sikerült.' }); }
    finally { setBusy(null); }
  };
  return (
    <div className="card stack" data-testid="waiting-owners">
      <div className="tiny muted">Ami egy témában emberi döntésre vár, csak annál az embernél jelenik meg, akit itt kiválasztasz. A többit te is eléred: Ma → „Másnál vár”. Ha valakit eltávolítasz a csapatból, a témája visszakerül hozzád.</div>
      {people.length < 2 && <div className="alert small" data-testid="waiting-owners-alone">Most csak te vagy a csapatban, aki leveleket kezel, ezért minden nálad marad. <Link className="lnk" href="/csapat">Hívj meg valakit a Csapat oldalon</Link> (Csapattag szereppel), utána itt kiválaszthatod.</div>}
      {WAITING_TOPICS.map((t) => (
        <label key={t} className="stack" style={{ gap: 4 }}>
          <span className="small"><b>{TOPIC_LABEL[t]}</b> <span className="tiny muted">– {TOPIC_HELP[t]}</span></span>
          <select value={val[t] ?? ''} disabled={busy !== null || people.length < 2} onChange={(e) => save(t, e.target.value)} data-testid={`waiting-owner-${t}`}>
            <option value="">Admin (alapból)</option>
            {people.map((p) => <option key={p.id} value={p.id}>{p.name}{p.role === 'admin' ? ' (admin)' : ''}</option>)}
          </select>
        </label>
      ))}
      {msg && <div className={`tiny ${msg.ok ? 'b-ok' : 'b-bad'}`} role="status" data-testid="waiting-owners-msg">{msg.text}</div>}
    </div>
  );
}
