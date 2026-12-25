import { NoVideo, ThreadVideo } from '@/components/ThreadVideo';
import type { TesterGame } from '@/lib/qa-game';

/** A játék bemutatása a tesztfeladat tetején – ugyanaz a kártya, mint a többi oldalon (videó / kép, műfaj, leírás). Levélből más nem látszik. */
export function GameIntro({ g }: { g: TesterGame }) {
  return (
    <div className="card stack" style={{ gap: 8, marginBottom: 12 }} data-testid="qa-game-intro">
      {(g.videos.length > 0 || g.image) && <ThreadVideo m={g} />}
      {!g.videos.length && <NoVideo />}
      {g.genre && <div className="tiny muted">{g.genre}</div>}
      {g.description && <div className="small" data-testid="qa-game-about" style={{ overflowWrap: 'anywhere' }}><b>A játékról:</b> {g.description}</div>}
    </div>
  );
}
