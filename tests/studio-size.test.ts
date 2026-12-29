import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { detectDevOutreachEvents, devOutreachAutoTick, ingestDevOutreach, requestDevOutreach } from '@/lib/dev-outreach';
import { gameCards } from '@/lib/game-cards';
import { addLink, createGame, listGames, type ScoutFilter } from '@/lib/games';
import { createIngestKey } from '@/lib/ingest';
import { setMarketGapForTests } from '@/lib/market/sources';
import { decideScout } from '@/lib/scout-vr';
import { checkStudioSizes, isBigStudio, saveStudioLimit, studioLimit } from '@/lib/studio-size';
import { estimateStudio, parseVrdbStudio, studioKey, studioView, usdText, type StudioGame } from '@/lib/studio-size-util';
import { setMarketFetchForTests } from './_steam-reviews';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

const RATIO = { steam: { min: 30, max: 60 }, quest: { min: 50, max: 75 } };
const vrRow = (id: string, name: string, ratings: string, price: string, was = '') => `<tr class="x"><td><a href="/game/${id}-x/${id}">1.</a></td><td><a href="/game/a-b/${id}"><img alt=""/><div>${name}</div><div class="block">1. ${name}</div></a></td>
  <td><a href="/game/a-b/${id}"><span>Very Positive</span><!--[0--><div>4.8★ (${ratings} ratings)</div></a></td><td><div>${was ? '-33%' : ''}<!--x--> ${price} ${was ? `<s>${was}</s>` : ''}</div></td></tr>`;
const STUDIO = (name: string, rows: string) => `<html><h1 class="t">${name}</h1><table><thead><tr><th>#</th></tr></thead>${rows}</table></html>`;

let userId = '', keyId = '', urls: string[] = [];
let routes: [RegExp, () => Response][] = [];
const html = (s: string) => () => new Response(s, { status: 200 });
const json = (o: unknown) => () => new Response(JSON.stringify(o), { status: 200 });
const NONE = () => { routes = [[/vrdb\.app\/studios/, html('<html></html>')], [/search\/results/, json({ items: [] })]]; };
const BIG = () => { routes = [
  [/vrdb\.app\/studios/, html('<a href="/publisher/giant-moth-games-ltd/123456789">GIANT MOTH GAMES LTD</a><a href="/publisher/giant-moth-studio/99">más cég</a>')],
  [/vrdb\.app\/publisher\/giant-moth-games-ltd/, html(STUDIO('GIANT MOTH GAMES LTD', vrRow('6000001', 'Moth One', '85.4K', '$19.99') + vrRow('6000001', 'Moth One', '85.4K', '$19.99') + vrRow('6000002', 'Moth Demo', '9.1K', 'Free')))],
  [/search\/results/, json({ items: [] })]]; };
async function game(name: string, developer: string) {
  const id = await createGame({ name, origin: 'scout', platforms: ['Quest'], vr: true, developer, stage: 'felderitve' });
  await q(`UPDATE games SET scout_profile = $2 WHERE id = $1`, [id, JSON.stringify({ developerType: 'studio', developerName: developer, typeEvidence: null, website: null, prevGames: [], publishers: [], studioFacts: [], potential: '',
    contact: { email: 'biz@moth.example', url: 'https://moth.example/about' }, dropped: 0 })]);
  return id;
}
const inList = async (f: ScoutFilter, id: string) => (await listGames({ scout: f, stage: '', limit: 300 })).some((g) => g.id === id);

beforeAll(async () => { setMarketGapForTests(0); });
beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false); await seed();
  userId = (await q1<{ id: string }>(`SELECT id FROM users WHERE role = 'admin' LIMIT 1`))!.id;
  await createIngestKey(userId, 't');
  keyId = (await q1<{ id: string }>(`SELECT id FROM ingest_keys LIMIT 1`))!.id;
  await q(`UPDATE games SET studio_size_at = now()`);   // a mintaadat játékai ne zavarjanak
  urls = [];
  setMarketFetchForTests((async (u: string) => { urls.push(String(u)); return (routes.find(([re]) => re.test(String(u)))?.[1] ?? (() => new Response('', { status: 404 })))(); }) as unknown as typeof fetch);
});
afterEach(() => setMarketFetchForTests(null));
afterAll(async () => { setMarketGapForTests(400); await closePool(); });

