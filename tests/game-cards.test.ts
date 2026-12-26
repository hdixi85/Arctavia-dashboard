import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import '../scripts/env';

vi.mock('@/lib/market/sources', async (orig) => ({
  ...(await orig<typeof import('@/lib/market/sources')>()),
  steamTrailerFor: vi.fn(async (appId: number) => (appId === 999001
    ? { trailer: { hls: 'https://video.akamai.steamstatic.com/store_trailers/999001/hls_264_master.m3u8', mp4: null, webm: null, poster: 'https://shared.akamai.steamstatic.com/p.jpg' } }
    : appId === 999002 ? { trailer: null } : null)),
}));

import { closePool, pool, q, q1 } from '@/lib/db';
import { linkThreadsPending, listGames } from '@/lib/games';
import { fillGameTrailers, gameCards, gameMail, goFurther } from '@/lib/game-cards';
import { pendingForChat } from '@/lib/ingest';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/**
 * Játékok fül (Dani 2026-12-17): minden játék kártya videóval; „Mit tudunk róla” (összefoglaló, levélváltások, hol tartunk, menjünk-e tovább);
 * a levelezésből származó rész csak Admin / Csapattag kártyáján; videókérés a válaszban csak ha nincs videó.
 */
beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  await linkThreadsPending(50);
});
afterAll(closePool);

const ST1 = { stage: 1 as const, stageMin: 41.5, stageMax: 46.5, available: 83, threshold: 40 };

