'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/components/api';
import { BriefMore } from '@/components/StatusLine';
import { Swipe } from '@/components/Swipe';
import { NoVideo, ThreadVideo } from '@/components/ThreadVideo';
import type { TestDecision } from '@/lib/test-decisions';

/** Kész teszt = egy döntési kártya a Ma oldalon: minden, ami a döntéshez kell, és a három gomb (Dani 2026-12-29). */
export function TestDecisions({ items, total, admin, onDecided }: { items: TestDecision[]; total: number; admin: boolean; /** az egyesével haladó Ma oldalon a kártya eltűnik – az eredményt a sor írja ki */ onDecided?: (text: string) => void }) {
  const [done, setDone] = useState<{ id: string; text: string; projectId: string | null; game: string }[]>([]);
  const open = items.filter((i) => !done.some((d) => d.id === i.assignmentId));
  return (
    <div className="stack" style={{ gap: 8 }} data-testid="ma-test-decisions">
      {done.map((d) => <div key={d.id} className="card small stack" style={{ gap: 6 }} role="status" data-testid="ma-test-done"><div><b>✓ {d.game}</b></div><div>{d.text}</div>
        {d.projectId && <Link className="btn small" href={`/asztalon/${d.projectId}`} data-testid="ma-test-desk">Megnézem az Asztalon ›</Link>}</div>)}
      {admin && open.length > 0 && <div className="tiny muted" data-testid="ma-test-hint">Koppints a kártyára a részletekért. Húzd jobbra: továbbvisszük, balra: nem folytatjuk – előtte rákérdezek.</div>}
      {open.map((t) => <Card key={t.assignmentId} t={t} admin={admin} onDone={(text, projectId) => { onDecided?.(`✓ ${t.game}: ${text}`); setDone([...done, { id: t.assignmentId, text, projectId, game: t.game }]); }} />)}
      {total > items.length && <Link href="/teszteles#atnezes" className="lnk small">További {total - items.length} játék kész tesztje ›</Link>}
    </div>
  );
}

