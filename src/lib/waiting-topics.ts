/**
 * „Rád vár” személyre szólóan (Dani 2026-12-28: „Mehet a Rád vár személyre szólóan” → „Téma szerint magától”) – tiszta szabályok, kliensen és szerveren is.
 * Minden emberi döntésre váró levél és projekt-döntés pontosan egy témába esik; a témát admin rendeli emberhez (Beállítások → Levelezés).
 * Amelyik témának nincs (aktív) gazdája, az az adminnál marad – így semmi nem veszhet el.
 */
export const WAITING_TOPICS = ['szerzodes', 'teszt', 'creator', 'projekt', 'jatek', 'egyeb'] as const;
export type WaitingTopic = (typeof WAITING_TOPICS)[number];
export const TOPIC_LABEL: Record<WaitingTopic, string> = {
  szerzodes: 'Szerződés és pénz', teszt: 'Tesztelés', creator: 'Creatorok és sajtó', projekt: 'Futó projektek', jatek: 'Játékbeküldések', egyeb: 'Minden egyéb',
};
export const TOPIC_HELP: Record<WaitingTopic, string> = {
  szerzodes: 'szerződés, NDA, jogok, pénzügyi feltétel, befektetés – bármilyen levélben',
  teszt: 'tesztelés utáni visszajelzés a fejlesztőnek, tesztre javasolt játékok',
  creator: 'creatorok, újságírók levelei, megírt creator-megkeresések',
  projekt: 'futó projektek levelei és minden projekt-döntés',
  jatek: 'új játékok és az Asztalon lévő játékok levelei',
  egyeb: 'rendezvény, partner, spam-gyanús levelek és minden, ami a fentiekbe nem fér bele',
};

export type TopicInput = { codes: readonly string[]; category: string | null; mailKind: string | null; isPitch: boolean; hasGame: boolean; projectKind: string | null };
/** Az első illeszkedő téma számít: a szerződés / pénz mindent megelőz. */
export function topicOf(t: TopicInput): WaitingTopic {
  const code = (...c: string[]) => c.some((x) => t.codes.includes(x));
  if (code('jogi', 'penzugy', 'kockazat') || t.mailKind === 'befektetes') return 'szerzodes';
  if (t.category === 'qa_visszajelzes' || code('qa_feltetel', 'qa_nem_kell')) return 'teszt';
  if (t.category === 'creator_rutin' || t.mailKind === 'creator' || t.mailKind === 'sajto') return 'creator';
  if (t.projectKind === 'futo' || code('futo_projekt')) return 'projekt';
  if (t.isPitch || t.hasGame || t.projectKind === 'asztalon' || t.mailKind === 'jatek' || t.category === 'elso_pitch') return 'jatek';
  return 'egyeb';
}

export type Viewer = { id: string; role: string };
/** Téma → felelős felhasználó; ami hiányzik, az az adminé. */
export type TopicOwners = Partial<Record<WaitingTopic, { id: string; name: string }>>;
export const isMine = (topic: WaitingTopic, u: Viewer, owners: TopicOwners): boolean => (owners[topic] ? owners[topic]!.id === u.id : u.role === 'admin');
