import { notFound } from 'next/navigation';
import { TopBar } from '@/components/TopBar';
import { requirePageUser } from '@/lib/auth';
import { isQaManager } from '@/lib/permissions';
import { assignmentView, DIMENSIONS, listKeys } from '@/lib/qa';
import { budapestDay } from '@/lib/time';
import { listFiles } from '@/lib/qa-files';
import { AssignmentDetail } from './AssignmentDetail';
import { QaFiles } from './QaFiles';
import { QaSummaryCard } from '@/components/QaSummaryCard';
import { latestQaFeedback, latestQaSummary } from '@/lib/qa-feedback';
import { canSendMail } from '@/lib/permissions';

export const dynamic = 'force-dynamic';

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const u = await requirePageUser();
  const v = await assignmentView(id, u);
  if (!v) notFound();   // más tesztelő feladata: nem létezőként kezeljük
  const files = (await listFiles(id, u)) ?? [];
  // a tesztek Claude-összefoglalója és a fejlesztői visszajelzés állapota – csak Admin / Csapattag
  const [qs, qf] = isQaManager(u) ? await Promise.all([latestQaSummary(v.gameId), latestQaFeedback(v.gameId)]) : [null, null];
  const freeKeys = isQaManager(u) ? (await listKeys(u, v.gameId)).filter((k) => k.status === 'szabad' && !k.expired) : [];
  return (
    <>
      <TopBar title={v.gameName} back="/teszteles" />
      <AssignmentDetail v={JSON.parse(JSON.stringify(v))} dims={DIMENSIONS.map((d) => ({ key: d.key, label: d.label }))} today={budapestDay(new Date())}
        freeKeys={freeKeys.map((k) => ({ id: k.id, label: `${k.hint} · ${k.platform}${k.build ? ` · ${k.build}` : ''}${k.expires_on ? ` · lejár: ${k.expires_on}` : ''}` }))} />
      <div style={{ marginTop: 12 }}>
        <QaFiles assignmentId={v.id} files={JSON.parse(JSON.stringify(files))} canEdit={v.mine && (v.status === 'assigned' || v.status === 'in_progress')} />
      </div>
      {isQaManager(u) && (qs || qf) && <div style={{ marginTop: 12 }}><QaSummaryCard s={JSON.parse(JSON.stringify(qs))} fb={JSON.parse(JSON.stringify(qf))} canMail={canSendMail(u)} /></div>}
    </>
  );
}
