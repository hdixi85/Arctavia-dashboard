import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q } from '@/lib/db';
import { gameCards } from '@/lib/game-cards';
import { createGame, listGames } from '@/lib/games';
import { items, kpiList } from '@/lib/overview';
import { mediaForThreads } from '@/lib/thread-media';
import { videoFromUrl } from '@/lib/featured';
import { firstSentence, statusForThreads } from '@/lib/thread-status';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/** Kis videó a „válaszra vár” kártyákon (Dani 2026-12-22): csak játékról szóló levelezésnél, ugyanaz a forrás, mint a Játékok kártyáin. */
const YT = { label: 'Videó', url: 'https://www.youtube.com/watch?v=abcdefghijk' };
const STEAM = { store: 'steam', url: 'https://store.steampowered.com/app/7/', steam: { appId: 7, name: 'X', url: 'https://store.steampowered.com/app/7/', genres: [], vr: true, screenshot: 'https://img.example/s.jpg',
  trailer: { hls: 'https://video.example/x.m3u8', mp4: null, webm: null, poster: null } } };
const check = (i: unknown[]) => JSON.stringify({ key: 't', at: '', verdict: 'erdemes', reason: '', similar: [], items: i });
let pitch = '', other = '';

beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  const rows = await q<{ id: string }>(`SELECT id FROM mail_threads WHERE hidden_at IS NULL AND category = 'normal' AND state = 'valaszra_var' ORDER BY id LIMIT 2`);
  pitch = rows[0].id; other = rows[1].id;
  await q(`UPDATE mail_threads SET store_check = NULL, links = '[]', game_id = NULL, is_pitch = (id = $1)`, [pitch]);
});
afterAll(closePool);

describe('YouTube lejátszási lista (Dani 2026-12-22)', () => {
  it('a levélben linkelt lista is videó; a sima videó marad videó, más YouTube-oldal nem', () => {
    const v = videoFromUrl('https://youtube.com/playlist?list=PLabcdefghi1&si=x');
    expect(v).toMatchObject({ kind: 'youtube', list: true, id: 'PLabcdefghi1' });
    expect((v as { src: string }).src).toContain('/embed/videoseries?list=PLabcdefghi1&');
    expect(videoFromUrl('https://www.youtube.com/watch?v=abcdefghijk&list=PLabcdefghi1')).not.toHaveProperty('list');
    expect(videoFromUrl('https://www.youtube.com/playlist?list=<x>')).toBeNull();
    expect(videoFromUrl('https://www.youtube.com/@valaki')).toBeNull();
  });
});

describe('állás egy mondatban (Dani 2026-12-22)', () => {
  it('első mondat: rövidítés és sorszám nem mondatvég; a túl hosszú szóhatáron vágva', () => {
    expect(firstSentence('Finanszírozást kérnek, pl. Unity-fejlesztésre. A demó kész.')).toBe('Finanszírozást kérnek, pl. Unity-fejlesztésre.');
    expect(firstSentence('A megjelenés december 3. Budapesten lesz. Más.')).toBe('A megjelenés december 3. Budapesten lesz.');
    expect(firstSentence('Egy mondat pont nélkül')).toBe('Egy mondat pont nélkül');
    expect(firstSentence('szó '.repeat(100)).length).toBeLessThanOrEqual(241);
  });
  it('a legutóbbi levélről írt összefoglaló az első; régi összefoglaló jelölve; nélküle csak tény', async () => {
    const t = (await q<{ last_message_id: string }>(`SELECT last_message_id FROM mail_threads WHERE id = $1`, [pitch]))[0];
    await q(`DELETE FROM briefing_items`); await q(`UPDATE mail_threads SET recap = NULL`);
    const get = async () => (await statusForThreads([pitch])).get(pitch)!;
    const dir = (await q<{ direction: string }>(`SELECT direction FROM mail_messages WHERE id = $1`, [t.last_message_id]))[0].direction;
    const n = (await q<{ i: number; o: number }>(`SELECT count(*) FILTER (WHERE direction = 'in')::int AS i, count(*) FILTER (WHERE direction = 'out')::int AS o FROM mail_messages WHERE thread_id = $1`, [pitch]))[0];
    const s0 = await get();
    expect(s0.text).toBe(dir === 'out' ? 'Mi írtunk utoljára, a válaszukra várunk.' : n.o ? 'Korábban már írtunk nekik, most ők válaszoltak.' : 'Új levél, még nem írtunk nekik.');
    expect(s0.facts.startsWith(`${n.i + n.o} levél · ${dir === 'out' ? 'mi írtunk' : 'ők írtak'} utoljára`)).toBe(true);
    await q(`UPDATE mail_threads SET recap = $2 WHERE id = $1`, [pitch, JSON.stringify({ text: 'Régi összefoglaló a levelezésről. Második.', messageId: 'regi' })]);
    expect(await get()).toMatchObject({ text: 'Régi összefoglaló a levelezésről.', stale: true });
    await q(`INSERT INTO briefing_items (thread_id, last_message_id, data, source) VALUES ($1, $2, $3, 'chat')`, [pitch, t.last_message_id, JSON.stringify({ summary: 'Finanszírozást kérnek a játékhoz. Demó van.' })]);
    expect(await get()).toMatchObject({ text: 'Finanszírozást kérnek a játékhoz.', stale: false });
    expect((await kpiList('valaszra')).find((r) => r.id === pitch)!.status!.text).toBe('Finanszírozást kérnek a játékhoz.');
    expect((await statusForThreads([])).size).toBe(0);
  });
});

