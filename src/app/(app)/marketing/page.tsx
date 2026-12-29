import Link from 'next/link';
import { TopBar } from '@/components/TopBar';
import { mktTabs } from '@/components/HubTabs';
import { MarketingAdd, MarketingStart } from '@/components/MarketingPlan';
import { requireArea } from '@/lib/auth';
import { q } from '@/lib/db';
import { CHANNEL_LABEL, marketingOverview, PROFILE_STATUS_LABEL } from '@/lib/marketing-plan';
import { hasArea, isAdmin } from '@/lib/permissions';
import { fmtDateTime } from '@/lib/time';

export const dynamic = 'force-dynamic';

const STATE: Record<string, string> = { megjelent: 'Megjelent', hamarosan: 'Készül' };
/** Heti marketingcsomag (V1.8 12.): játékonként mi a teendő. Ember hagyja jóvá; magától csak ember által jóváhagyott YouTube-videó mehet ki, ahol bekapcsolták. Admin és Csapattag. */
export default async function Page() {
  const u = await requireArea('levelek');
  const [rows, old, games] = await Promise.all([marketingOverview(), q<{ n: number }>(`SELECT count(*)::int AS n FROM campaigns`),
    isAdmin(u) ? q<{ id: string; name: string }>(`SELECT g.id, g.name FROM games g WHERE g.merged_into IS NULL AND g.deleted_at IS NULL AND g.origin <> 'versenytars' AND NOT EXISTS (SELECT 1 FROM marketing_profiles p WHERE p.game_id = g.id) ORDER BY g.name LIMIT 500`) : []]);
  return (
    <>
      <TopBar title="Heti csomag" tabs={mktTabs(u, 'csomag')} />
      <div className="stack" data-testid="marketing">
        {rows.length === 0 && <div className="card muted" data-testid="mk-empty">Még nincs játék a marketingben.{isAdmin(u) ? ' Vedd fel lent az elsőt.' : ''}</div>}
        {rows.map((r) => (
          <div key={r.gameId} className="card stack" style={{ gap: 8 }} data-testid="mk-game" data-started={r.started}>
            <Link href={`/marketing/${r.gameId}`} className="stack" style={{ textDecoration: 'none', color: 'inherit', gap: 6 }} data-testid="mk-game-open">
              <div className="row"><b>{r.name}</b><span className="spacer" /><span className={`badge ${r.status === 'aktiv' ? 'b-ok' : r.started ? 'b-warn' : ''}`}>{r.started ? PROFILE_STATUS_LABEL[r.status] : 'Nem indult'}</span></div>
              {(r.platforms.length > 0 || STATE[r.state]) && <div className="tiny muted" data-testid="mk-game-where">{[STATE[r.state], r.platforms.join(', ')].filter(Boolean).join(' · ')}</div>}
              {r.started && <div className="row small" style={{ gap: 10 }}>
                {r.due > 0 && <span className="b-bad"><b>{r.due}</b> posztot most ki kell tenni</span>}
                {r.waiting > 0 && <span className="b-warn"><b>{r.waiting}</b> poszt jóváhagyásra vár</span>}
                {r.writing > 0 && <span className="muted">a Claude dolgozik rajta</span>}
                {r.missed > 0 && <span className="muted">{r.missed} elmaradt a héten</span>}
                {!r.due && !r.waiting && !r.writing && <span className="muted">{r.status === 'aktiv' ? 'nincs teendő' : 'nézd át a profilt, és aktiváld'}</span>}
              </div>}
              {r.missing.length > 0 && <div className="tiny muted" data-testid="mk-game-missing">Az első csomaghoz még kell: {r.missing.join(', ')}.</div>}
              {r.nextAt && r.nextChannel && <div className="tiny muted">Következő: {CHANNEL_LABEL[r.nextChannel]}, {fmtDateTime(r.nextAt)}</div>}
              {r.owner && <div className="tiny muted">Felelős: {r.owner}</div>}
            </Link>
            {!r.started && isAdmin(u) && <MarketingStart gameId={r.gameId} />}
          </div>))}
        {isAdmin(u) && <MarketingAdd games={games} />}
        {old[0].n > 0 && <Link className="lnk small" href="/kampanyok" data-testid="mk-old-campaigns">Régi kampányok ({old[0].n}) ›</Link>}
        <p className="tiny muted" style={{ margin: 0 }}>Az app egyik platformra sem posztol. A heti csomagot a Claude írja, te hagyod jóvá, és a jóváhagyott posztot te teszed ki.</p>
      </div>
    </>
  );
}
