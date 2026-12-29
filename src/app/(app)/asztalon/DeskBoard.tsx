'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/components/api';
import { fmtHuf } from '@/lib/finance';
import { DECISION_COLOR, RISK_COLOR, RISK_LABEL } from '@/lib/labels';
import { fmtDate } from '@/lib/time';
import type { DeskNext } from '@/lib/desk-tidy';
import type { DeskItem } from '@/lib/projects';

export function DeskBoard({ items, canReorder, next = {} }: { items: DeskItem[]; canReorder: boolean; /** a következő lépés projektenként */ next?: Record<string, DeskNext> }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const move = async (id: string, dir: 'fel' | 'le') => {
    setBusy(true); setErr('');
    const r = await api<{ error?: string }>(`/api/projects/${id}/action`, 'POST', { type: 'rank', dir, order: items.map((x) => x.id) });
    setBusy(false);
    if (!r.ok) setErr(r.data?.error ?? 'Nem sikerült átrendezni.');
    router.refresh();
  };
  return (
    <div className="stack">
      {canReorder && <p className="tiny muted" style={{ margin: 0 }}>Sorrend: a kézzel rendezett elemek elöl, a többit a pontszám rendezi. A pontszám súlyai a Beállításokban módosíthatók.</p>}
      {err && <div className="alert bad" role="alert">{err}</div>}
      {!items.length && <div className="empty">Nincs elem.</div>}
      {items.map((p, i) => {
        const alap = p.finance?.scenarios.alap;
        return (
          <div key={p.id} className="card pcard" data-testid="desk-card">
            <div className="row">
              <span className="bold tiny muted">#{i + 1}</span>
              <Link href={`/asztalon/${p.id}`} className="title" style={{ flex: 1 }}>{p.name}</Link>
              {p.rank && <span className="badge" title="Pontszám (0–100)" data-testid="score">{p.rank.score} pont</span>}
            </div>
            {(next[p.id] || p.next_step) && <div className="small" data-testid="desk-next"><b>Következő lépés:</b> {next[p.id] ? <Link href={next[p.id].href}>{next[p.id].text} ›</Link> : p.next_step}</div>}
            <div className="small muted">{p.partner || '—'}{p.genre ? ` · ${p.genre}` : ''}{p.platforms?.length ? ` · ${p.platforms.join(', ')}` : ''}</div>
            <div className="row">
              {p.rank && <span className="badge" style={{ color: DECISION_COLOR[p.rank.decision] }} data-testid="decision-badge">{p.rank.decision}</span>}
              {p.finance && <span className="badge" style={{ color: RISK_COLOR[p.finance.risk.level] }}>{RISK_LABEL[p.finance.risk.level]}</span>}
              {!p.finance && <span className="badge" style={{ color: 'var(--warn)' }}>Nincs pénzügyi elemzés</span>}
              {p.deal_health === 'romlik' && <span className="badge" style={{ color: 'var(--warn)' }} data-testid="deal-badge">⚠ Romló deal</span>}
              {p.auto_created && <span className="badge" style={{ color: 'var(--muted)' }}>Az app tette ide</span>}
            </div>
            {p.rank && <div className="small">{p.rank.mainReason}</div>}
            {p.finance && (
              <dl className="kv small">
                <dt>Várható Arctavia-bevétel</dt><dd>{alap ? fmtHuf(alap.arctaviaTotalHuf) : 'Adat hiányzik'}</dd>
                <dt>Minimum díj</dt><dd>{p.finance.minFee.recommendedHuf !== null ? fmtHuf(p.finance.minFee.recommendedHuf) : 'Adat hiányzik'}</dd>
              </dl>
            )}
            {p.finance?.risk.reasons[0] && <div className="small"><span className="muted">Fő kockázat:</span> {p.finance.risk.reasons[0]}</div>}
            <div className="row tiny muted" style={{ flexWrap: 'nowrap' }}>
              {p.financeAt && <span className={p.stale ? 'late' : ''} data-testid={p.stale ? 'stale' : undefined}>Elemzés: {fmtDate(p.financeAt)}{p.stale ? ' – elavult' : ''}</span>}
              <span className="spacer" />
              {canReorder && <>
                <button className="btn small ghost" disabled={busy || i === 0} aria-label={`${p.name} feljebb`} onClick={() => move(p.id, 'fel')}>↑</button>
                <button className="btn small ghost" disabled={busy || i === items.length - 1} aria-label={`${p.name} lejjebb`} onClick={() => move(p.id, 'le')}>↓</button>
              </>}
            </div>
          </div>
        );
      })}
    </div>
  );
}
