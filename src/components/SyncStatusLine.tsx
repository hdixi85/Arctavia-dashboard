'use client';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api } from './api';
import type { SyncStatus } from '@/lib/inbox';

const ago = (iso: string | null, now: number) => {
  if (!iso) return null;
  const m = Math.max(0, Math.round((now - new Date(iso).getTime()) / 60_000));
  return m < 1 ? 'most' : m < 60 ? `${m} perce` : m < 48 * 60 ? `${Math.round(m / 60)} órája` : `${Math.round(m / 1440)} napja`;
};
const mins = (iso: string | null, now: number) => (iso ? (now - new Date(iso).getTime()) / 60_000 : Infinity);

/** Ma oldal: mikor frissült utoljára a postafiókból – ha nem friss, piros jelzés az okkal (ne maradhasson rejtve). */
export function SyncStatusLine({ s }: { s: SyncStatus }) {
  const router = useRouter();
  const [now, setNow] = useState(() => Date.now());
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(t); }, []);

  const errNewer = !!s.lastError && (!s.lastSync || new Date(s.lastError.at) > new Date(s.lastSync));
  const grant = errNewer && /invalid_grant|unauthori[sz]ed|token|401|403|insufficient/i.test(s.lastError!.message);
  const workerDown = mins(s.heartbeat, now) > 5;
  const old = mins(s.lastSync, now) > 5;
  let cls = 'muted', text = `Postafiók szinkron: ${ago(s.lastSync, now) ?? 'még nem volt'} ✓`;
  if (errNewer) { cls = 'bad'; text = grant ? 'A postafiók nem frissül: lejárt vagy visszavont Gmail-engedély – Beállítások → Gmail újracsatlakoztatása.' : `A postafiók nem frissül: ${s.lastError!.message}`; }
  else if (workerDown) { cls = 'bad'; text = `A háttérfolyamat (Render „worker”) nem fut${s.heartbeat ? ` – utoljára ${ago(s.heartbeat, now)}` : ''}; a postafiók csak gombnyomásra frissül. Utolsó szinkron: ${ago(s.lastSync, now) ?? 'még nem volt'}.`; }
  else if (old) { cls = 'warn'; text = `Utolsó szinkron: ${ago(s.lastSync, now) ?? 'még nem volt'}${s.importing ? ' (az előzmény-import épp fut)' : ''}${s.limitedUntil && new Date(s.limitedUntil) > new Date(now) ? ' – a Gmail ideiglenesen korlátoz' : ''}.`; }

  const syncNow = async () => {
    setBusy(true); setMsg('');
    const r = await api<{ error?: string; newMessages?: number; busy?: boolean; chat?: { status: string; text: string } }>('/api/sync', 'POST', {});
    setBusy(false);
    const base = !r.ok ? (r.data?.error ?? 'Nem sikerült.') : r.data.busy ? 'Épp fut egy szinkron – pár másodperc múlva frissül.' : `Kész${r.data.newMessages ? `: ${r.data.newMessages} új levél` : ', nincs új levél'}.`;
    setMsg(r.ok && r.data.chat?.text ? `${base} ${r.data.chat.text}` : base);
    router.refresh();
  };
  return (
    <div className={cls === 'muted' ? 'row tiny muted' : `alert ${cls} small`} data-testid="sync-status" role={cls === 'muted' ? undefined : 'status'}>
      <span style={{ flex: 1 }} suppressHydrationWarning>{text}{msg && <> · <b data-testid="sync-msg">{msg}</b></>}</span>
      <button className="btn ghost small" disabled={busy} onClick={syncNow} data-testid="sync-now">{busy ? 'Frissítés…' : 'Frissítés most'}</button>
    </div>
  );
}
