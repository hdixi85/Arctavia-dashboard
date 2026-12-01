'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/components/api';
import type { SuggestionRow } from '@/lib/topics';

/** Levelekben előkerült játékok / stúdiók, amelyekhez még nincs projekt – egy koppintással projekt lesz belőlük. */
export function TopicSuggestions({ items }: { items: SuggestionRow[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState('');
  const create = async (key: string, kind: 'futo' | 'asztalon') => {
    setBusy(key); setErr('');
    const r = await api<{ id?: string; error?: string }>('/api/topics/project', 'POST', { key, kind });
    setBusy(null);
    if (r.ok && r.data.id) router.push(`/${kind === 'asztalon' ? 'asztalon' : 'projektek'}/${r.data.id}`); else setErr(r.data?.error ?? 'Nem sikerült.');
  };
  const dismiss = async (key: string) => { setBusy(key); await api('/api/topics/dismiss', 'POST', { key }); setBusy(null); router.refresh(); };
  if (!items.length) return <p className="empty">Nincs új téma a levelekben, amihez még nem tartozik projekt.</p>;
  return (
    <div className="stack">
      <div className="small muted">Levelekben előkerült játékok és stúdiók, amelyekhez még nincs projekt.</div>
      {err && <div className="alert bad" role="alert">{err}</div>}
      <div className="list">
        {items.map((s) => {
          const primary: 'futo' | 'asztalon' = s.answered ? 'futo' : 'asztalon';
          const label = (k: 'futo' | 'asztalon') => (k === 'futo' ? 'Futó projekt' : 'Asztalra');
          return (
            <div key={s.key} className="lrow" data-testid="topic-suggestion">
              <div className="row" style={{ alignItems: 'baseline', gap: 6, flexWrap: 'nowrap' }}>
                <Link href={`/levelek/tema/${encodeURIComponent(s.key)}`} className="bold ellipsis" style={{ fontSize: 15, textDecoration: 'none' }}>{s.name}</Link>
                <span className="tiny muted ellipsis">{s.domain}</span><span className="spacer" />
                <span className="tiny muted" style={{ whiteSpace: 'nowrap' }}>{s.thread_count} szál</span>
              </div>
              {s.gist && <div className="gist">{s.gist}</div>}
              <div className="row" style={{ gap: 18 }}>
                <button className="tbtn" disabled={busy === s.key} onClick={() => create(s.key, primary)} data-testid="topic-create">{label(primary)}</button>
                <button className="tbtn sub" disabled={busy === s.key} onClick={() => create(s.key, primary === 'futo' ? 'asztalon' : 'futo')}>{label(primary === 'futo' ? 'asztalon' : 'futo')}</button>
                <button className="tbtn sub" disabled={busy === s.key} onClick={() => dismiss(s.key)}>Nem kell</button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
