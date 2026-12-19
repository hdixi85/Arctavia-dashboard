import Link from 'next/link';
import { TopBar } from '@/components/TopBar';
import { hubTabs } from '@/components/HubTabs';
import { SocialItems, SocialManualAdd, SocialSyncButton } from '@/components/SocialInbox';
import { requireArea } from '@/lib/auth';
import { q } from '@/lib/db';
import { canSendMail, hasArea } from '@/lib/permissions';
import { listAccounts, listItems, PLATFORMS, PLATFORM_LABEL, PRIORITIES, PRIORITY_LABEL, socialCounts, STATUSES, STATUS_LABEL, type SocialPlatform, type SocialPriority, type SocialStatus } from '@/lib/social';
import { assignees } from '@/lib/tasks';
import { redirect } from 'next/navigation';

export const dynamic = 'force-dynamic';

type SP = { allapot?: string; platform?: string; prio?: string };
/** Social Inbox (V1.8 14.3): a saját fiókjaink kommentjei / üzenetei, a Claude prioritása és válaszjavaslata. Az app semmit nem küld – kézi átadás. Admin és Csapattag. */
export default async function Page({ searchParams }: { searchParams: Promise<SP> }) {
  const u = await requireArea('jatekok');
  if (!canSendMail(u)) redirect('/tartalmak');
  const sp = await searchParams;
  const status = sp.allapot === 'jovahagyasra' || (STATUSES as readonly string[]).includes(sp.allapot ?? '') ? (sp.allapot as SocialStatus | 'jovahagyasra') : 'nyitott';
  const platform = (PLATFORMS as readonly string[]).includes(sp.platform ?? '') ? (sp.platform as SocialPlatform) : null;
  const prio = (PRIORITIES as readonly string[]).includes(sp.prio ?? '') ? (sp.prio as SocialPriority) : null;
  const [items, counts, accounts, people, games] = await Promise.all([
    listItems({ status, platform, priority: prio }), socialCounts(), listAccounts(), assignees(),
    q<{ id: string; name: string }>(`SELECT id, name FROM games WHERE merged_into IS NULL AND deleted_at IS NULL AND origin <> 'versenytars' ORDER BY name LIMIT 500`),
  ]);
  const link = (o: Partial<SP>) => {
    const p = new URLSearchParams();
    const m = { allapot: status, platform: platform ?? undefined, prio: prio ?? undefined, ...o };
    for (const [k, v] of Object.entries(m)) if (v && !(k === 'allapot' && v === 'nyitott')) p.set(k, v);
    const s = p.toString();
    return `/tartalmak/social${s ? `?${s}` : ''}`;
  };
  // számlálók a leírás szerint (14.3): új, válaszra vár, jóváhagyásra vár (van kész válaszjavaslat), sürgős, elküldve
  const tiles: { k: SocialStatus | 'nyitott' | 'jovahagyasra'; l: string; n: number; prio?: SocialPriority }[] = [
    { k: 'uj', l: 'Új', n: counts.uj }, { k: 'valaszra_var', l: 'Válaszra vár', n: counts.valaszra_var }, { k: 'jovahagyasra', l: 'Jóváhagyásra vár', n: counts.jovahagyasra },
    { k: 'nyitott', l: 'Sürgős', n: counts.surgos, prio: 'surgos' }, { k: 'elkuldve_kezzel', l: 'Elküldve', n: counts.elkuldve },
  ];
  return (
    <>
      <TopBar title="Social Inbox" tabs={hubTabs('tartalmak', hasArea(u, 'projektek'), hasArea(u, 'teszteles'))} />
      <div className="stack" data-testid="social">
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <Link href="/tartalmak" className="chip2">Lista</Link>
          <Link href="/tartalmak/kimutatas" className="chip2">📊 Kimutatás</Link>
          <span className="chip2 on" data-testid="social-tab">💬 Social Inbox</span>
          <Link href="/tartalmak/social/fiokok" className="chip2" data-testid="social-accounts-link">Fiókok ({accounts.length})</Link>
        </div>
        <div className="tiles" style={{ display: 'grid', gridTemplateColumns: 'repeat(5, minmax(0, 1fr))', gap: 6 }} data-testid="social-tiles">
          {tiles.map((t) => (
            <Link key={t.l} href={link({ allapot: t.k, prio: t.prio })} className="card" style={{ padding: '6px 2px', textAlign: 'center', minWidth: 0 }} data-testid={`social-tile-${t.prio ?? t.k}`}>
              <div style={{ fontSize: 18, fontWeight: 700, color: t.prio === 'surgos' && t.n > 0 ? 'var(--bad)' : undefined }}>{t.n}</div><div className="tiny muted" style={{ lineHeight: 1.15, overflowWrap: 'anywhere' }}>{t.l}</div>
            </Link>))}
        </div>
        {counts.ai_var > 0 && <div className="tiny muted" data-testid="social-ai-count">{counts.ai_var} tétel vár a Claude-ra (a következő ütemezett futásban nézi át).</div>}
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }} data-testid="social-filters">
          {(['nyitott', 'jovahagyasra', ...STATUSES] as const).map((s) => <Link key={s} href={link({ allapot: s })} className={`chip2${status === s ? ' on' : ''}`}>{s === 'nyitott' ? 'Nyitott' : s === 'jovahagyasra' ? 'Jóváhagyásra vár' : STATUS_LABEL[s]}</Link>)}
        </div>
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <Link href={link({ platform: undefined })} className={`chip2${!platform ? ' on' : ''}`}>Minden platform</Link>
          {PLATFORMS.filter((p) => accounts.some((a) => a.platform === p)).map((p) => <Link key={p} href={link({ platform: p })} className={`chip2${platform === p ? ' on' : ''}`}>{PLATFORM_LABEL[p]}</Link>)}
          {prio && <Link href={link({ prio: undefined })} className="chip2 on">{PRIORITY_LABEL[prio]} ✕</Link>}
        </div>
        <SocialItems items={JSON.parse(JSON.stringify(items))} assignees={people.map((p) => ({ id: p.id, name: p.name }))} />
        <SocialManualAdd accounts={accounts.filter((a) => a.active).map((a) => ({ id: a.id, name: a.name, platform: a.platform, game_ids: a.game_ids }))} games={games} />
        {accounts.some((a) => a.platform === 'youtube' && a.external_id && a.active) && <SocialSyncButton />}
        <p className="tiny muted" style={{ margin: 0 }}>Az app egyik platformra sem küld és nem posztol. A választ kimásolod, elküldöd a platformon, majd „Elküldtem kézzel” – ez a mi feljegyzésünk, nem a platform igazolása.
          A YouTube-ról letöltött kommenteket az app 30 nap után törli (YouTube API-szabályzat).</p>
      </div>
    </>
  );
}
