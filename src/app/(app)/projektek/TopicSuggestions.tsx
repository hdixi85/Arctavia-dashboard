'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/components/api';
import { Swipe } from '@/components/Swipe';
import { NoVideo, ThreadVideo } from '@/components/ThreadVideo';
import type { ThreadMedia } from '@/lib/thread-media';
import type { SuggestionRow } from '@/lib/topics';

type Item = Omit<SuggestionRow, 'thread_ids'> & { media: ThreadMedia | null; /** játékról szól – ha nincs videó, kiírjuk */ game: boolean };

/** Levelekben előkerült játékok / stúdiók, amelyekhez még nincs projekt – húzással vagy gombbal dönthető. Levél egyikből sem megy. */
export function TopicSuggestions({ items, dismissed = [] }: { items: Item[]; dismissed?: { key: string; name: string }[] }) {
  return (
    <div className="stack">
      {!items.length && <p className="empty">Nincs új téma a levelekben, amihez még nem tartozik projekt.</p>}
      {items.length > 0 && <>
        <div className="small muted">Levelekben előkerült játékok és stúdiók, amelyekhez még nincs projekt.</div>
        <div className="tiny muted" data-testid="topic-hint">Húzd jobbra: az Asztalra kerül · balra: nem kell. Visszavonható, levél egyikből sem megy.</div>
        {items.map((s) => <Topic key={s.key} s={s} />)}
      </>}
      {dismissed.length > 0 && (
        <details className="card small" data-testid="topic-dismissed">
          <summary>Nem kellett ({dismissed.length}) – visszatehető</summary>
          <div className="stack" style={{ gap: 4, marginTop: 6 }}>{dismissed.map((d) => <Dismissed key={d.key} d={d} />)}</div>
        </details>
      )}
    </div>
  );
}

function Dismissed({ d }: { d: { key: string; name: string } }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const back = async () => {
    setBusy(true); setErr('');
    const r = await api<{ error?: string }>('/api/topics/undo', 'POST', { key: d.key, projectId: null }).catch(() => null);
    setBusy(false);
    if (r?.ok) router.refresh(); else setErr(r?.data?.error ?? 'Nem sikerült – próbáld újra.');
  };
  return (
    <div className="stack" style={{ gap: 2 }}>
      <div className="row" style={{ gap: 8, flexWrap: 'nowrap' }} data-testid="topic-dismissed-row">
        <span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>{d.name}</span>
        <button type="button" className="pbtn" disabled={busy} onClick={back} data-testid="topic-restore">Visszateszem</button>
      </div>
      {err && <div className="tiny" style={{ color: 'var(--bad)' }} role="alert">{err}</div>}
    </div>
  );
}

function Topic({ s }: { s: Item }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [done, setDone] = useState<{ projectId: string | null } | null>(null);
  const call = async <T,>(url: string, body: object): Promise<T | null> => {
    setBusy(true); setErr('');
    const r = await api<T & { error?: string }>(url, 'POST', body).catch(() => null);
    setBusy(false);
    if (r?.ok) return r.data;
    setErr(r?.data?.error ?? 'Nem sikerült – próbáld újra.');
    return null;
  };
  const toTable = async () => { const d = await call<{ id: string }>('/api/topics/project', { key: s.key, kind: 'asztalon' }); if (d) setDone({ projectId: d.id }); };
  const dismiss = async () => { if (await call('/api/topics/dismiss', { key: s.key })) setDone({ projectId: null }); };
  const running = async () => { const d = await call<{ id: string }>('/api/topics/project', { key: s.key, kind: 'futo' }); if (d) router.push(`/projektek/${d.id}`); };
  const undo = async () => { if (done && await call('/api/topics/undo', { key: s.key, projectId: done.projectId })) setDone(null); };
  const error = err && <div className="tiny" style={{ color: 'var(--bad)' }} role="alert">{err}</div>;
  if (done) return (
    <div className="stack" style={{ gap: 4 }}>
      <div className={`swdone ${done.projectId ? 'right' : 'left'}`} role="status" data-testid="topic-done">
        <span style={{ flex: 1, minWidth: 0 }}><b>{done.projectId ? '✓' : '✕'} {s.name}</b><br />
          <span className="tiny muted">{done.projectId ? <>Az Asztalon van – <Link className="lnk" href={`/asztalon/${done.projectId}`}>megnyitom</Link></> : 'Nem kell – lekerül a listáról'}</span></span>
        <button type="button" className="pbtn" disabled={busy} onClick={undo} data-testid="topic-undo">Visszavonás</button>
      </div>{error}
    </div>
  );
  return (
    <div>
      <Swipe right="✓ Asztalra" left="Nem kell ✕" busy={busy} onSwipe={(d) => (d === 'right' ? toTable() : dismiss())}
        footer={<div className="swbtns">
          <button type="button" className="pbtn" disabled={busy} onClick={dismiss} data-testid="topic-no">Nem kell</button>
          <button type="button" className="pbtn" disabled={busy} onClick={running} data-testid="topic-running">Futó projekt</button>
          <button type="button" className="pbtn accent" disabled={busy} onClick={toTable} data-testid="topic-create">Asztalra</button>
        </div>}>
        <article className="card small stack" style={{ gap: 6 }} data-testid="topic-suggestion">
          {s.media && <ThreadVideo m={s.media} />}
          <Link href={`/levelek/tema/${encodeURIComponent(s.key)}`} className="dlink stack" style={{ gap: 4 }}>
            <div className="row" style={{ alignItems: 'baseline', gap: 6, flexWrap: 'nowrap' }}>
              <b className="ellipsis" style={{ fontSize: 16, flex: 1 }}>{s.name}</b>
              <span className="tiny muted" style={{ whiteSpace: 'nowrap' }}>{s.thread_count} levelezés</span>
            </div>
            {s.domain && <span className="tiny muted ellipsis">{s.domain}</span>}
            {s.gist && <div className="gist">{s.gist}</div>}
            {!s.media && s.game && <NoVideo />}
          </Link>
        </article>
      </Swipe>
      {error}
    </div>
  );
}