describe('stúdióméret – számítás', () => {
  it('a stúdióoldal sorai: értékelésszám (K is), mostani ár, ingyenes; a kétszer szereplő sor egyszer számít', () => {
    const p = parseVrdbStudio(STUDIO('MOTH &amp; CO LTD', vrRow('6000001', 'A', '85.4K', '$19.99') + vrRow('6000001', 'A', '85.4K', '$19.99') + vrRow('6000002', 'B', '1,204', '$7.99', '$11.99') + vrRow('6000003', 'C', '6', 'Free')));
    expect(p.title).toBe('MOTH & CO LTD');
    expect(p.games.map((g) => [g.name, g.reviews, g.priceUsd, g.free])).toEqual([['A', 85400, 19.99, false], ['B', 1204, 7.99, false], ['C', 6, null, true]]);
  });
  it('becslés: értékelés × szorzó × ár; ingyenes és ismeretlen árú játék nem számít; adat nélkül „ismeretlen”, nem nulla', () => {
    const g = (x: Partial<StudioGame>): StudioGame => ({ store: 'steam', id: '1', name: 'X', reviews: 100, priceUsd: 10, free: false, ...x });
    expect(estimateStudio([g({}), g({ store: 'quest' }), g({ free: true, priceUsd: null }), g({ priceUsd: null }), g({ reviews: null })], RATIO)).toEqual({ min: 80000, max: 135000, mid: 107500, counted: 2, status: 'ismert' });
    expect(estimateStudio([g({ free: true })], RATIO).status).toBe('ismeretlen');
  });
  it('a névből csak a cégforma marad ki; a „Games” és a „Studio” két külön cég lehet', () => {
    expect(studioKey('GIANT MOTH GAMES LTD')).toBe(studioKey('Giant Moth Games, Ltd.'));
    expect(studioKey('Giant Moth Games')).not.toBe(studioKey('Giant Moth Studio'));
  });
  it('szöveg: kerekített nagyságrend, „becslés” felirat, ismeretlen méret', () => {
    expect([usdText(107500), usdText(12_345_678), usdText(995_000), usdText(4200), usdText(85)]).toEqual(['110 ezer USD', '12 millió USD', '1 millió USD', '4,2 ezer USD', '85 USD']);
    expect(studioView(null, 1).text).toBe('még nem néztük meg');
  });
});

describe('stúdióméret – működés', () => {
  it('túl nagy stúdió: külön lista, a kártyán látszik; ugyanannak a stúdiónak a másik játékához nincs új lekérés', async () => {
    BIG();
    const a = await game('Moth Two', 'Giant Moth Games'), b = await game('Moth Three', 'Giant Moth Games Ltd');
    expect(await inList('elemzes', a)).toBe(true);
    const r = await checkStudioSizes(5);
    expect(r).toMatchObject({ checked: 1, reused: 1, failed: 0 });
    expect(urls.filter((u) => /publisher/.test(u)).length).toBe(1);
    for (const id of [a, b]) { expect(await isBigStudio(id)).toBe(true); expect(await inList('nagy', id)).toBe(true); expect(await inList('elemzes', id)).toBe(false); expect(await inList('osszes', id)).toBe(true); }
    const list = await listGames({ scout: 'nagy', stage: '' });
    const card = (await gameCards(list, true)).find((c) => c.id === a)!;
    expect(card.scout!.studio).toMatchObject({ big: true });
    expect(card.scout!.studio!.text).toContain('becslés');
    expect(card.scout!.studio!.details[0]).toContain('Moth One');
    expect((await gameCards(list, false))[0].scout!.studio).toBeNull();   // Olvasó / Közreműködő nem látja
    await saveStudioLimit(500_000_000, userId);
    expect(await studioLimit()).toBe(500_000_000);
    expect(await inList('nagy', a)).toBe(false);
    expect(await inList('elemzes', a)).toBe(true);
  });
  it('a Steam keresője kis- és nagybetűre érzékeny: más írásmóddal is megtaláljuk a stúdió játékait', async () => {
    NONE();
    const quiet = routes.filter(([re]) => !re.test('https://store.steampowered.com/search/results/'));
    routes = [[/developer=TALL%20HERON%20GAMES&/, json({ items: [{ name: 'Heron One', logo: 'https://x.test/steam/apps/990011/a.jpg' }] })], [/developer=Tall%20Heron%20Games&/, json({ items: [{ name: 'Heron Zero', logo: 'https://x.test/steam/apps/990012/a.jpg' }] })], [/search\/results/, json({ items: [] })], ...quiet];
    const a = await game('Heron Two', 'Tall Heron Games');
    await checkStudioSizes(5);
    expect(urls.filter((u) => /developer=/.test(u)).length).toBeLessThanOrEqual(6);
    const src = (await q1<{ s: { sources: { url: string }[] } }>(`SELECT studio_size AS s FROM games WHERE id = $1`, [a]))!.s.sources.map((x) => x.url).join(' ');
    expect(src).toContain('TALL%20HERON%20GAMES');
    expect(src).toContain('Tall%20Heron%20Games');   // a két írásmód találatai összeadódnak
  });
  it('ismeretlen méretnél a játék marad a helyén; kieső forrásnál nem mentünk fél eredményt', async () => {
    NONE();
    const a = await game('Tiny One', 'Tiny Newt');
    await checkStudioSizes(5);
    expect((await q1<{ s: string }>(`SELECT studio_size->>'status' AS s FROM games WHERE id = $1`, [a]))!.s).toBe('ismeretlen');
    expect(await inList('elemzes', a)).toBe(true);
    routes = [[/vrdb\.app\/studios/, () => new Response('', { status: 503 })], [/search\/results/, json({ items: [] })]];
    const b = await game('Tiny Two', 'Other Newt');
    expect(await checkStudioSizes(5)).toMatchObject({ failed: 1, checked: 0 });
    expect(await q1(`SELECT studio_size, studio_size_at IS NOT NULL AS at FROM games WHERE id = $1`, [b])).toMatchObject({ studio_size: null, at: true });
    routes = [[/vrdb\.app/, () => new Response('', { status: 429 })]];
    await game('Tiny Three', 'Third Newt');
    expect((await checkStudioSizes(5)).blocked).toBe(true);
  });
  it('túl nagy stúdiónak a levél magától nem megy ki – se új piszkozat, se a közben nagynak bizonyult', async () => {
    BIG();
    await q(`INSERT INTO app_settings (key, value) VALUES ('dev_outreach.auto', '{"enabled": true, "dailyMax": 10}') ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`);
    const LETTER = (n: string) => ({ subject: `${n} – publishing chat?`, body: `Hi Giant Moth Games team,\n\nWe are Arctavia, a publisher focused on VR games. ${n} caught our eye while browsing upcoming Quest titles.\n\nWould you be open to a short call, and is there a playable build we could try?\n\nBest regards,\nThe Arctavia Team`, contact: null });
    const write = async (n: string) => { const id = await game(n, 'Giant Moth Games'); await decideScout(id, 'erdekel', userId); return { id, req: (await requestDevOutreach(id, userId)).id }; };
    const small = await write('Moth Four');
    expect((await ingestDevOutreach([{ requestId: small.req, ...LETTER('Moth Four') }] as never, keyId)).results[0].ok).toBe(true);
    const at = (id: string) => q1<{ auto_send_at: string | null; status: string; note: string }>(`SELECT auto_send_at, status, note FROM dev_outreach WHERE id = $1`, [id]);
    expect((await at(small.req))!.auto_send_at).not.toBeNull();   // még nem ismert a mérete
    await checkStudioSizes(5);
    const later = await write('Moth Five');
    await checkStudioSizes(5);
    await ingestDevOutreach([{ requestId: later.req, ...LETTER('Moth Five') }] as never, keyId);
    expect(await at(later.req)).toMatchObject({ auto_send_at: null, status: 'piszkozat' });
    expect((await at(later.req))!.note).toContain('Túl nagy');
    expect(await devOutreachAutoTick(new Date(Date.now() + 13 * 3_600_000))).toMatchObject({ queued: 0, skipped: 1 });
    expect(await at(small.req)).toMatchObject({ auto_send_at: null, status: 'piszkozat' });
    expect(await inList('erdekel', small.id)).toBe(true);
  });
});

