import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { videoFromUrl } from '@/lib/featured';
import { questData, setMarketFetchForTests, setMarketGapForTests } from '@/lib/market/sources';
import { fillMissingQuest, refillVideoLinks } from '@/lib/storecheck';
import { mediaForThreads, mediaInLetter } from '@/lib/thread-media';
import { extractLinks } from '@/lib/topics-util';
import { checkVimeoLinks, setVimeoFetchForTests } from '@/lib/vimeo';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/** Dani 2026-12-25 (Body Mind Games): „a videók, Meta page stb. be van ágyazva a levélbe linkekkel, és nem vetted ki a videót”. */
const NAMED = 'https://vimeo.com/user5328146/bmg-pitch';
const META = 'https://www.meta.com/experiences/7758623540824877/';
const BODY = `Pitch materials and playable game:\n\n   - Studio pitch video (3 minutes)\n   <${NAMED}>\n   - Gameplay showreel\n<https://vimeo.com/user5328146/bmg-gameplay>\n   - Groovy Labs - Meta Store\n\n<${META}>\n   - Groovy Labs website\n<https://www.groovylabsgame.com/>`;
const GAME = `<link rel="canonical" href="https://vrdb.app/game/groovy-labs/7758623540824877"/><meta property="og:image" content="https://static2.vrdb.app/i.webp"><video poster="https://static2.vrdb.app/images/p.webp"><source src="https://static2.vrdb.app/videos/abc.mp4"/></video>`;
const page = (id: string, t: string) => `<meta property="og:url" content="https://vimeo.com/${id}"><meta property="og:title" content="${t}"><meta property="og:image" content="https://i.vimeocdn.com/video/1-d?f=webp&amp;amp;region=us"><meta name="twitter:player" content="https://player.vimeo.com/video/${id}?h=701ef04202">`;
let th = '';
let calls: string[] = [];
function vimeo(playerStatus: number) {
  calls = [];
  setVimeoFetchForTests(async (u) => {
    calls.push(u);
    if (u === NAMED) return new Response(null, { status: 301, headers: { location: '/1257244448' } });
    if (u.endsWith('/bmg-gameplay')) return new Response(null, { status: 301, headers: { location: 'https://evil.example/1257243923' } });
    if (u === 'https://vimeo.com/1257244448') return new Response(page('1257244448', 'Body Mind Games - Pitch'));
    if (u.startsWith('https://player.vimeo.com/')) return new Response('', { status: playerStatus });
    return new Response('', { status: 429 });
  });
}

beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  await q(`UPDATE mail_threads SET store_check = NULL, links = '[]'`);
  await q(`DELETE FROM game_links WHERE kind = 'trailer'`);
  th = (await q1<{ id: string }>(`SELECT id FROM mail_threads WHERE hidden_at IS NULL AND category = 'normal' AND NOT internal ORDER BY id LIMIT 1`))!.id;
  await q(`UPDATE mail_threads SET game_id = NULL, is_pitch = true, links = $2 WHERE id = $1`, [th, JSON.stringify(extractLinks(BODY))]);
  setMarketGapForTests(0);
});
afterEach(() => { setVimeoFetchForTests(null); setMarketFetchForTests(null); });
afterAll(closePool);

