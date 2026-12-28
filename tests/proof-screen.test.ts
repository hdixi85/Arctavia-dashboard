import { readFileSync } from 'node:fs';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { setAiMode } from '@/lib/ai';
import { closePool, pool, q, q1 } from '@/lib/db';
import { featuredGames } from '@/lib/featured';
import { goFurther } from '@/lib/game-cards';
import { createIngestKey, pendingForChat } from '@/lib/ingest';
import { CHAT_DIM_KEYS, ingestScores, latestScore, psBriefs, rescoreDue, scoresForChat } from '@/lib/publisher-score';
import { gameProof, threadProof } from '@/lib/ps-proof';
import { SCOUT_PASSED_AT_SQL, SCOUT_PASSED_SQL, scoutScreen } from '@/lib/scout-filter';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/**
 * Dani 2026-12-26 (két PC-s játék képe, 57 / 79 és 52 / 79 ponttal): „Ezek atmentek a szuron de nincs kiprobalhato build es gameplay video sem ezek nelkul hogy tud atmenni?”
 * → videó VAGY megkapott Steam- / Quest-build kell („Eleg az egyik”). Az elutasítás szabálya nem változik.
 */
const VIDEO = JSON.stringify([{ label: 'Videó', url: 'https://www.youtube.com/watch?v=abcdefghijk' }]);
const TRAILER = JSON.stringify({ store: 'steam', hls: null, mp4: 'https://cdn.example/t.mp4', webm: null, poster: null, page: 'https://store.example/1' });
let th = '', keyId = '', game = '', n = 0;
const inbound = (body: string, attachments: unknown[] = []) => q(`INSERT INTO mail_messages (thread_id, provider_message_id, direction, from_addr, body_text, sent_at, attachments)
  VALUES ($1, $2, 'in', 'theo@quietfox.example', $3, now(), $4)`, [th, `proof-${++n}`, body, JSON.stringify(attachments)]);
const clean = (body = 'Hello, we are making a turn-based tactics game.') => q(`UPDATE mail_messages SET body_text = $2, attachments = '[]' WHERE thread_id = $1 AND direction = 'in'`, [th, body]);
const score = async () => {
  const x = (await scoresForChat()).threads.find((t) => t.threadId === th)!;
  const quote = 'a turn-based tactics game';
  const r = await ingestScores({ scores: [{ providerThreadId: x.providerThreadId, basisKey: x.basisKey, gameName: 'Rustwood',
    dims: Object.fromEntries(CHAT_DIM_KEYS.map((k) => [k, { rating: 7, quote, note: '' }])) } as never] }, keyId);
  expect(r.results[0]).toMatchObject({ ok: true });
  return (await latestScore(th))!;
};

beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false); await seed(false); await setAiMode('kulso');
  const uid = (await q1<{ id: string }>(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`))!.id;
  keyId = (await createIngestKey(uid, 'teszt')).id;
  th = (await q1<{ id: string }>(`SELECT id FROM mail_threads WHERE subject LIKE 'New game pitch – Rustwood%'`))!.id;
  await q(`UPDATE mail_threads SET is_pitch = true, store_check = NULL, links = '[]', last_message_at = now() WHERE id = $1`, [th]);
  game = (await q1<{ id: string }>(`INSERT INTO games (name, norm_name, trailer_at) VALUES ('Rustwood Proba', 'rustwoodproba', now()) RETURNING id`))!.id;
  await q(`UPDATE mail_threads SET game_id = $2 WHERE id = $1`, [th, game]);
  await clean();
  // alacsony határ: a pont mindenképp elég – így csak a videó / build dönt
  await q(`INSERT INTO app_settings (key, value) VALUES ('publisher_score.settings', $1)`, [JSON.stringify({ prescreen: 5, prescreenNonVr: 5, midpoint: 60, final: 80 })]);
}, 30000);
afterAll(closePool);

describe('mi számít: videó vagy megkapott build', () => {
  it('ígéret, tagadás, csak Windows-build, idézett szöveg: nem; megkapott Steam- / Quest-build, .apk: igen', async () => {
    expect(await threadProof(th)).toBe('nincs');
    for (const b of ['We will send you a Steam build next month.', 'There is no playable demo yet.', 'Here is the Windows build: game.exe', 'Thanks!\n\nOn Mon, Dani wrote:\n> Here is a Steam key']) {
      await clean(b);
      expect([b, await threadProof(th)]).toEqual([b, 'nincs']);
    }
    await clean('The demo is live on Steam, please try it.');
    expect(await threadProof(th)).toBe('build');
    await clean(); await inbound('See attached.', [{ name: 'rustwood.apk' }]);
    expect(await threadProof(th)).toBe('build');
  });
  it('videólink, videófájl, bolti trailer: igen; kép, dokumentum és a mi levelünk melléklete: nem', async () => {
    await inbound('See attached.', [{ name: 'deck.pdf' }, { name: 'screen.png' }]);
    await q(`INSERT INTO mail_messages (thread_id, provider_message_id, direction, from_addr, body_text, sent_at, attachments) VALUES ($1, 'proof-out', 'out', 'info@arctavia.games', '', now(), '[{"name":"ours.mp4"}]')`, [th]);
    expect(await threadProof(th)).toBe('nincs');
    await inbound('Gameplay attached.', [{ name: 'gameplay.MP4' }]);
    expect(await threadProof(th)).toBe('video');
    await clean(); expect(await threadProof(th)).toBe('nincs');
    await q(`UPDATE mail_threads SET links = $2 WHERE id = $1`, [th, VIDEO]);
    expect(await threadProof(th)).toBe('video');
    await clean('The demo is live on Steam, please try it.');
    expect(await threadProof(th)).toBe('mindketto');
    expect(await gameProof(game)).toBe('nincs');
    await q(`UPDATE games SET trailer = $2 WHERE id = $1`, [game, TRAILER]);
    expect(await gameProof(game)).toBe('video');
  });
});

describe('első szűrés', () => {
  it('elég ponttal is „adat kell”, nem elutasítás; lekerül a kiemeltek közül, a kártya és a Claude is tudja, mi hiányzik', async () => {
    const s = await score();
    expect(s).toMatchObject({ prescreen: 'adat_kell', facts: { stage: { stage: 1, proof: 'nincs', threshold: 5 } } });
    expect(s.facts!.stage!.stageMin).toBeGreaterThan(5);
    expect((await featuredGames({ kiemelt: true })).some((g) => g.threadId === th)).toBe(false);
    expect((await featuredGames({ all: true })).some((g) => g.threadId === th)).toBe(true);          // az „Összes játék” listában megmarad
    const b = (await psBriefs([th])).get(th)!;
    expect(goFurther(b, null)).toMatchObject({ tone: 'warn', text: expect.stringContaining('Nincs gameplay-videó és kipróbálható build') });
    await q(`UPDATE mail_threads SET ai_pending_at = now() WHERE id = $1`, [th]);
    const p = JSON.stringify(await pendingForChat());
    expect(p).toContain('publisherScore.needsProof = true');
  });
  it('videóval vagy megkapott builddel átmegy, és kiemelt lesz', async () => {
    await q(`UPDATE mail_threads SET links = $2 WHERE id = $1`, [th, VIDEO]);
    expect(await score()).toMatchObject({ prescreen: 'atment', facts: { stage: { proof: 'video' } } });
    expect((await featuredGames({ kiemelt: true })).some((g) => g.threadId === th)).toBe(true);
    await q(`DELETE FROM publisher_scores WHERE thread_id = $1`, [th]);
    await q(`UPDATE mail_threads SET links = '[]' WHERE id = $1`, [th]);
    await clean('Hello, we are making a turn-based tactics game. The demo is live on Steam, please try it.');
    expect(await score()).toMatchObject({ prescreen: 'atment', facts: { stage: { proof: 'build' } } });
  });
  it('a már átment régi pontot a migráció után az app újraszámolja; később előkerült trailer vagy kulcs után magától átmegy', async () => {
    await score();
    const old = () => q(`UPDATE publisher_scores SET prescreen = 'atment', facts = facts #- '{stage,proof}', created_at = now() - interval '1 hour', rescored_at = NULL WHERE thread_id = $1`, [th]);
    await q(`UPDATE app_settings SET updated_at = now() - interval '2 hours'`);
    await q(`UPDATE games SET trailer_at = now() - interval '3 hours'`);
    await old();
    expect(await rescoreDue(10)).toBe(0);
    await q(readFileSync('db/migrations/126_proof_screen.sql', 'utf8'));
    expect(await rescoreDue(10)).toBe(1);
    expect(await latestScore(th)).toMatchObject({ prescreen: 'adat_kell', facts: { stage: { proof: 'nincs' } } });
    expect(await rescoreDue(10)).toBe(0);
    await q(`UPDATE games SET trailer = $2, trailer_at = now() + interval '1 second' WHERE id = $1`, [game, TRAILER]);
    expect(await rescoreDue(10)).toBe(1);
    expect(await latestScore(th)).toMatchObject({ prescreen: 'atment', facts: { stage: { proof: 'video' } } });
    expect(await rescoreDue(10)).toBe(0);
  });
});