function Card({ t, admin, onDone }: { t: TestDecision; admin: boolean; onDone: (text: string, projectId: string | null) => void }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [note, setNote] = useState('');
  const go = async (action: 'tovabb' | 'javitas' | 'nem_folytatjuk', question: string) => {
    if (!confirm(question)) return;
    setBusy(true); setErr('');
    const r = await api<{ error?: string; text?: string; run?: string | null; projectId?: string | null }>(`/api/qa/${t.assignmentId}`, 'POST', action === 'tovabb' ? { action, note } : { action: 'decide', choice: action, note }).catch(() => null);
    setBusy(false);
    if (!r?.ok) { setErr(r?.data?.error ?? 'Nem sikerült, próbáld újra.'); return; }
    onDone([r.data?.text, r.data?.run].filter(Boolean).join(' '), r.data?.projectId ?? null);
    router.refresh();
  };
  const advance = admin && !t.blocked, sheet = `/jatekok/${t.gameId}#megtudtuk`;
  const advanceIt = () => go('tovabb', `Továbbvisszük: ${t.game}?\n\n• „Kell” döntés\n• felkerül az Asztalra\n• a fejlesztőnek most csak egy rövid „megkaptuk, nézzük” levél készül, ha a levelére még nem válaszoltunk\n• időpontot az átfogó elemzés után kérhetsz${t.missing.length ? `\n\nMég hiányzik: ${t.missing.join('; ')}.` : ''}\n\nA levél csak akkor megy ki, ha elküldöd.`);
  const reject = () => go('nem_folytatjuk', `Nem folytatjuk: ${t.game}? A döntés „Nem kell” lesz. A levél még nem megy ki.`);
  return (
    <Swipe right="✓ Továbbvisszük" left="Nem folytatjuk ✕" busy={busy} blocked={advance ? null : 'right'} enabled={admin} onSwipe={(s) => (s === 'right' ? advanceIt() : reject())}>
    <article className="card stack" style={{ gap: 8 }} data-testid="ma-test">
      <Link href={sheet} className="cardlink" data-testid="ma-test-open"><span className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
        <b style={{ flexBasis: '100%', overflowWrap: 'anywhere' }}>{t.game}</b>
        <span className={`badge ${t.critical ? 'b-bad' : 'b-ok'}`} data-testid="ma-test-score">Tesztpont: {t.score}/100</span>
        {t.critical && <span className="badge b-bad">Kritikus hiba</span>}
        <span className="badge">Publisher Score: {t.ps === null ? 'még nincs' : `${t.ps}/100`}</span>
        {t.newLetter && <span className="badge b-info" data-testid="ma-test-letter">Új levél a fejlesztőtől</span>}
      </span></Link>
      {!!(t.media?.videos.length || t.media?.image) && <ThreadVideo m={t.media} href={sheet} label={t.game} />}
      {!t.media?.videos.length && <NoVideo />}
      {t.overall && <div className="small" style={{ overflowWrap: 'anywhere' }}><b>{t.testers.join(', ')} szerint:</b> {t.overall.length > 260 ? `${t.overall.slice(0, 260).replace(/\s+\S*$/, '')}…` : t.overall}</div>}
      {t.status && <div className="small" data-testid="ma-test-status"><b>{t.newLetter ? 'Az új levél:' : 'A levelezés:'}</b> {t.status.text}<BriefMore s={t.status} /></div>}
      <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
        <Link className="btn ghost small" href={`/teszteles/${t.assignmentId}`}>Teszt részletei</Link>
        <Link className="btn ghost small" href={`/jatekok/${t.gameId}#megtudtuk`} data-testid="ma-test-game">Amit tudunk róla</Link>
        {t.threadId && <Link className="btn ghost small" href={`/levelek/${t.threadId}`}>Levelezés</Link>}
      </div>
      {t.blocked && <div className="small" data-testid="ma-test-blocked">{t.blocked}</div>}
      {!admin && <div className="tiny muted">A „Továbbvisszük” és a „Nem folytatjuk” döntést Admin hozza meg.</div>}
      {advance && t.missing.length > 0 && <details className="tiny" data-testid="ma-test-missing"><summary>Ami a döntéshez még hiányzik ({t.missing.length})</summary><ul style={{ margin: '4px 0 0 18px' }}>{t.missing.map((m) => <li key={m}>{m}</li>)}</ul></details>}
      <details className="small"><summary>Megjegyzés a levélhez (nem kötelező)</summary>
        <textarea style={{ minHeight: 60, width: '100%', marginTop: 6 }} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} aria-label="Megjegyzés a levélhez" data-testid="ma-test-note" /></details>
      {advance && <><button className="btn primary" disabled={busy} data-testid="ma-test-tovabb" onClick={advanceIt}>Továbbvisszük</button>
        <div className="tiny muted">„Kell” döntés, és felkerül az Asztalra. Utána jön az átfogó elemzés, és csak azután az időpont-egyeztetés.</div></>}
      <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
        <button className={`btn ${t.critical ? 'primary' : ''}`} disabled={busy} data-testid="ma-test-javitas" onClick={() => go('javitas', `Javítást kérünk: ${t.game}? A Claude megírja a levelet a hibákkal. A levél még nem megy ki.`)}>Javítást kérünk</button>
        <Link className="btn" href={`/teszteles/${t.assignmentId}#ujra`} data-testid="ma-test-ujra">↻ Teszt újra kiosztása</Link>
        {admin && <button className="btn" disabled={busy} data-testid="ma-test-nem" onClick={reject}>Nem folytatjuk</button>}
      </div>
      {err && <div className="alert bad small" role="alert" data-testid="ma-test-error">{err}</div>}
    </article>
    </Swipe>
  );
}
