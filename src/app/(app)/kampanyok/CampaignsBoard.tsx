import Link from 'next/link';

const BRAND: Record<string, string> = { arctavia: 'Arctavia', xreal: 'XREAL Games' };

/** Régi kampányok – csak olvasható (Dani 2026-12-25: „a Kampányok megszűnhet külön oldalként”); az új munka a Heti marketingcsomagban készül. */
export function CampaignsBoard({ campaigns }: { campaigns: { id: string; name: string; status: string; brand: string; game_name: string; contents: number; approved: number }[] }) {
  return (
    <div className="stack" data-testid="campaigns">
      <div className="card small">Ezek a korábbi kampányok, már csak olvashatók. Az új posztterv a <Link className="lnk" href="/marketing">Heti marketingcsomagban</Link> készül.</div>
      {campaigns.map((c) => <Link key={c.id} href={`/kampanyok/${c.id}`} className="card small dlink" data-testid="campaign-card"><b>{c.name}</b><div className="tiny muted">{c.status} · {BRAND[c.brand]} · tartalom: {c.contents} csatorna, ebből {c.approved} jóváhagyva</div></Link>)}
      {campaigns.length === 0 && <p className="empty">Nincs régi kampány.</p>}
    </div>
  );
}
