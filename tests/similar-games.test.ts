import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { createGame } from '@/lib/games';
import { setMarketGapForTests } from '@/lib/market/sources';
import { setMarketFetchForTests } from './_steam-reviews';
import type { Role } from '@/lib/permissions';
import { excludedPeers, setPeerExclusion } from '@/lib/ps-peers';
import { CHAT_DIM_KEYS, getPsSettings, ingestScores, latestScore, publicScore, rescore, RUBRIC_VERSION, savePsSettings, scoresForChat, SettingsIn, threadsToScore } from '@/lib/publisher-score';
import { ownCalibration } from '@/lib/ps-data';
import { similarForGame } from '@/lib/similar-games';
import { similarView } from '@/lib/similar-view';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh() {} }) }));

/** 4. rész – 3 hasonló játék + becsült eladás az értékelésszámból (Dani 2026-12-20 / 12-22; migráció 110). */
type A = { id: string; role: Role; tabs: string[] };
let admin: A, mark: A, viewer: A, thread: string, game: string;
const APPS: Record<string, { name: string; reviews: number; vr: boolean }> = {
  '101': { name: 'Alpha', reviews: 1000, vr: true }, '102': { name: 'Beta', reviews: 2000, vr: true }, '103': { name: 'Gamma', reviews: 3000, vr: true },
  '104': { name: 'Delta', reviews: 1500, vr: true }, '105': { name: 'Flat', reviews: 900, vr: false },
};
beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  setMarketFetchForTests((async (url: string | URL) => {
    const u = String(url);
    const app = /appdetails\?.*appids=(\d+)/.exec(u)?.[1];
    if (app && APPS[app]) return new Response(JSON.stringify({ [app]: { success: true, data: { name: APPS[app].name, is_free: false,
      price_overview: { final_formatted: '$20', initial: 2000, final: 2000, currency: 'USD', discount_percent: 0 }, release_date: { date: '1 Jan, 2025' }, genres: [],
      categories: APPS[app].vr ? [{ description: 'VR Only' }] : [{ description: 'Single-player' }] } } }));
    const rv = /appreviews\/(\d+)/.exec(u)?.[1];
    if (rv && APPS[rv]) return new Response(JSON.stringify({ success: 1, query_summary: { total_reviews: APPS[rv].reviews, total_positive: Math.round(APPS[rv].reviews * 0.9), total_negative: 0 } }));
    return new Response('', { status: 404 });
  }) as unknown as typeof fetch);
  const u = await q<{ id: string; email: string }>(`SELECT id, email FROM users`);
  admin = { id: u.find((x) => x.email === 'dani@arctavia.games')!.id, role: 'admin', tabs: [] };
  mark = { id: u.find((x) => x.email === 'mark.ablonczy@arctavia.games')!.id, role: 'csapattag', tabs: [] };
  viewer = { id: (await q1<{ id: string }>(`INSERT INTO users (email, name, password_hash, role) VALUES ('o@example.com', 'Olvasó', 'x', 'olvaso') RETURNING id`))!.id, role: 'olvaso', tabs: [] };
  game = await createGame({ name: 'Rustwood Tactics', origin: 'kezi' });
  thread = (await threadsToScore(50))[0].threadId;
  await q(`UPDATE mail_threads SET game_id = $2 WHERE id = $1`, [thread, game]);
}, 30000);
afterEach(() => setMarketFetchForTests(null));
afterAll(closePool);

const nodata = Object.fromEntries(CHAT_DIM_KEYS.map((k) => [k, { rating: null, quote: '', note: '' }]));
async function score(ids: string[], extra: Record<string, unknown> = {}) {
  const t = (await scoresForChat()).threads.find((x) => x.threadId === thread)!;
  const r = await ingestScores({ scores: [{ providerThreadId: t.providerThreadId, basisKey: t.basisKey, gameName: 'Rustwood Tactics', dims: nodata,
    peers: ids.map((id) => ({ store: 'steam', id, name: APPS[id].name, why: `Hasonló harc, 500 pálya (${APPS[id].name})` })), market: { chance: 'Van rá kereslet, 10000 vevő.', risk: 'Telített zsáner.' }, ...extra }] } as never, admin.id);
  expect(JSON.stringify(r)).toContain('"ok":true');
}
const inQueue = async () => (await threadsToScore(500)).some((x) => x.threadId === thread);

