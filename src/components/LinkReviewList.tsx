import { requirePageUser } from '@/lib/auth';
import { hasArea } from '@/lib/permissions';
import { openLinkReviews } from '@/lib/project-links';
import { LinkReviewActions } from './LinkReviewActions';

/** Projektek / Asztalon: ingyenes levelezőcím miatt valószínűleg rossz projekthez került levelek (csak aki leveleket láthat). */
export async function LinkReviewList() {
  const u = await requirePageUser();
  if (!hasArea(u, 'levelek')) return null;
  const items = await openLinkReviews();
  if (!items.length) return null;
  return (
    <details className="card stack" style={{ gap: 8, marginBottom: 10 }} data-testid="link-review-list" open>
      <summary><b>⚠ {items.length} levél lehet rossz projektben</b></summary>
      <div className="tiny muted">Ezek a levelek ingyenes levelezőcím (pl. gmail.com) miatt kerülhettek tévesen egy projekthez. A hibát javítottuk; magától semmit nem választunk le – döntsd el egyenként.</div>
      {items.map((r) => <LinkReviewActions key={r.thread_id} threadId={r.thread_id} projectName={r.project_name} domain={r.domain} subject={r.subject} compact />)}
    </details>
  );
}
