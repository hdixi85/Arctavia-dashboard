'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { LeadSwipe } from './LeadSwipe';
import { SwipeDecide } from './SwipeDecide';
import { NoVideo, ThreadVideo } from './ThreadVideo';
import { openFold } from './Fold';
import { PATH_LABEL, stageHref, WHO_LABEL, type PathStage } from '@/lib/game-path-shared';
import type { PathItem } from '@/lib/game-path';
import type { TesterGame } from '@/lib/qa-game';

/**
 * A játék oldalának teteje (Dani 2026-12-30: „nem tudom, mit kell csinálnom”): hol tart az öt szakaszból, mi a következő lépés, és a gomb hozzá.
 * Az Új játéknál itt lehet dönteni (ugyanaz a döntés, mint a húzás); a kész teszt gombjait a Ma oldal kártyája adja (children).
 */
export function GamePath({ item, rejected, stages, media, admin, staff, children }: { item: PathItem | null; rejected: boolean; stages: PathStage[]; /** undefined: nem láthatja (levélből is jöhet) */ media: TesterGame | null | undefined; admin: boolean; staff: boolean; children?: React.ReactNode }) {
  const router = useRouter();
  if (!item) return rejected ? <div className="card small" data-testid="path-rejected"><b>Ezt a játékot elutasítottuk.</b> Ha mégis érdekel, az <Link className="lnk" href="/jatekok?s=elutasitott">Elutasított játékok</Link> között visszaveheted.</div> : null;
  const at = stages.indexOf(item.stage), s = item.step, hash = s.href?.startsWith('#') ? s.href.slice(1) : null;
  const box = (
    <div className={`card stack pathnext ${s.who === 'te' ? 'mine' : ''}`} style={{ gap: 8 }} data-testid="path-next" data-who={s.who}>
      <div className="tiny muted">{s.who === 'te' ? 'Következő lépés – rád vár' : `Most nincs teendőd · ${WHO_LABEL[s.who]}`}</div>
      <b>{s.text}</b>
      {!children && s.button && s.href && (hash ? <button type="button" className={`btn ${s.who === 'te' ? 'primary' : ''}`} onClick={() => { location.hash = hash; openFold(hash); }} data-testid="path-go">{s.button}</button>
        : <Link className={`btn ${s.who === 'te' ? 'primary' : ''}`} href={s.href} data-testid="path-go">{s.button}</Link>)}
    </div>
  );
  return (
    <div className="stack" data-testid="game-path" data-stage={item.stage}>
      <ol className="pathsteps" aria-label="Hol tart a játék">
        {stages.map((x, i) => <li key={x} className={i < at ? 'done' : i === at ? 'now' : ''} aria-current={i === at ? 'step' : undefined}><Link href={stageHref(x)}>{PATH_LABEL[x]}</Link></li>)}
      </ol>
      {!children && media !== undefined && (media?.videos.length ? <ThreadVideo m={media} href={`/jatekok/${item.id}#g-tartalom`} label={item.name} /> : <NoVideo />)}
      {item.stage !== 'uj' ? box
        : item.found ? <SwipeDecide gameId={item.id} name={item.name} decision={null} enabled={staff} letter={admin} buttons>{box}</SwipeDecide>
          : item.threadId ? <LeadSwipe threadId={item.threadId} name={item.name} enabled={admin} onChange={() => router.refresh()}>{box}</LeadSwipe> : box}
      {children}
    </div>
  );
}
