import type { SkippedPeer } from './ps-data';
import type { Facts } from './publisher-score';

/** 4. rész – a 3 hasonló játék megjelenítéshez (levél oldala, játék adatlapja). A becsült eladás csak adminnak. */
export type SimilarView = {
  games: NonNullable<Facts['peers']>['used']; skipped: SkippedPeer[]; market: { chance: string; risk: string } | null;
  sales: { min: number; max: number; from: 'sajat' | 'feltetelezes'; perGame: { id: string; low: number; high: number }[] } | null;
};
export function similarView(f: Facts | null | undefined, admin: boolean): SimilarView | null {
  if (!f?.peers || (!f.peers.used?.length && !f.peers.skipped?.length)) return null;
  const r = f.own?.salesRatio;
  return { games: (f.peers.used ?? []).slice(0, 3),   // a régi (4. verziójú) pontban több is lehet
     skipped: f.peers.skipped ?? [], market: f.market ?? null, sales: admin && r && f.own?.peerSales?.length ? { ...r, perGame: f.own.peerSales } : null };
}
