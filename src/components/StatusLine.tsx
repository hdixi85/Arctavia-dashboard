import type { ThreadStatus } from '@/lib/thread-status';

/**
 * Az összefoglaló kibontható része – mindenhol ugyanaz (Dani 2026-12-28: „mindenhova ugyanaz az összefoglaló menjen röviden, majd ki lehetne bontogatni”).
 * Levélből készült szöveg: csak Admin / Csapattag oldalán jelenhet meg (a hívó oldal adja át, a tesztelő soha nem kapja meg).
 */
export function BriefMore({ s }: { s: Pick<ThreadStatus, 'more' | 'prepared'> }) {
  if (!s.more && !s.prepared) return null;
  return (
    <details data-testid="brief-more">
      <summary className="lnk small">Bővebben</summary>
      <div className="stack small" style={{ gap: 8, marginTop: 6, overflowWrap: 'anywhere' }}>
        {s.more && <div style={{ whiteSpace: 'pre-wrap' }} data-testid="brief-full">{s.more}</div>}
        {s.prepared && <div style={{ whiteSpace: 'pre-wrap' }} data-testid="brief-prepared"><b>Amit a Claude előkészített</b>{'\n'}{s.prepared}</div>}
      </div>
    </details>
  );
}

/** „Állás” – hol tart a levelezés egy mondatban, alatta a tények (Dani 2026-12-22). compact: a kártya maga is link, ott nem bontható ki. */
export function StatusLine({ s, compact = false }: { s: ThreadStatus; compact?: boolean }) {
  return (
    <div className="stack" style={{ gap: 2 }} data-testid="thread-status">
      <div className="small"><b>Állás:</b> {s.text}{s.stale && <span className="tiny muted"> (a legutóbbi levél még nincs benne)</span>}</div>
      <div className="tiny muted" data-testid="thread-facts">{s.facts}</div>
      {!compact && <BriefMore s={s} />}
    </div>
  );
}
