import { q, q1 } from './db';
import { deskTodo } from './desk-steps';
import { devOutreachCounts } from './dev-outreach';
import { qaScore, type DimKey } from './qa-dims';
import { TODO_STATUS } from './outreach-goals';
import { openConflictCount } from './rule-conflicts';
import { spamTodoCount } from './spam';
import { budapestDay } from './time';
import { uxTodo } from './ux';
import { waitingOwners } from './waiting-owners';
import { isMine, type Viewer } from './waiting-topics';

/** „Még rád vár” sor a Ma oldalon (Dani 2026-12-27: „Mehet mind a 6”): ami eddig csak a harangból derült ki. A szám = a megnyíló lista. Admin / Csapattag; a fejlesztő-megkeresés csak admin.
 *  Szabály-ütközés (dönteni csak admin tud; addig az érintett témában nincs önálló küldés) és spam-gyanú: Dani 2026-12-28 – külön „Döntések” képernyő helyett itt. */
export type WaitingItem = { key: 'utkozes' | 'spam' | 'fejlesztok' | 'creatorok' | 'tesztre' | 'lejart' | 'asztal' | 'video' | 'ux'; n: number; text: string; href: string };
export async function waitingItems(u: Viewer): Promise<WaitingItem[]> {
  if (u.role !== 'admin' && u.role !== 'csapattag') return [];
  const [desk, owners, conflicts, spam, dev, ux, r] = await Promise.all([
    u.role === 'admin' ? deskTodo().catch((e) => { console.error(e); return []; }) : [],
    waitingOwners(),
    u.role === 'admin' ? openConflictCount() : 0,
    spamTodoCount(),
    u.role === 'admin' ? devOutreachCounts() : null,
    u.role === 'admin' ? uxTodo() : 0,
    q1<{ videos: number; vgame: string | null; vbad: number; creators: number; sugg: number; late: number }>(`SELECT (SELECT count(*) FROM marketing_videos WHERE kind = 'uj' AND status = 'kesz' AND file_id IS NOT NULL AND human IS NULL AND archived_at IS NULL AND ($3 OR EXISTS (SELECT 1 FROM marketing_profiles mp WHERE mp.game_id = marketing_videos.game_id AND mp.owner_id::text = $4)) AND NOT EXISTS (SELECT 1 FROM marketing_videos n WHERE n.prev_id = marketing_videos.id AND n.archived_at IS NULL))::int AS videos,
      (SELECT count(*) FROM video_publications WHERE $3 AND status IN ('hiba', 'ellenorizni'))::int AS vbad, (SELECT min(game_id::text) FROM (SELECT game_id FROM marketing_videos WHERE kind = 'uj' AND status = 'kesz' AND file_id IS NOT NULL AND human IS NULL AND archived_at IS NULL AND ($3 OR EXISTS (SELECT 1 FROM marketing_profiles mp WHERE mp.game_id = marketing_videos.game_id AND mp.owner_id::text = $4)) UNION SELECT game_id FROM video_publications WHERE $3 AND status IN ('hiba', 'ellenorizni')) x HAVING count(DISTINCT game_id) = 1) AS vgame,
      (SELECT count(*) FROM outreach_drafts WHERE status = ANY($1) AND auto_send_at IS NULL)::int AS creators,
      (SELECT count(*) FROM qa_suggestions WHERE status = 'nyitott')::int AS sugg,
      (SELECT count(*) FROM qa_assignments WHERE status IN ('assigned', 'in_progress') AND due_on < $2::date)::int AS late`, [TODO_STATUS, budapestDay(new Date()), u.role === 'admin', u.id]),
  ]);
  return ([
    // az Asztalra vitt játék következő lépése (Dani 2026-12-29); egynél a játékra visz, többnél az Asztalra
    { key: 'asztal', n: desk.length, text: desk.length === 1 ? `${desk[0].game}: ${desk[0].text}` : 'játék az Asztalon, amelynél te jössz', href: desk.length === 1 ? `/jatekok/${desk[0].gameId}#lepesek` : '/asztalon' },
    // adminnak minden videó, a felelős marketingesnek a saját játékaié (Dani 2026-12-29); a ki nem ment videó csak az adminé
    { key: 'video', n: (r?.videos ?? 0) + (r?.vbad ?? 0), text: r?.vbad ? 'videó vár rád (jóváhagyás vagy nem ment ki)' : 'videó vár a jóváhagyásodra', href: r?.vgame ? `/marketing/${r.vgame}?n=videok` : '/marketing' },
    { key: 'utkozes', n: conflicts, text: 'ütköző szabály – addig a témában nincs önálló küldés', href: '/levelek/szabalyok' },
    { key: 'spam', n: isMine('egyeb', u, owners) ? spam : 0, text: 'spam-gyanús levél: valódi vagy spam?', href: '/levelek?f=spam' },
    { key: 'fejlesztok', n: dev?.waiting ?? 0, text: 'levél fejlesztőnek', href: '/jatekok/megkeresesek' },
    { key: 'creatorok', n: isMine('creator', u, owners) ? r?.creators ?? 0 : 0, text: 'levél creatornak', href: '/kreatorok/megkeresesek?s=teendo' },
    { key: 'tesztre', n: isMine('teszt', u, owners) ? r?.sugg ?? 0 : 0, text: 'játék tesztre javasolva', href: '/teszteles#javasolt' },
    { key: 'lejart', n: isMine('teszt', u, owners) ? r?.late ?? 0 : 0, text: 'lejárt határidejű teszt: új határidő vagy másik tesztelő kell', href: '/teszteles?lejart=1' },
    { key: 'ux', n: ux, text: 'javaslat az app könnyebb használatára: javítsuk?', href: '/beallitasok/hasznalat' },
  ] as WaitingItem[]).filter((x) => x.n > 0);
}

/** Elkészült, még át nem nézett tesztek a Ma oldalra, névvel és ponttal (Dani 2026-12-27: „nem látom azt, ha a tesztelő letesztelt egy játékot”). Admin / Csapattag. */
export type DoneTest = { id: string; game: string; tester: string; score: number; critical: boolean };
export async function doneTests(u: { role: string }): Promise<DoneTest[]> {
  if (u.role !== 'admin' && u.role !== 'csapattag') return [];
  const rows = await q<Record<DimKey, number> & { id: string; game: string; tester: string; critical: boolean }>(`SELECT a.id, g.name AS game, t.name AS tester, r.critical, r.s_gameplay, r.s_visual, r.s_technical, r.s_vr, r.s_unique, r.s_replay, r.s_commercial
    FROM qa_assignments a JOIN qa_reports r ON r.assignment_id = a.id JOIN games g ON g.id = a.game_id JOIN users t ON t.id = a.tester_id WHERE a.status = 'submitted' ORDER BY r.created_at DESC`);
  return rows.map((r) => ({ id: r.id, game: r.game, tester: r.tester, critical: r.critical, score: qaScore(r) }));
}