describe('talált (levelezés nélküli) játék', () => {
  const insert = (proof: string | null) => q(`INSERT INTO publisher_scores (game_id, basis_key, rubric_version, game_name, dims, score_min, score_max, trust, prescreen, facts, source)
    VALUES ($1, 'k', 7, 'X', '{}', 40, 80, 50, 'atment', $2, 'chat')`, [game, JSON.stringify({ stage: { stage: 1, stageMin: 40, stageMax: 60, available: 79, threshold: 45, prop: 50, ...(proof ? { proof } : {}) } })]);
  const passed = async () => (await q1<{ ok: boolean; at: string | null }>(`SELECT ${SCOUT_PASSED_SQL} AS ok, ${SCOUT_PASSED_AT_SQL} AS at FROM games g WHERE g.id = $1`, [game]))!;
  it('régi pontnál a kártya videója dönt, amíg az app újra nem számolja', async () => {
    await insert(null);
    expect(await passed()).toMatchObject({ ok: false, at: null });
    await q(`UPDATE games SET store_check = '{"items":[{"sq":{"trailer":null}},{"steam":{"trailer":null}}]}' WHERE id = $1`, [game]);
    expect((await passed()).ok).toBe(false);
    await q(`UPDATE games SET store_check = '{"items":[{"sq":{"trailer":{"mp4":"https://cdn.example/x.mp4"}}}]}' WHERE id = $1`, [game]);
    expect((await passed()).ok).toBe(true);
    await insert('nincs');
    expect((await passed()).ok).toBe(false);
  });
  it('a kártya megírja, hogy a pont elég, de nincs videó', () => {
    const stage = { stage: 1 as const, stageMin: 40, stageMax: 60, available: 79, threshold: 45, prop: 50, proof: 'nincs' as const };
    expect(scoutScreen({ prescreen: 'adat_kell', stage, rubric: 7 })).toEqual({ state: 'elemzes', text: 'Még elemzés alatt – első szűrés: 50 / 79, küszöb 45; a pontja elég, de nincs videó a játékról' });
    // pont nélkül, videó nélkül: nem „pontozásra vár”, hanem félretéve (Dani 2026-12-28)
    expect(scoutScreen(null, { aside: true }).text).toMatch(/Nincs videó a játékról – félretéve/);
    expect(scoutScreen(null).text).toMatch(/pontozásra vár/);
    expect(scoutScreen({ prescreen: 'adat_kell', stage: { ...stage, prop: 40 }, rubric: 7 }).text).toContain('még nem érte el');
  });
});
