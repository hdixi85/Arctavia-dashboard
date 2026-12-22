import type { ThreadStatus } from '@/lib/thread-status';

/** „Állás” – hol tart a levelezés egy mondatban, alatta a tények (Dani 2026-12-22). */
export function StatusLine({ s }: { s: ThreadStatus }) {
  return (
    <div className="stack" style={{ gap: 2 }} data-testid="thread-status">
      <div className="small"><b>Állás:</b> {s.text}{s.stale && <span className="tiny muted"> (a legutóbbi levél még nincs benne)</span>}</div>
      <div className="tiny muted" data-testid="thread-facts">{s.facts}</div>
    </div>
  );
}
