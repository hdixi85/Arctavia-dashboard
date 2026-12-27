import { q1 } from './db';
import { devOutreachCounts } from './dev-outreach';
import { TODO_STATUS } from './outreach-goals';

/** „Még rád vár” sor a Ma oldalon (Dani 2026-12-27: „Mehet mind a 6”): ami eddig csak a harangból derült ki. A szám = a megnyíló lista. Admin / Csapattag; a fejlesztő-megkeresés csak admin. */
export type WaitingItem = { key: 'fejlesztok' | 'creatorok' | 'teszt_atnezes' | 'tesztre'; n: number; text: string; href: string };
export async function waitingItems(u: { role: string }): Promise<WaitingItem[]> {
  if (u.role !== 'admin' && u.role !== 'csapattag') return [];
  const [dev, r] = await Promise.all([
    u.role === 'admin' ? devOutreachCounts() : null,
    q1<{ creators: number; submitted: number; sugg: number }>(`SELECT (SELECT count(*) FROM outreach_drafts WHERE status = ANY($1))::int AS creators,
      (SELECT count(*) FROM qa_assignments WHERE status = 'submitted')::int AS submitted, (SELECT count(*) FROM qa_suggestions WHERE status = 'nyitott')::int AS sugg`, [TODO_STATUS]),
  ]);
  return ([
    { key: 'fejlesztok', n: dev?.waiting ?? 0, text: 'levél fejlesztőnek', href: '/jatekok/megkeresesek' },
    { key: 'creatorok', n: r?.creators ?? 0, text: 'levél creatornak', href: '/kreatorok/megkeresesek?s=teendo' },
    { key: 'teszt_atnezes', n: r?.submitted ?? 0, text: 'beküldött teszt átnézésre', href: '/teszteles#atnezes' },
    { key: 'tesztre', n: r?.sugg ?? 0, text: 'játék tesztre javasolva', href: '/teszteles#javasolt' },
  ] as WaitingItem[]).filter((x) => x.n > 0);
}
