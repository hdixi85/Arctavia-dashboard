'use client';
import { useEffect, useState } from 'react';
import { api } from '@/components/api';

const b64ToBytes = (s: string) => { const p = '='.repeat((4 - (s.length % 4)) % 4); const r = atob((s + p).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(r, (c) => c.charCodeAt(0)); };

export function PushToggle() {
  const [state, setState] = useState<'betolt' | 'nincs_szerver' | 'nem_tamogatott' | 'ki' | 'be' | 'tiltva'>('betolt');
  const [key, setKey] = useState<string | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => { (async () => {
    const r = await api<{ configured: boolean; publicKey: string | null }>('/api/push/subscribe');
    if (!r.ok || !r.data.configured || !r.data.publicKey) return setState('nincs_szerver');
    setKey(r.data.publicKey);
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return setState('nem_tamogatott');
    if (Notification.permission === 'denied') return setState('tiltva');
    const reg = await navigator.serviceWorker.ready; const sub = await reg.pushManager.getSubscription();
    setState(sub ? 'be' : 'ki');
  })(); }, []);
  const on = async () => {
    setErr('');
    try {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') return setState(perm === 'denied' ? 'tiltva' : 'ki');
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(key!) });
      const r = await api('/api/push/subscribe', 'POST', sub.toJSON());
      setState(r.ok ? 'be' : 'ki'); if (!r.ok) setErr('A szerver nem fogadta a feliratkozást.');
    } catch (e) { setErr('Nem sikerült bekapcsolni: ' + (e as Error).message); }
  };
  const off = async () => {
    const reg = await navigator.serviceWorker.ready; const sub = await reg.pushManager.getSubscription();
    if (sub) { await api('/api/push/subscribe', 'POST', { ...sub.toJSON(), remove: true }); await sub.unsubscribe(); }
    setState('ki');
  };
  const text = {
    betolt: 'Ellenőrzés…', nincs_szerver: 'A szerveren még nincs beállítva a push (VAPID kulcs) – az értesítések a 🔔 alatt jelennek meg.',
    nem_tamogatott: 'Ez a böngésző nem támogatja a push értesítést. iPhone-on: Safari → Megosztás → „Főképernyőhöz adás”, majd onnan megnyitva kapcsold be.',
    ki: 'Kikapcsolva ezen az eszközön.', be: 'Bekapcsolva ezen az eszközön.', tiltva: 'A böngészőben le van tiltva az értesítés – a böngésző/oldal beállításaiban engedélyezd.',
  }[state];
  return (
    <div className="stack small">
      <div>{text}</div>
      {state === 'ki' && <button className="btn" onClick={on}>Push értesítés bekapcsolása</button>}
      {state === 'be' && <button className="btn ghost" onClick={off}>Kikapcsolás ezen az eszközön</button>}
      {err && <div className="alert bad">{err}</div>}
    </div>
  );
}
