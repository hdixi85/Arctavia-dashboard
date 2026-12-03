import { TopBar } from '@/components/TopBar';
import { listDatabase } from '@/lib/influencers/database';
import { youtubeKey } from '@/lib/creators/youtube';
import { twitchConfigured } from '@/lib/creators/twitch';
import { DatabaseView } from './DatabaseView';

export const dynamic = 'force-dynamic';
type SP = { ch?: string; hw?: string; sort?: string; q?: string };
/** Influencer-adatbázis: minden keresés és betöltés egy listában, piac-címkékkel, ingyenes frissítéssel. */
export default async function Page({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const d = await listDatabase({ channel: sp.ch, hardware: sp.hw, sort: sp.sort, q: sp.q });
  return (<><TopBar title="Influencer-adatbázis" back="/kreatorok/kereses" /><DatabaseView d={JSON.parse(JSON.stringify(d))} sp={sp} keys={{ youtube: !!youtubeKey(), twitch: twitchConfigured() }} /></>);
}
