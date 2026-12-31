import Link from 'next/link';
import { TopBar } from './TopBar';
import { Deck, DroppedList } from './Deck';
import { canSendMail, hasArea, type Who } from '@/lib/permissions';
import { creatorCards, droppedCreatorRows, droppedGames, gameDeck } from '@/lib/deck';
import { q } from '@/lib/db';

const plain = <T,>(x: T): T => JSON.parse(JSON.stringify(x));

/** Húzogatós válogatás (Dani 2026-12-31) – a Játékok és a Creatorok közös képernyője; ?lista=eldobott: amit eldobtunk. */
export async function DeckPage({ what, dropped, u }: { what: 'jatekok' | 'creatorok'; dropped: boolean; u: Who & { id: string } }) {
  if (!canSendMail(u)) return (<><TopBar title="Válogatás" back={what === 'jatekok' ? '/jatekok/szakaszok' : '/kreatorok'} /><div className="card small">Válogatni csak Admin és Csapattag tud.</div></>);
  const games = what === 'jatekok', q0 = dropped ? '?lista=eldobott' : '';
  const seg = (
    <nav className="deckseg" aria-label="Mit válogatsz">
      {hasArea(u, 'jatekok') && <Link href={`/jatekok/valogatas${q0}`} aria-current={games ? 'page' : undefined} data-testid="deck-games">Játékok</Link>}
      {hasArea(u, 'kreatorok') && <Link href={`/kreatorok/valogatas${q0}`} aria-current={games ? undefined : 'page'} data-testid="deck-creators">Creatorok</Link>}
    </nav>
  );
  // creatornál: melyik játékhoz keressük meg – elöl a saját, elindított marketingű játékok
  const options = games ? [] : (await q<{ id: string; name: string; own: boolean }>(`SELECT g.id, g.name, p.game_id IS NOT NULL AS own FROM games g LEFT JOIN marketing_profiles p ON p.game_id = g.id
    WHERE g.merged_into IS NULL AND g.deleted_at IS NULL AND g.stage NOT IN ('felderitve', 'elutasitott') AND g.origin <> 'versenytars' ORDER BY (p.started_at IS NOT NULL) DESC, own DESC, g.updated_at DESC LIMIT 300`))
    .map((g, i) => ({ id: g.id, name: g.name, hint: g.own ? 'saját játék' : '', first: g.own || i < 5, url: '' }));
  if (dropped) return (
    <><TopBar title="Eldobottak" back={games ? '/jatekok/valogatas' : '/kreatorok/valogatas'} />
      <div className="stack">{seg}<DroppedList key={what} items={plain(games ? await droppedGames(u) : await droppedCreatorRows())} games={options} creators={!games} /></div></>);
  const g = games ? await gameDeck(u) : null, c = games ? null : await creatorCards();
  const more = c ? c.total - c.cards.length : 0;
  return (
    <><TopBar title="Válogatás" back={games ? '/jatekok/szakaszok' : '/kreatorok'}><Link className="lnk small" href={games ? '/jatekok/valogatas?lista=eldobott' : '/kreatorok/valogatas?lista=eldobott'} data-testid="deck-dropped">Eldobottak ›</Link></TopBar>
      <div className="stack">{seg}<Deck key={what} cards={plain((g ?? c)!.cards)} games={options} creators={!games} more={more}
        note={g?.unscored ? `${g.unscored} játék még pontozásra vár; amint megvan a pontja, itt jelenik meg.` : ''} /></div></>);
}