describe('3 hasonló játék', () => {
  it('a szerver a boltból ellenőriz, 3-at tart meg; a szövegekből a szám kimarad; becsült eladás csak adminnak', async () => {
    expect(RUBRIC_VERSION).toBe(6);
    await score(['101', '102', '103', '104']);
    const s = (await latestScore(thread))!;
    expect(s.facts.peers!.used.map((x) => [x.name, x.reviews])).toEqual([['Alpha', 1000], ['Beta', 2000], ['Gamma', 3000]]);
    expect(JSON.stringify([s.facts.peers, s.facts.market])).not.toMatch(/500 pálya|10000/);
    expect(s.facts.market!.risk).toBe('Telített zsáner.');
    expect(similarView(s.facts, true)!.sales).toMatchObject({ min: 30, max: 60, from: 'feltetelezes', perGame: [{ id: '101', low: 30000, high: 60000 }, {}, {}] });
    expect(similarView(s.facts, false)!.sales).toBeNull();
    expect(JSON.stringify(publicScore(s))).not.toMatch(/peerSales|salesRatio|30000/);
    expect((await similarForGame(game, true))!.games).toHaveLength(3);
    expect((await similarForGame(game, false))!.sales).toBeNull();
    expect(await inQueue()).toBe(false);
  });

  it('„Nem hasonló”: a tartalék lép be; ha elfogy, a Claude újat keres (egyszer), a kidobottat megkapja listában; visszavonható; csak Admin / Csapattag', async () => {
    await score(['101', '102', '103', '104']);
    const drop = (id: string, exclude = true) => setPeerExclusion({ threadId: thread, store: 'steam', id, name: APPS[id].name, exclude }, mark);
    await expect(setPeerExclusion({ threadId: thread, store: 'steam', id: '101', name: '', exclude: true }, viewer)).rejects.toThrow();
    expect((await drop('102')).threads).toContain(thread);
    expect((await rescore(thread, { source: 'app', reason: 'x' })).changed).toBe(true);
    expect((await latestScore(thread))!.facts.peers!.used.map((x) => x.id)).toEqual(['101', '103', '104']);
    expect(await inQueue()).toBe(false);                                                            // van még 3
    await drop('101');
    await rescore(thread, { source: 'app', reason: 'x' });
    expect((await latestScore(thread))!.facts.peers!.used).toHaveLength(2);
    expect(await inQueue()).toBe(true);
    expect((await scoresForChat()).threads.find((x) => x.threadId === thread)!.excludedPeers!.sort()).toEqual(['steam:101', 'steam:102']);
    await score(['101', '103', '104']);                                                             // a kidobottat újra megadta → nem számít
    expect((await latestScore(thread))!.facts.peers!.used.map((x) => x.id)).toEqual(['103', '104']);
    expect(await inQueue()).toBe(false);                                                            // megpróbálta, nincs több → nem kérjük végtelenül
    await drop('101', false);
    expect([...await excludedPeers(thread, null)]).toEqual(['steam:102']);
    await rescore(thread, { source: 'app', reason: 'x' });
    expect((await latestScore(thread))!.facts.peers!.used).toHaveLength(3);
    // a játék adatlapjáról is ugyanaz a lista
    await setPeerExclusion({ gameId: game, store: 'steam', id: '103', name: 'Gamma', exclude: true }, admin);
    expect([...await excludedPeers(thread, null)].sort()).toEqual(['steam:102', 'steam:103']);
  });

  it('saját arány csak teljes eladási adatból: 1 alatti vagy a megjelenés után jóval kezdődő adat nem kalibrál', async () => {
    const own = await createGame({ name: 'Own VR', origin: 'kezi' });
    await q(`INSERT INTO game_links (game_id, kind, url, norm_url, external_id, source_type) VALUES ($1, 'steam', 'https://store.steampowered.com/app/777', 'steam:777', '777', 'kezi')`, [own]);
    await q(`INSERT INTO game_metrics (game_id, store, day, reviews_total, fetched_at) VALUES ($1, 'steam', current_date, 100, now())`, [own]);
    await q(`INSERT INTO ps_store_cache (store, ext_id, data, note) VALUES ('steam', '777', '{"releaseOn": "2025-01-10", "listUsd": 20}', '')`);
    const set = async (month: string, units: number) => { await q(`DELETE FROM sales_monthly WHERE game_id = $1`, [own]);
      await q(`INSERT INTO sales_monthly (game_id, platform, month, units, net, currency) VALUES ($1, 'steam', $2, $3, 1000, 'USD')`, [own, month, units]);
      return (await ownCalibration()).steam.games.find((g) => g.gameId === own)!.ratio; };
    expect(await set('2025-01-01', 4000)).toBe(40);
    expect(await set('2025-01-01', 60)).toBeNull();
    expect(await set('2025-09-01', 4000)).toBeNull();
  });

  it('régi, hiányos pont-adat mellett sem omlik össze a táblázat', async () => {
    const { renderToString } = await import('react-dom/server');
    const { createElement } = await import('react');
    const { SimilarGames } = await import('@/components/SimilarGames');
    const v = similarView({ peers: { store: 'steam', used: [{ store: 'steam', reviews: 40 }, { store: 'steam', reviews: 60 }] } } as never, true)!;
    expect(renderToString(createElement(SimilarGames, { v, target: { gameId: game }, canEdit: true }))).toContain('40');
    expect(similarView({ peers: {} } as never, true)).toBeNull();
  });

  it('beállítás: a szorzó átírható (alsó ≤ felső), a régi mentett beállítás mellett Dani számai érvényesek', async () => {
    await score(['101', '102', '103']);
    const s = await getPsSettings();
    expect([s.sprSteamMin, s.sprSteamMax, s.sprQuestMin, s.sprQuestMax]).toEqual([30, 60, 50, 75]);
    expect(SettingsIn.safeParse({ ...s, sprSteamMin: 120 }).success).toBe(false);
    await savePsSettings(SettingsIn.parse({ ...s, sprSteamMin: 75, sprSteamMax: 100 }), admin.id);
    expect((await rescore(thread, { source: 'app', reason: 'x' })).changed).toBe(true);
    expect((await latestScore(thread))!.facts.own!.peerSales![0]).toEqual({ id: '101', low: 75000, high: 100000 });
  });
});
