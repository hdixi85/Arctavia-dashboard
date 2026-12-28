import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { syncInbox } from '@/lib/inbox';
import { activeTopics, dismissedTopics, dismissTopic, fillMissingTopics, projectFromTopic, topicDetail, topicSuggestions, undoTopic } from '@/lib/topics';
import { extractLinks, topicFromSubject } from '@/lib/topics-util';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

let userId = '';
let n = 0;
async function inbound(th: string, from: string, name: string, subject: string, body: string) {
  const id = `tp-${Date.now()}-${n++}`;
  await q(`INSERT INTO demo_mailbox (provider_message_id, provider_thread_id, direction, from_addr, from_name, to_addrs, cc_addrs, subject, body_text, attachments, headers, sent_at)
           VALUES ($1,$2,'in',$3,$4,'{info@arctavia.games}','{}',$5,$6,'[]',$7, now())`, [id, th, from, name, subject, body, JSON.stringify({ 'Message-ID': `<${id}@demo.example>` })]);
  await syncInbox();
}
beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  userId = (await q1<{ id: string }>(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`))!.id;
});
afterAll(closePool);

describe('téma-segédfüggvények', () => {
  it('témanév a tárgyból', () => {
    expect(topicFromSubject('Re: Nordlight Racers – milestone 3 review')).toBe('Nordlight Racers');
    expect(topicFromSubject('Publishing pitch: Lantern Drift (PC/VR co-op)')).toBe('Lantern Drift');
  });
  it('linkek: címkézve, leiratkozó link nélkül, ismétlés nélkül', () => {
    const l = extractLinks('Build: https://files.example/game-1.4.apk. Video https://youtube.com/watch?v=abc and again https://youtube.com/watch?v=abc https://news.example/unsubscribe?id=1');
    expect(l).toEqual([{ label: 'Build', url: 'https://files.example/game-1.4.apk' }, { label: 'Videó', url: 'https://youtube.com/watch?v=abc' }]);
  });
});

describe('témák', () => {
  it('a feldolgozott szál témát, összefoglalót és linkeket kap', async () => {
    const t = await q1<{ topic: string; gist: string; links: { label: string }[] }>(`SELECT topic, gist, links FROM mail_threads WHERE subject ILIKE 'Publishing pitch: Lantern Drift%'`);
    expect(t!.topic).toBe('Lantern Drift');
    expect(t!.gist.length).toBeGreaterThan(10);
    expect(t!.links.map((x) => x.label)).toEqual(expect.arrayContaining(['Videó']));
  });
  it('Folyamatban: a csapat válaszával futó beszélgetés témaként, a labda helyével', async () => {
    const all = await activeTopics();
    const hk = all.find((x) => x.name === 'Hollow Keep VR');
    expect(hk).toBeTruthy();
    expect(hk!.project_id).not.toBeNull();
    const d = await topicDetail(hk!.key);
    expect(d!.messages.some((m) => m.direction === 'out')).toBe(true);
    expect(d!.messages.some((m) => m.direction === 'in')).toBe(true);
  });
  it('Márk válasza a témához kerül, nem Márkhoz', async () => {
    await inbound('t-tp1', 'ola@studio.example', 'Ola', 'Frostline Rally – press kit', 'Could you review our press kit?');
    await inbound('t-tp1', 'mark.ablonczy@arctavia.games', 'Márk', 'Re: Frostline Rally – press kit', 'Sure, sending notes Friday.');
    const t = (await activeTopics()).find((x) => x.name === 'Frostline Rally');
    expect(t).toBeTruthy();
    expect(t!.ball).toBe('naluk');
    expect(t!.latest_out).toBe(true);
  });
  it('projektjavaslat → egy koppintással projekt, minden szála hozzákapcsolva; elvetett téma eltűnik', async () => {
    await inbound('t-tp2', 'kai@moonbit.example', 'Kai', 'Moonbit Arena – publishing', 'We are a 3-person team looking for a publisher.');
    await inbound('t-tp3', 'kai@moonbit.example', 'Kai', 'Moonbit Arena – trailer', 'Trailer: https://youtube.com/watch?v=mb1');
    const s = (await topicSuggestions()).find((x) => x.name === 'Moonbit Arena');
    expect(s).toBeTruthy();
    expect(s!.thread_count).toBe(2);
    expect(s!.domain).toBe('moonbit.example');
    const id = await projectFromTopic(s!.key, 'asztalon', userId);
    expect((await q1<{ n: number }>('SELECT count(*)::int AS n FROM mail_threads WHERE project_id = $1', [id]))!.n).toBe(2);
    expect((await q1<{ kind: string; partner_domains: string[] }>('SELECT kind, partner_domains FROM projects WHERE id = $1', [id]))).toEqual({ kind: 'asztalon', partner_domains: ['moonbit.example'] });
    expect((await topicSuggestions()).some((x) => x.name === 'Moonbit Arena')).toBe(false);
    await inbound('t-tp4', 'zed@zed.example', 'Zed', 'Zed Quest – intro', 'We are a small team looking for a publisher for Zed Quest.');
    const z = (await topicSuggestions()).find((x) => x.name === 'Zed Quest')!;
    await dismissTopic(z.key, userId);
    expect((await topicSuggestions()).some((x) => x.name === 'Zed Quest')).toBe(false);
    // később is visszatehető (Dani 2026-12-28)
    expect((await dismissedTopics()).map((x) => [x.key, x.name])).toEqual([[z.key, 'Zed Quest']]);
    await undoTopic(z.key, null, userId);
    expect(await dismissedTopics()).toEqual([]);
    expect((await topicSuggestions()).some((x) => x.name === 'Zed Quest')).toBe(true);
  });
  it('hiányzó témanév pótlása (AI nélkül a tárgyból)', async () => {
    await q(`UPDATE mail_threads SET topic = NULL WHERE subject ILIKE '%Starfall%'`);
    expect(await fillMissingTopics()).toBeGreaterThan(0);
    expect((await q1<{ topic: string }>(`SELECT topic FROM mail_threads WHERE subject ILIKE '%Starfall%'`))!.topic).toBe('Starfall Tactics');
  });
});