describe('Vimeo-linkek a levélben', () => {
  it('a névvel megadott link is videó (addig link); profil, csatorna, album nem; a nem listázott videó kulcsa megmarad', () => {
    expect(videoFromUrl(NAMED)).toMatchObject({ kind: 'vimeo', id: 'user5328146/bmg-pitch', page: NAMED, noEmbed: true });
    for (const u of ['https://vimeo.com/user5328146', 'https://vimeo.com/channels/staffpicks', 'https://vimeo.com/showcase/abc', 'https://vimeo.com/user5328146/videos', 'https://evil.example/user5328146/bmg-pitch']) expect(videoFromUrl(u)).toBeNull();
    expect(videoFromUrl('https://vimeo.com/76979871')).toMatchObject({ id: '76979871', src: 'https://player.vimeo.com/video/76979871?autoplay=1&muted=1&loop=1&playsinline=1' });
    expect(videoFromUrl('https://vimeo.com/76979871/701ef04202')).toMatchObject({ id: '76979871', src: expect.stringContaining('?h=701ef04202&') });
    expect(videoFromUrl('https://vimeo.com/channels/staffpicks/76979871')).toMatchObject({ id: '76979871' });
  });
  it('ellenőrzés előtt is látszik link; engedélyezett beágyazásnál lejátszó, letiltottnál borítókép + link; idegen címre nem megy tovább', async () => {
    expect((await mediaForThreads([th])).get(th)!.videos).toHaveLength(2);
    vimeo(200);
    expect(await checkVimeoLinks()).toBe(1);
    expect(calls.some((c) => c.includes('evil.example'))).toBe(false);
    let v = (await mediaForThreads([th])).get(th)!.videos[0];
    expect(v).toMatchObject({ id: '1257244448', title: 'Body Mind Games - Pitch', poster: 'https://i.vimeocdn.com/video/1-d?f=webp&region=us', src: expect.stringContaining('/1257244448?h=701ef04202&') });
    expect(v).not.toHaveProperty('noEmbed');
    await q(`UPDATE vimeo_videos SET checked_at = now() - interval '8 days'`);
    vimeo(403);
    await checkVimeoLinks();
    v = (await mediaForThreads([th])).get(th)!.videos[0];
    expect(v).toMatchObject({ noEmbed: true, page: NAMED, poster: expect.stringContaining('i.vimeocdn.com') });
    expect(await checkVimeoLinks()).toBe(0);                 // friss adatnál nincs új kérés
  });
  it('elutasításnál a korábbi adat megmarad', async () => {
    vimeo(200); await checkVimeoLinks();
    await q(`UPDATE vimeo_videos SET checked_at = now() - interval '8 days'`);
    setVimeoFetchForTests(async () => new Response('', { status: 429 }));
    await checkVimeoLinks();
    expect((await q1<{ e: boolean }>(`SELECT embeddable AS e FROM vimeo_videos WHERE url = $1`, [NAMED]))!.e).toBe(true);
  });
  it('sok linknél a videó és a bolt nem esik ki; a régi leveleknél pótoljuk', async () => {
    const many = `${Array.from({ length: 7 }, (_, i) => `https://site${i}.example/x`).join('\n')}\n${BODY}`;
    const l = extractLinks(many);
    expect(l).toHaveLength(6);
    expect(l.map((x) => x.url)).toEqual(expect.arrayContaining([NAMED, META]));
    await q(`UPDATE mail_messages SET body_text = $2 WHERE thread_id = $1 AND direction = 'in'`, [th, many]);
    await q(`UPDATE mail_threads SET links = $2 WHERE id = $1`, [th, JSON.stringify(Array.from({ length: 6 }, (_, i) => ({ label: `site${i}.example`, url: `https://site${i}.example/x` })))]);
    expect(await refillVideoLinks()).toBe(1);
    expect(await refillVideoLinks()).toBe(0);
    expect((await mediaForThreads([th])).get(th)!.videos).toHaveLength(2);
  });
  it('a levél oldalán játék-adatlap nélkül is látszik a videó; belső levélnél nem', async () => {
    await q(`UPDATE mail_threads SET is_pitch = false WHERE id = $1`, [th]);
    expect((await mediaForThreads([th])).size).toBe(0);
    expect((await mediaInLetter(th))!.videos).toHaveLength(2);
    await q(`UPDATE mail_threads SET internal = true WHERE id = $1`, [th]);
    expect(await mediaInLetter(th)).toBeNull();
  });
});

describe('Meta Quest-link: az azonosító a mérvadó', () => {
  const market = (hit: boolean) => { calls = []; setMarketFetchForTests((async (u: string) => { calls.push(String(u)); return hit && String(u) === 'https://vrdb.app/game/x/7758623540824877' ? new Response(GAME) : new Response('', { status: 404 }); }) as never); };
  it('a téma nem a játék neve, és még nincs értékelés: a trailer így is megvan', async () => {
    market(true);
    const r = await questData('VR Publishing Partnership', '7758623540824877');
    expect(r.data).toMatchObject({ vrdbUrl: 'https://vrdb.app/game/groovy-labs/7758623540824877', trailer: { mp4: 'https://static2.vrdb.app/videos/abc.mp4' }, rating: null });
    expect(calls).toHaveLength(1);
  });
  it('más játék oldalát nem fogadja el', async () => {
    setMarketFetchForTests((async () => new Response(GAME)) as never);
    expect((await questData('X', '1111111111')).data).toBeNull();
  });
  it('a régi levelek hiányzó adata pótlódik, és a lejátszható trailer jön elöl; amit nem ismer, hetente nézi', async () => {
    const sc = { key: 'k', at: '', verdict: 'bizonytalan', reason: '', similar: [], items: [{ store: 'Meta Quest', url: META, quest: null }] };
    await q(`UPDATE mail_threads SET store_check = $2 WHERE id = $1`, [th, JSON.stringify(sc)]);
    market(false);
    expect(await fillMissingQuest()).toBe(0);
    market(true);
    expect(await fillMissingQuest()).toBe(0);
    expect(calls).toHaveLength(0);
    await q(`UPDATE mail_threads SET store_check = $2 WHERE id = $1`, [th, JSON.stringify(sc)]);
    expect(await fillMissingQuest()).toBe(1);
    const m = (await mediaForThreads([th])).get(th)!;
    expect(m.videos[0]).toMatchObject({ kind: 'store', store: 'quest', mp4: 'https://static2.vrdb.app/videos/abc.mp4' });
    expect(m.videos).toHaveLength(3);
  });
});
