import { creatorDeck, droppedCreators, type CreatorCard, type DroppedCreator } from './creator-deck';
import { q, q1 } from './db';
import { devAutoSettings, requestDevOutreach } from './dev-outreach';
import { gameCards, type GameCard } from './game-cards';
import { listGames } from './games';
import { chooseLead, undoLead } from './lead-choice';
import { outreachAuto } from './outreach-auto';
import { decideScout } from './scout-vr';
import type { FeaturedVideo } from './featured';
import type { StoreCheck } from './inbox';

/**
 * Húzogatós válogatás (Dani 2026-12-31: „úgy működjenek, mint a Tinder: jön fel képekkel, videókkal, infókkal, én meg jobbra-balra húzogatom”).
 * Nincs saját döntési szabálya: a talált játéknál a decideScout + requestDevOutreach, a levélben jöttnél a chooseLead, a creatornál a creator-deck.ts dönt.
 */
export type DeckKind = 'scout' | 'lead' | 'creator';
export type DeckCard = { key: string; kind: DeckKind; /** játék- / levelezés- / találat-azonosító */ id: string; name: string; line: string; badges: string[]; about: string;
  image: string | null; videos: FeaturedVideo[]; mainStore: 'steam' | 'quest' | null; noImage: string; /** részletek: saját oldal vagy külső link */ href: string; links: { label: string; url: string }[];
  /** mi történik jobbra / balra húzáskor */ right: string; left: string; gameId?: string | null };
type Who = { id: string; role: string };

/** A játék saját bolti leírása (Steam, SideQuest) – csak a talált játéknál, ahol a bolti adat biztosan ezé a játéké. */
const about = (c: GameCard, store: string) => c.mail?.summary ?? (store || [c.scout?.potentialText, c.scout?.devLine].filter(Boolean).join(' · ') || '');
const score = (c: GameCard) => (c.scout && !c.scout.rank ? null : c.score);

export async function gameDeck(u: Who, limit = 40): Promise<{ cards: DeckCard[]; /** levélben jött, de még nincs pontja */ unscored: number }> {
  const admin = u.role === 'admin';
  const [found, came, auto] = await Promise.all([listGames({ scout: 'atment', limit: 60 }), admin ? listGames({ stage: 'bejovo', limit: 60 }) : [], devAutoSettings()]);
  const ids = new Set(found.map((g) => g.id));
  const cards = await gameCards([...found, ...came.filter((g) => !ids.has(g.id))], true);
  const store = new Map(found.map((g) => [g.id, (((g.store_check as StoreCheck | null)?.items ?? []).map((i) => i.sq?.description || i.steam?.shortDescription || '').find((x) => x) ?? '').replace(/\s+/g, ' ').slice(0, 320)]));
  const out: { s: number; c: DeckCard }[] = [];
  let unscored = 0;
  for (const c of cards) {
    const scout = ids.has(c.id);
    if (scout ? c.scout?.outreach && c.scout.outreach.status !== 'elvetve' : c.lead?.choice) continue;
    if (!scout && !c.lead) { unscored++; continue; }   // pont nélkül nem lehet elutasítani – amint a Claude pontozta, megjelenik
    const s = score(c);
    out.push({ s: s ?? -1, c: { key: `${scout ? 'scout' : 'lead'}-${c.id}`, kind: scout ? 'scout' : 'lead', id: scout ? c.id : c.lead!.threadId, name: c.name, line: c.meta, about: about(c, store.get(c.id) ?? ''), href: `/jatekok/${c.id}`,
      badges: [scout ? 'Mi találtuk' : 'Minket kerestek', ...(s !== null ? [`Várható pont: ${s}`] : []), ...(c.scout?.release ? [c.scout.release] : []), ...(c.steam ? [`Steam: ${c.steam}`] : [])],
      image: c.image, videos: c.videos, mainStore: c.mainStore, noImage: 'nincs kép', links: (c.scout?.sources ?? []).slice(0, 3),
      right: !scout ? 'továbbmegy: az Érdekel közé kerül, levél nem megy' : !admin ? 'az Érdekel közé kerül; levelet az admin indíthat'
        : auto.enabled ? 'a Claude megírja a megkeresést; ha nem nyúlsz hozzá, 12 óra után kimegy' : 'a Claude megírja a megkeresést, te küldöd el',
      left: scout ? 'az Eldobottak közé kerül, levél nem megy' : 'udvarias elutasító levél megy, de 1 óráig visszavonhatod' } });
  }
  return { cards: out.sort((a, b) => b.s - a.s).slice(0, limit).map((x) => x.c), unscored };
}