describe('levélkártya videója', () => {
  it('bolti trailer elöl, utána a levélben linkelt videó; a listán és a Ma kártyáján is ott van', async () => {
    await q(`UPDATE mail_threads SET store_check = $2, links = $3 WHERE id = $1`, [pitch, check([STEAM]), JSON.stringify([YT, YT])]);
    const m = (await mediaForThreads([pitch, other])).get(pitch)!;
    expect(m.videos.map((v) => v.kind)).toEqual(['store', 'youtube']);
    expect(m.image).toBe('https://img.example/s.jpg');
    const v = await kpiList('valaszra');
    expect(v.find((r) => r.id === pitch)!.media!.videos).toHaveLength(2);
    expect(v.find((r) => r.id === other)!.media).toBeUndefined();
    const it0 = await items(50);
    expect(it0.find((x) => x.id === pitch)!.media!.videos).toHaveLength(2);
    expect(it0.find((x) => x.id === other)!.media).toBeNull();
  });

  it('nem játékról szóló levél videója nem kerül ki; videó nélkül (csak képpel) nincs doboz', async () => {
    await q(`UPDATE mail_threads SET links = $2 WHERE id = $1`, [other, JSON.stringify([YT])]);
    await q(`UPDATE mail_threads SET store_check = $2 WHERE id = $1`, [pitch, check([{ ...STEAM, steam: { ...STEAM.steam, trailer: null } }])]);
    expect((await mediaForThreads([pitch, other])).size).toBe(0);
    expect((await mediaForThreads([])).size).toBe(0);
  });

  it('játékról szóló levélnél, ha nincs videó, a kártya ezt jelzi; más levélnél nem', async () => {
    const row = async (id: string) => (await kpiList('valaszra')).find((r) => r.id === id)!;
    expect((await row(pitch)).noVideo).toBe(true);
    expect((await row(other)).noVideo).toBeUndefined();
    const it0 = await items(50);
    expect([it0.find((x) => x.id === pitch)!.noVideo, it0.find((x) => x.id === other)!.noVideo]).toEqual([true, false]);
    await q(`UPDATE mail_threads SET links = $2 WHERE id = $1`, [pitch, JSON.stringify([YT])]);
    expect((await row(pitch)).noVideo).toBeUndefined();
    expect((await items(50)).find((x) => x.id === pitch)!.noVideo).toBe(false);
  });

  it('ha a levélben nincs, a játék adatlapjának trailere jön – ugyanaz, mint a Játékok kártyáján; törölt adatlapé nem', async () => {
    const g = await createGame({ name: 'Videós Játék', origin: 'kezi', platforms: ['PC'], vr: false });
    await q(`UPDATE mail_threads SET game_id = $2 WHERE id = $1`, [other, g]);
    await q(`UPDATE games SET trailer = $2 WHERE id = $1`, [g, JSON.stringify({ store: 'steam', hls: null, mp4: 'https://video.example/y.mp4', webm: null, poster: null, page: 'https://store.steampowered.com/app/8/' })]);
    const m = (await mediaForThreads([other])).get(other)!;
    expect(m.name).toBe('Videós Játék');
    const card = (await gameCards((await listGames({})).filter((x) => x.id === g), true))[0];
    expect(m.videos).toEqual(card.videos);
    await q(`UPDATE games SET deleted_at = now() WHERE id = $1`, [g]);
    expect((await mediaForThreads([other])).size).toBe(0);
  });
});
