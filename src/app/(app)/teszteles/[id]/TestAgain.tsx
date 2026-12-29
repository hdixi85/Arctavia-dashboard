'use client';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { api } from '@/components/api';
import type { AgainResult } from '@/lib/qa-again';
import { instantText, warnText } from '../instant-text';

type Tester = { id: string; name: string; role: string };
/** „Teszt újra kiosztása” (Dani 2026-12-29): minden előre kitöltve, elég a gomb. A fejlesztőnek levél nem megy. */
export function TestAgain({ id, testers, testerId, buildUrl, today }: { id: string; testers: Tester[]; testerId: string; buildUrl: string; today: string }) {
  const router = useRouter();
  const box = useRef<HTMLDetailsElement>(null);
  const [v, setV] = useState({ testerId: testers.some((t) => t.id === testerId) ? testerId : '', dueOn: '', buildUrl, note: '' });
  const [busy, setBusy] = useState(false), [err, setErr] = useState('');
  // a Ma oldalról és a listából ide visz a link: nyíljon ki
  useEffect(() => {
    const open = () => { if (location.hash === '#ujra' && box.current && !box.current.open) { box.current.open = true; box.current.scrollIntoView({ block: 'center' }); } };
    open(); const t = setTimeout(open, 400);   // appon belüli lapozásnál a cím a megjelenés után is frissülhet
    addEventListener('hashchange', open);
    return () => { clearTimeout(t); removeEventListener('hashchange', open); };
  }, []);
  const go = async (force = false): Promise<void> => {
    setBusy(true); setErr('');
    const r = await api<AgainResult & { error?: string }>(`/api/qa/${id}`, 'POST', { action: 'again', ...v, dueOn: v.dueOn || null, force }).catch(() => null);
    setBusy(false);
    if (!r?.ok) { setErr(r?.data?.error ?? 'Nem sikerült – próbáld újra.'); return; }
    if (!r.data.id) return confirm(warnText(r.data.warnings)) ? go(true) : undefined;
    try { sessionStorage.setItem(`qa-again-${r.data.id}`, `Újra kiosztva: ${r.data.tester}, határidő: ${r.data.dueOn}. A tesztelő értesítést kapott.${instantText(r.data.instant)}`); } catch { /* privát mód: az új feladat oldala így is mutatja */ }
    router.push(`/teszteles/${r.data.id}`);
  };
  return (
    <details ref={box} className="addbox" id="ujra" data-testid="qa-again">
      <summary className="pbtn accent">↻ Teszt újra kiosztása</summary>
      <div className="card stack" style={{ gap: 8, marginTop: 6 }}>
        <div className="tiny muted">A mostani eredmény megmarad. A tesztelő új feladatot kap, a fejlesztőnek nem megy levél.</div>
        <label className="field"><span className="lbl">Ki tesztelje?</span><select value={v.testerId} onChange={(e) => setV({ ...v, testerId: e.target.value })} data-testid="qa-again-tester"><option value="">– válassz –</option>{testers.map((t) => <option key={t.id} value={t.id}>{t.name}{t.role === 'tesztelo' ? '' : ' (csapat)'}</option>)}</select></label>
        <label className="field"><span className="lbl">Build-link (ha van új, cseréld ki)</span><input type="text" value={v.buildUrl} placeholder="https://…" onChange={(e) => setV({ ...v, buildUrl: e.target.value })} data-testid="qa-again-url" /></label>
        <label className="field"><span className="lbl">Üzenet a tesztelőnek (nem kötelező)</span><textarea style={{ minHeight: 60 }} maxLength={1000} value={v.note} placeholder="pl. most a Steam-kulccsal próbáld" onChange={(e) => setV({ ...v, note: e.target.value })} data-testid="qa-again-note" /></label>
        <label className="field"><span className="lbl">Határidő (üresen: 3 munkanap)</span><input type="date" min={today} value={v.dueOn} onChange={(e) => setV({ ...v, dueOn: e.target.value })} data-testid="qa-again-due" /></label>
        {err && <div className="alert bad small" role="alert" data-testid="qa-again-error">{err}</div>}
        <button className="btn primary" disabled={busy || !v.testerId} onClick={() => go()} data-testid="qa-again-go">{busy ? 'Kiosztás…' : 'Újra kiosztom'}</button>
      </div>
    </details>
  );
}
