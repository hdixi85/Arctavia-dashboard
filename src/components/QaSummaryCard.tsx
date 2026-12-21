import Link from 'next/link';
import { FEEDBACK_BLOCK_LABEL, type QaFeedbackStatus, type QaSummaryView } from '@/lib/qa-feedback';

/**
 * A játéktesztek Claude-összefoglalója és a fejlesztőnek szóló visszajelzés állapota (QA 2. rész) – csak Admin / Csapattag.
 * A megállapítások mellett a tesztelő szó szerinti idézete áll (az app ellenőrizte); a tesztelők pontjai nem változnak.
 */
export function QaSummaryCard({ s, fb, canMail }: { s: QaSummaryView | null; fb: QaFeedbackStatus | null; canMail: boolean }) {
  if (!s && !fb) return null;
  return (
    <div className="stack" style={{ gap: 6 }} data-testid="qa-summary">
      <div className="section-title">A tesztek összefoglalója</div>
      <div className="card stack" style={{ gap: 8 }}>
        {s ? (
          <>
            {!s.current && <div className="tiny muted" data-testid="qa-summary-old">Azóta új értékelés jött – a friss összefoglalót a Claude a következő futásban írja meg.</div>}
            {(s.critical > 0 || s.divergent) && (
              <div className="row small" style={{ gap: 6, flexWrap: 'wrap' }}>
                {s.critical > 0 && <span className="badge b-bad" data-testid="qa-summary-critical">⚠ Kritikus hibát jeleztek</span>}
                {s.divergent && <span className="badge b-warn" data-testid="qa-summary-divergent">A tesztelők véleménye erősen eltér</span>}
              </div>
            )}
            <div className="small" style={{ whiteSpace: 'pre-wrap' }} data-testid="qa-summary-text">{s.summary}</div>
            {s.findings.length > 0 && (
              <ul className="small" style={{ margin: 0, paddingLeft: 18 }}>
                {s.findings.map((f, i) => <li key={i} data-testid="qa-summary-finding">{f.text} <span className="tiny muted">„{f.quote}”</span></li>)}
              </ul>
            )}
            {s.contradictions.length > 0 && (
              <div className="stack" style={{ gap: 4 }}>
                <div className="tiny muted">Ellentmondások a tesztelők között:</div>
                {s.contradictions.map((c, i) => (
                  <div key={i} className="small" data-testid="qa-summary-contra">{c.text} <span className="tiny muted">{c.quotes.map((x) => `„${x.quote}”`).join(' – ')}</span></div>
                ))}
              </div>
            )}
            <div className="tiny muted">A Claude írta a tesztelők szövegéből; a megállapítások mellett a szó szerinti idézet (az app ellenőrizte). A tesztelők pontjai nem változtak.
              {s.dropped > 0 ? ` ${s.dropped} megállapítás kimaradt, mert az idézete nem volt meg.` : ''}</div>
          </>
        ) : <div className="tiny muted">Az összefoglalót a Claude a következő futásban írja meg.</div>}
        {fb && (
          <div className="stack" style={{ gap: 4, borderTop: '1px solid var(--line)', paddingTop: 8 }} data-testid="qa-feedback">
            <div className="small">
              <b>Visszajelzés a fejlesztőnek:</b> {fb.verdict === 'folytatjuk' ? 'folytatjuk + következő lépés' : 'most nem folytatjuk'}
              {' · '}{fb.status === 'kesz' ? 'kész – a tesztek óta írtunk a fejlesztőnek' : !fb.threadOpen ? 'a levelezés későbbre téve / lezárva – te döntesz' : fb.blocks.length ? 'te döntesz' : 'a Claude megírja'}
            </div>
            {fb.status === 'var' && fb.blocks.length > 0 && (
              <div className="tiny" data-testid="qa-feedback-blocks">Nem megy ki magától, mert {fb.blocks.map((b) => FEEDBACK_BLOCK_LABEL[b]).join('; ')}.</div>
            )}
            {canMail && <Link className="lnk tiny" href={`/levelek/${fb.threadId}`}>Levelezés megnyitása ›</Link>}
          </div>
        )}
      </div>
    </div>
  );
}