describe('Menjünk tovább? (csak a Publisher Score-ból és az emberi döntésből)', () => {
  it('az emberi döntés előbbre való, mint a pont', () => {
    expect(goFurther({ prescreen: 'nem_ment_at', stage: ST1 }, 'kell')).toEqual({ tone: 'ok', text: 'Igen – „Kell” döntés született.' });
    expect(goFurther({ prescreen: 'atment', stage: ST1 }, 'nem_kell').tone).toBe('bad');
    expect(goFurther(null, 'tovabbi_adat').tone).toBe('warn');
  });
  it('pont nélkül, elbukott, adat kell, átment (lépésenként)', () => {
    expect(goFurther(null, null)).toEqual({ tone: 'muted', text: 'Még nincs Publisher Score – nem dönthető el.' });
    expect(goFurther({ prescreen: 'nem_ment_at', stage: { ...ST1, stageMin: 20, stageMax: 30 } }, null).text).toBe('Javaslat: nem – nem érte el a küszöböt (Első szűrés: 25 / 83, küszöb 40).');
    expect(goFurther({ prescreen: 'adat_kell', stage: null }, null).text).toBe('Még nem dönthető el – több adat kell.');
    expect(goFurther({ prescreen: 'atment', stage: ST1 }, null).text).toMatch(/^Javaslat: igen, tovább – a félúti ellenőrzéshez a játék kipróbálása \(QA\) kell \(Első szűrés: 44 \/ 83/);
    expect(goFurther({ prescreen: 'atment', stage: { stage: 2, stageMin: 62, stageMax: 70, available: 97, threshold: 60 } }, null).text).toMatch(/végső kapuhoz/);
    expect(goFurther({ prescreen: 'atment', stage: { stage: 3, stageMin: 82, stageMax: 82, available: 100, threshold: 80 } }, null).text).toMatch(/végső kapun átment/);
  });
});

async function lanternGame() {
  const t = (await q1<{ id: string; game_id: string }>(`SELECT id, game_id FROM mail_threads WHERE subject ILIKE '%Lantern%'`))!;
  expect(t.game_id).toBeTruthy();
  return t;
}

describe('kártyaadatok', () => {
  it('levélszám, összefoglaló és „Mire várunk” csak levél-joggal; a pont és a javaslat mindenkinek', async () => {
    const t = await lanternGame();
    await q(`INSERT INTO briefing_items (thread_id, last_message_id, data) SELECT id, last_message_id, '{"summary":"Co-op PC/VR pitch, build küldve.","waitingFor":"Belső teszt"}' FROM mail_threads WHERE id = $1`, [t.id]);
    await q(`INSERT INTO publisher_scores (thread_id, basis_key, rubric_version, game_name, dims, score_min, score_max, trust, prescreen, facts)
      VALUES ($1, 'k', 4, 'Lantern Drift', '{}', 41.5, 63.5, 55, 'atment', $2)`, [t.id, JSON.stringify({ stage: ST1 })]);
    const n = (await q1<{ i: number; o: number }>(`SELECT count(*) FILTER (WHERE direction = 'in')::int AS i, count(*) FILTER (WHERE direction = 'out')::int AS o
      FROM mail_messages m JOIN mail_threads x ON x.id = m.thread_id WHERE x.game_id = $1 AND x.hidden_at IS NULL`, [t.game_id]))!;
    const games = await listGames({ stage: '' });
    const admin = (await gameCards(games, true)).find((c) => c.id === t.game_id)!;
    expect(admin.mail).toMatchObject({ summary: 'Co-op PC/VR pitch, build küldve.', waitingFor: 'Belső teszt', inbound: n.i, outbound: n.o, messages: n.i + n.o });
    expect(admin.score).toBe(53);
    expect(admin.stage).toEqual(ST1);
    expect(admin.verdict.tone).toBe('ok');
    const other = (await gameCards(games, false)).find((c) => c.id === t.game_id)!;
    expect(other.mail).toBeNull();                               // „Leveleket csak Admin és Csapattag lát”
    expect(other.score).toBe(53);
    expect(other.verdict).toEqual(admin.verdict);
  });

  it('„Kell” döntés felülírja a pont szerinti javaslatot', async () => {
    const t = await lanternGame();
    await q(`INSERT INTO publisher_scores (thread_id, basis_key, rubric_version, game_name, dims, score_min, score_max, trust, prescreen, facts)
      VALUES ($1, 'k', 4, 'Lantern Drift', '{}', 10, 30, 55, 'nem_ment_at', '{}')`, [t.id]);
    await q(`INSERT INTO publisher_decisions (thread_id, decision, gate_status) VALUES ($1, 'kell', 'atment')`, [t.id]);
    const c = (await gameCards(await listGames({ stage: '' }), true)).find((x) => x.id === t.game_id)!;
    expect(c.decision).toBe('kell');
    expect(c.verdict.text).toBe('Igen – „Kell” döntés született.');
  });

  it('videók: a levelezés bolti trailere elöl, utána a játéknál mentett trailer és a levélben linkelt videó; ismétlés nélkül', async () => {
    const t = await lanternGame();
    await q(`UPDATE mail_threads SET store_check = $2, links = $3 WHERE id = $1`, [t.id,
      JSON.stringify({ items: [{ steam: { appId: 1, url: 'https://store.steampowered.com/app/1/', name: 'Lantern Drift', vr: true, trailer: { hls: 'https://video.akamai.steamstatic.com/a.m3u8', mp4: null, webm: null, poster: null } } }] }),
      JSON.stringify([{ label: 'Videó', url: 'https://youtu.be/dQw4w9WgXcQ' }])]);
    await q(`UPDATE games SET trailer = $2 WHERE id = $1`, [t.game_id, JSON.stringify({ store: 'steam', hls: 'https://video.akamai.steamstatic.com/b.m3u8', mp4: null, webm: null, poster: null, page: 'https://store.steampowered.com/app/1/' })]);
    await q(`INSERT INTO game_links (game_id, kind, url, norm_url, source_type) VALUES ($1, 'trailer', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'x', 'email')`, [t.game_id]);
    const c = (await gameCards(await listGames({ stage: '' }), false)).find((x) => x.id === t.game_id)!;
    expect(c.videos.map((v) => (v.kind === 'store' ? v.hls : v.id))).toEqual(['https://video.akamai.steamstatic.com/a.m3u8', 'dQw4w9WgXcQ', 'https://video.akamai.steamstatic.com/b.m3u8']);
    expect(c.mainStore).toBe('steam');
  });

  it('a teljes levelezés időrendben, a kulcsok kitakarva', async () => {
    const t = await lanternGame();
    await q(`UPDATE mail_messages SET body_text = body_text || E'\nKey: AB1DE-FG2IJ-KL3NO' WHERE id = (SELECT last_inbound_id FROM mail_threads WHERE id = $1)`, [t.id]);
    const m = await gameMail(t.game_id);
    expect(m.length).toBeGreaterThan(0);
    expect(m.map((x) => x.body).join('\n')).not.toContain('AB1DE-FG2IJ-KL3NO');
    expect(m.every((x) => x.threadId && x.at)).toBe(true);
  });
});

describe('levelezés nélküli játék trailere (Steam)', () => {
  it('lekéri és menti; a „nincs trailer” is mentődik; ha a Steam nem válaszol, legközelebb újra', async () => {
    const mk = async (name: string, app: number) => {
      const g = (await q1<{ id: string }>(`INSERT INTO games (name, norm_name, origin, stage) VALUES ($1, lower($1), 'scout', 'felderitve') RETURNING id`, [name]))!.id;
      await q(`INSERT INTO game_links (game_id, kind, url, norm_url, external_id, source_type) VALUES ($1, 'steam', $2, $2, $3, 'scout')`, [g, `https://store.steampowered.com/app/${app}/`, String(app)]);
      return g;
    };
    const a = await mk('Felderitett A', 999001), b = await mk('Felderitett B', 999002), c = await mk('Felderitett C', 999003);
    await fillGameTrailers(10);
    const row = async (id: string) => (await q1<{ trailer: { store: string; hls: string; page: string } | null; trailer_at: string | null }>(`SELECT trailer, trailer_at FROM games WHERE id = $1`, [id]))!;
    expect((await row(a)).trailer).toMatchObject({ store: 'steam', hls: 'https://video.akamai.steamstatic.com/store_trailers/999001/hls_264_master.m3u8', page: 'https://store.steampowered.com/app/999001/' });
    expect(await row(b)).toMatchObject({ trailer: null });
    expect((await row(b)).trailer_at).not.toBeNull();
    expect((await row(c)).trailer_at).toBeNull();               // nem válaszolt → újra próbálja
    const card = (await gameCards(await listGames({ stage: '' }), true)).find((x) => x.id === a)!;
    expect(card.videos[0]).toMatchObject({ kind: 'store', store: 'steam' });
    expect(card.mail).toBeNull();                               // nincs levelezés
    expect(card.verdict.tone).toBe('muted');
  });
});

describe('videókérés a válaszban (a chat utasítása)', () => {
  it('hasVideo: hamis, ha nincs videó; igaz bolti trailerrel vagy videólinkkel', async () => {
    const t = await lanternGame();
    const ptid = (await q1<{ p: string }>(`SELECT provider_thread_id AS p FROM mail_threads WHERE id = $1`, [t.id]))!.p;
    const get = async () => (await pendingForChat()).threads.find((x) => x.providerThreadId === ptid) as { hasVideo?: boolean } | undefined;
    await q(`UPDATE mail_threads SET store_check = NULL, links = '[]' WHERE id = $1`, [t.id]);
    await q(`DELETE FROM game_links WHERE game_id = $1 AND kind = 'trailer'`, [t.game_id]);
    expect((await get())?.hasVideo).toBe(false);
    await q(`UPDATE games SET trailer = '{"store":"steam","hls":"https://video.akamai.steamstatic.com/x.m3u8","mp4":null,"webm":null,"poster":null,"page":"p"}' WHERE id = $1`, [t.game_id]);
    expect((await get())?.hasVideo).toBe(true);
    await q(`UPDATE games SET trailer = NULL WHERE id = $1`, [t.game_id]);
    await q(`UPDATE mail_threads SET links = '[{"label":"Videó","url":"https://vimeo.com/123456789"}]' WHERE id = $1`, [t.id]);
    expect((await get())?.hasVideo).toBe(true);
    expect((await pendingForChat()).rules.join('\n')).toMatch(/hasVideo = false/);
    // Dani 2026-12-25: névvel megadott Vimeo-link is videó, ezt nem kérjük újra
    await q(`UPDATE mail_threads SET links = '[{"label":"Videó","url":"https://vimeo.com/user1000001/minta-pitch"}]' WHERE id = $1`, [t.id]);
    expect((await get())?.hasVideo).toBe(true);
    expect((await pendingForChat()).rules.join('\n')).toMatch(/SOHA ne kérd újra/);
  });
});