const creatorCard = (c: CreatorCard, auto: boolean): DeckCard => ({ key: `creator-${c.resultId}`, kind: 'creator', id: c.resultId, name: c.name, line: c.line, badges: c.badges, about: c.why, image: null, videos: c.videos, mainStore: null,
  noImage: 'nincs videó ehhez a creatorhoz', href: c.url, links: c.links, gameId: c.gameId,
  right: !c.hasEmail ? 'a Claude megírja a levelet; nincs nyilvános e-mail-címe, ezért neked kell átküldeni' : auto ? 'a Claude megírja a levelet; ha nem nyúlsz hozzá, 12 óra után kimegy' : 'a Claude megírja a levelet, te küldöd el',
  left: 'az Eldobottak közé kerül, levél nem megy, nem tiltólista' });
export async function creatorCards(): Promise<{ cards: DeckCard[]; total: number }> {
  const [d, auto] = await Promise.all([creatorDeck(), outreachAuto()]);
  return { cards: d.cards.map((c) => creatorCard(c, auto.enabled)), total: d.total };
}

export type Dropped = { key: string; kind: DeckKind; id: string | null; name: string; href: string | null; image: string | null; text: string; /** a fejlesztő már megkapta az elutasítást */ sent: boolean };
export async function droppedGames(u: Who): Promise<Dropped[]> {
  const cards = await gameCards(await listGames({ stage: 'elutasitott', limit: 100 }), true);
  return cards.map((c) => {
    const lead = c.lead, pending = lead?.choice?.choice === 'elutasit' && lead.choice.status !== 'elkuldve';
    return { key: c.id, kind: c.scout ? 'scout' : 'lead', id: c.scout ? c.id : u.role === 'admin' ? lead?.threadId ?? null : null, name: c.name, href: `/jatekok/${c.id}`, image: c.image, sent: c.letter === 'igen',
      text: c.scout ? `mi találtuk${c.scout.decidedAt ? ` · ${c.scout.decidedAt}` : ''} · ${['elkuldve', 'valaszolt'].includes(c.scout.outreach?.status ?? '') ? 'a megkeresésünk már kiment' : 'levél nem ment'}` : pending ? lead!.choice!.text : c.letter === 'igen' ? 'elutasító levél már kiment' : c.letter === 'nem_tudni' ? 'nem tudni biztosan, kiment-e elutasító levél' : 'levél nem ment ki' };
  });
}
export const droppedCreatorRows = async (): Promise<Dropped[]> => (await droppedCreators()).map((c: DroppedCreator) => ({ key: c.resultId, kind: 'creator', id: c.resultId, name: c.name, href: c.url, image: null, sent: false,
  text: `${c.line} · ${new Date(c.at).toLocaleDateString('hu-HU', { timeZone: 'Europe/Budapest', month: 'short', day: 'numeric' })} · levél nem ment` }));

/** Játék döntése. again: az Eldobottakból („Mégis érdekel”) – a korábbi nem előbb lekerül (a még ki nem ment elutasító levél is leáll). */
export async function chooseGame(kind: 'scout' | 'lead', id: string, choice: 'erdekel' | 'nem_erdekel', u: Who, again = false): Promise<{ text: string; needsRun: boolean }> {
  if (kind === 'lead') {
    if (again && choice === 'erdekel' && u.role === 'admin') {
      const l = await q1<{ id: string; choice: string; status: string }>(`SELECT id, choice, status FROM lead_choices WHERE thread_id = $1 AND status NOT IN ('visszavonva', 'sikertelen')`, [id]);
      if (l?.choice === 'elutasit' && l.status !== 'elkuldve') await undoLead(id, u);
      // továbbvittük, de a teszt után „Nem kell” lett: a régi továbbvitel helyére új lép (a projekthez nem nyúlunk)
      if (l?.choice === 'tovabb') await q(`UPDATE lead_choices SET status = 'visszavonva', result = 'Felülbírálva: mégis érdekel.', updated_at = now() WHERE id = $1`, [l.id]);
    }
    const s = await chooseLead(id, choice === 'erdekel' ? 'tovabb' : 'elutasit', u);
    return { text: s.text, needsRun: s.status === 'level_keszul' };
  }
  await decideScout(id, choice, u.id);
  if (choice === 'nem_erdekel') return { text: 'Eldobva – levél nem megy.', needsRun: false };
  if (u.role !== 'admin') return { text: 'Érdekel – a megkereső levelet az admin indíthatja.', needsRun: false };
  try { await requestDevOutreach(id, u.id); return { text: 'Érdekel – a Claude megírja a levelet.', needsRun: true }; }
  catch (e) { return { text: `Érdekel, de levél nem készül: ${(e as Error).message}`, needsRun: false }; }
}
export async function undoGame(kind: 'scout' | 'lead', id: string, u: Who): Promise<void> {
  if (kind === 'lead') await undoLead(id, u); else await decideScout(id, null, u.id);
}