describe('Érdekel → levél → válasz: a játék végig látszik valahol', () => {
  it('az „Érdekel” játék a Játékok között van, a kiment levél és a válasz után is', async () => {
    NONE();
    const id = await game('Ember Newt', 'Newt Forge');
    await addLink(id, 'https://www.meta.com/experiences/1234567/', { sourceType: 'kezi' });
    await decideScout(id, 'erdekel', userId);
    const req = (await requestDevOutreach(id, userId)).id;
    await q(`UPDATE dev_outreach SET status = 'elkuldve', sent_at = now() - interval '1 day', to_email = 'biz@moth.example', provider_thread_id = 'newt-1' WHERE id = $1`, [req]);
    const t = (await q1<{ id: string }>(`INSERT INTO mail_threads (provider, provider_thread_id, subject, last_message_at) VALUES ('demo', 'newt-1', 'Ember Newt', now()) RETURNING id`))!.id;
    await detectDevOutreachEvents();
    const active = async () => (await listGames({ stage: 'aktiv', limit: 300 })).some((g) => g.id === id);
    expect([await inList('erdekel', id), await active()]).toEqual([true, true]);   // Dani 2026-12-29: az „Érdekel” játék a Játékok között van
    const card = (await gameCards(await listGames({ scout: 'erdekel', stage: '' }), true)).find((c) => c.id === id)!;
    expect(card.scout!.outreach!.status).toBe('elkuldve');
    await q(`INSERT INTO mail_messages (thread_id, provider_message_id, direction, from_addr, to_addrs, subject, body_text, sent_at) VALUES ($1, 'newt-m1', 'in', 'biz@moth.example', '{info@arctavia.games}', 'Re', 'Sure, let us talk.', now())`, [t]);
    await detectDevOutreachEvents();
    expect([await inList('erdekel', id), await active()]).toEqual([false, true]);
  });
});
