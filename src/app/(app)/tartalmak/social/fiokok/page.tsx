import Link from 'next/link';
import { redirect } from 'next/navigation';
import { TopBar } from '@/components/TopBar';
import { hubTabs } from '@/components/HubTabs';
import { SocialAccounts } from '@/components/SocialAccounts';
import { requireArea } from '@/lib/auth';
import { q } from '@/lib/db';
import { canSendMail, hasArea, isAdmin } from '@/lib/permissions';
import { accountCaps, listAccounts, socialHasYoutubeKey } from '@/lib/social';
import { assignees } from '@/lib/tasks';

export const dynamic = 'force-dynamic';

/** Social Inbox → Fiókok: saját közösségi fiókok és amit az app velük ténylegesen tud (képesség-mátrix). Felvenni / AI-t engedélyezni csak admin. */
export default async function Page() {
  const u = await requireArea('jatekok');
  if (!canSendMail(u)) redirect('/tartalmak');
  const [accounts, people, games] = await Promise.all([
    listAccounts(), assignees(),
    q<{ id: string; name: string }>(`SELECT id, name FROM games WHERE merged_into IS NULL AND deleted_at IS NULL AND origin <> 'versenytars' ORDER BY name LIMIT 500`),
  ]);
  return (
    <>
      <TopBar title="Social Inbox – fiókok" back="/tartalmak/social" tabs={hubTabs('tartalmak', hasArea(u, 'projektek'), hasArea(u, 'teszteles'))} />
      <div className="stack" data-testid="social-accounts">
        <div className="row" style={{ gap: 6 }}><Link href="/tartalmak/social" className="chip2">← Social Inbox</Link></div>
        <SocialAccounts accounts={JSON.parse(JSON.stringify(accounts.map((a) => ({ ...a, caps: accountCaps(a) }))))} admin={isAdmin(u)} games={games}
          people={people.map((p) => ({ id: p.id, name: p.name }))} hasYoutubeKey={socialHasYoutubeKey()} />
      </div>
    </>
  );
}
