import Link from 'next/link';
import { notFound } from 'next/navigation';
import { TopBar } from '@/components/TopBar';
import { isListKind, type KpiKind, LIST_INFO, WEEK_KINDS, type WeekKind } from '@/lib/kpi-info';
import { kpiList } from '@/lib/overview';
import { weekList } from '@/lib/week-tiles';
import { fmtShort } from '@/lib/time';
import { DecisionCard } from '@/components/DecisionCard';
import { StatusLine } from '@/components/StatusLine';
import { NoVideo, ThreadVideo } from '@/components/ThreadVideo';
import { SwipeDecide } from '@/components/SwipeDecide';
import { requirePageUser } from '@/lib/auth';
import { newGameInfo, scoutAnalysingCount } from '@/lib/new-games';

export const dynamic = 'force-dynamic';

/** A „Ma” egy csempéje mögötti lista – ugyanaz a lekérdezés, mint a csempe száma. */
export default async function Page({ params, searchParams }: { params: Promise<{ kind: string }>; searchParams: Promise<{ masnal?: string }> }) {
  const { kind } = await params;
  if (!isListKind(kind)) notFound();
  const user = await requirePageUser();
  const others = kind === 'dontes' && (await searchParams).masnal === '1';
  const info = others ? { ...LIST_INFO.dontes, title: 'Másnál vár', explain: 'Ezek téma szerint más listájában vannak (Beállítások → Levelezés → „Ki mit kap?”). Ha sürgős, innen is megnyithatod és megválaszolhatod.' } : LIST_INFO[kind];
  // az első sor a levelezésből, a második (utolsó 7 nap) a felderítésből / creator-keresésből / posztnaplóból
  const rows = (WEEK_KINDS as string[]).includes(kind) ? await weekList(kind as WeekKind) : await kpiList(kind as KpiKind, user, { others });
  // új talált játék (Dani 2026-12-25): videó, állapot és húzásos döntés – dönteni csak Admin / Csapattag tud
  const games = kind === 'ujjatek' ? await newGameInfo(rows.map((r) => r.id)) : null;
  const analysing = games ? await scoutAnalysingCount() : 0;
  const canDecide = user?.role === 'admin' || user?.role === 'csapattag';
  return (
    <>
      <TopBar title={info.title} back="/ma" />
      <div className="stack" data-testid="kpi-list" data-kind={kind}>
        <div className="card small"><b data-testid="kpi-list-count">{rows.length}</b> db · <span className="muted">{info.explain}</span></div>
        {games && canDecide && rows.length > 0 && <div className="tiny muted" data-testid="swipe-hint">{user?.role === 'admin' ? 'Húzd jobbra: Érdekel, és a Claude megírja a megkereső levelet · balra: Nem érdekel. Visszavonható.' : 'Húzd jobbra: Érdekel · balra: Nem érdekel. Visszavonható.'}</div>}
        {games && rows.length > 1 && <div className="tiny muted" data-testid="best-first">A legígéretesebbek vannak elöl.</div>}
        {rows.length === 0 && <p className="empty">Most nincs ilyen.</p>}
        {rows.map((r) => {
          const key = `${r.type}-${r.id}`;
          const media = 'media' in r ? r.media ?? null : null;
          const ng = games?.get(r.id);
          if (ng) return (
            <SwipeDecide key={key} gameId={r.id} name={r.title} decision={ng.decision} enabled={canDecide && !ng.locked} letter={user?.role === 'admin'} buttons>
              <article className="card small stack" style={{ gap: 8 }} data-testid="kpi-row">
                <div className="rbox">
                  {ng.media ? <ThreadVideo m={ng.media} /> : <div className="tvid" />}
                  <span className={`rstate ${ng.state.kind}`} data-testid="release-state">{ng.state.label}</span>
                </div>
                <Link href={r.href} className="dlink stack" style={{ gap: 2 }}>
                  <div className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
                    <b className="ellipsis" style={{ flex: 1 }}>{r.title}</b>
                    {r.at && <span className="tiny muted" style={{ whiteSpace: 'nowrap' }}>{fmtShort(r.at)}</span>}
                  </div>
                  <div className="tiny muted">{r.sub}</div>
                  {ng.score !== null && <div className="tiny" data-testid="row-ps"><b>Publisher Score (várható):</b> {ng.score}/100</div>}
                  {/* az év végi / év eleji dátum a SideQuestnél sokszor csak helykitöltő */}
                  {ng.release.startsWith('Hamarosan ·') && !/-(12-31|01-01) /.test(ng.release) && <div className="tiny muted" data-testid="release-date">{ng.release}</div>}
                  {canDecide && <div className="tiny muted" data-testid="row-studio">Stúdió mérete: {ng.studio}</div>}
                  {ng.decision === 'erdekel' && <div className="tiny"><span className="badge b-ok" data-testid="row-decision">Érdekel</span></div>}
                  {ng.noVideo && <NoVideo />}
                </Link>
              </article>
            </SwipeDecide>
          );
          const noVideo = 'noVideo' in r && !!r.noVideo;
          const status = 'status' in r ? r.status : undefined;
          if (r.decision) return <DecisionCard key={key} owner={r.owner} d={r.decision} title={r.title} sub={r.sub} at={r.at ? fmtShort(r.at) : null} unread={r.unread} href={r.href} media={media} noVideo={noVideo} status={status} />;
          const body = (
            <>
              <div className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
                {r.unread && <span className="odot" style={{ background: 'var(--fg)' }} aria-label="olvasatlan" title="olvasatlan" />}
                <b className="ellipsis" style={{ flex: 1 }}>{r.title}</b>
                {r.at && <span className="tiny muted" style={{ whiteSpace: 'nowrap' }}>{fmtShort(r.at)}</span>}
              </div>
              {r.sub && <div className="tiny muted">{r.type === 'dontes' ? `Döntés: ${r.sub}` : r.sub}</div>}
              {'owner' in r && r.owner && <div className="tiny"><span className="badge b-info" data-testid="row-owner">Nála vár: {r.owner}</span></div>}
              {status && <StatusLine s={status} compact />}
              {noVideo && <NoVideo />}
            </>
          );
          // videóval a kártya nem lehet egyetlen link (a lejátszó gombjai a levélre vinnének)
          return media ? (
            <article key={key} className="card small stack" style={{ gap: 6 }} data-testid="kpi-row">
              <Link href={r.href} className="dlink stack" style={{ gap: 2 }}>{body}</Link>
              <ThreadVideo m={media} />
            </article>
          ) : (
            <Link key={key} href={r.href} className={`card small dlink${kind === 'negativ' ? ' neg' : ''}`} data-testid="kpi-row">{body}</Link>
          );
        })}
        {analysing > 0 && <Link className="lnk small" href="/jatekok?nezet=uj&dontes=elemzes" data-testid="new-games-analysing">Még elemzés alatt: {analysing} játék ›</Link>}
      </div>
    </>
  );
}
