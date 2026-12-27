import { notFound } from 'next/navigation';
import { TopBar } from '@/components/TopBar';
import { currentUser } from '@/lib/auth';
import { q } from '@/lib/db';
import { searchDetail } from '@/lib/influencers';
import { okStates } from '@/lib/outreach-requests';
import { canSendMail } from '@/lib/permissions';
import { ResultsView } from './ResultsView';

export const dynamic = 'force-dynamic';
/** Egy influencer-keresés rangsorolt találatai csatornánként; futás közben frissül. A találatnál „OK – felvesz és megkeres”. */
export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ch?: string; sort?: string }> }) {
  const { id } = await params;
  const sp = await searchParams;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const d = await searchDetail(id, { channel: sp.ch, sort: sp.sort });
  if (!d) notFound();
  const [user, games, states] = await Promise.all([currentUser(),
    q<{ id: string; name: string }>(`SELECT id, name FROM games WHERE (merged_into IS NULL AND deleted_at IS NULL AND stage <> 'felderitve' AND origin <> 'versenytars') OR id = $1 ORDER BY updated_at DESC LIMIT 101`, [d.search.game_id ?? null]),
    okStates(d.rows.map((r) => r.id))]);
  return (<><TopBar title="Talált creatorok" back="/kreatorok/kereses" /><ResultsView d={JSON.parse(JSON.stringify(d))} sp={sp} games={games} okStates={states} canOk={!!user && canSendMail(user)} /></>);
}
