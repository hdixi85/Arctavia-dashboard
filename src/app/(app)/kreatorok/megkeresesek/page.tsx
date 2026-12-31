import { TopBar } from '@/components/TopBar';
import { mktTabs, creatorSubs } from '@/components/HubTabs';
import { q } from '@/lib/db';
import { listOutreach, outreachStats } from '@/lib/outreach';
import { openRequestCount } from '@/lib/outreach-requests';
import { outreachAuto } from '@/lib/outreach-auto';
import { TODO_STATUS } from '@/lib/outreach-goals';
import { getSendConfig } from '@/lib/settings';
import { requireArea } from '@/lib/auth';
import { canSendMail } from '@/lib/permissions';
import { OutreachBoard } from './OutreachBoard';

export const dynamic = 'force-dynamic';
const ALLOWED = ['teendo', 'piszkozat', 'jovahagyva', 'sorban', 'elkuldve', 'valaszolt', 'gond', 'kezi_atvetel'];

/** Megkeresések: piszkozat → jóváhagyás → küldés (e-mail: sorban, napi limittel; más csatorna: kézzel) → válasz. */
export default async function Page({ searchParams }: { searchParams: Promise<{ s?: string }> }) {
  const u = await requireArea('kreatorok');
  const sp = await searchParams;
  const s = ALLOWED.includes(sp.s ?? '') ? sp.s! : '';
  const [all, stats, cfg, games, writing, auto] = await Promise.all([listOutreach(s && s !== 'gond' && s !== 'teendo' ? { status: s } : {}), outreachStats(), getSendConfig(),
    q<{ id: string; name: string }>(`SELECT id, name FROM games WHERE merged_into IS NULL AND deleted_at IS NULL ORDER BY updated_at DESC LIMIT 100`), openRequestCount(), outreachAuto()]);
  const items = s === 'teendo' ? all.filter((d) => TODO_STATUS.includes(d.status) && !d.auto_send_at) : s === 'gond' ? all.filter((d) => d.status === 'sikertelen' || d.status === 'ellenorizendo' || d.status === 'visszapattant') : all;
  return (
    <>
      <TopBar title="Creatorok" tabs={mktTabs(u, 'creatorok')} subs={creatorSubs('megkeresesek')} />
      <OutreachBoard items={JSON.parse(JSON.stringify(items))} games={games} stats={JSON.parse(JSON.stringify(stats))} from={cfg.fromAddress} filter={s} writing={writing} canSend={canSendMail(u)} auto={auto} admin={u.role === 'admin'} />
    </>
  );
}
