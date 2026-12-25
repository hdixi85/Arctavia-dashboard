import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { createGame, mergeGames } from '@/lib/games';
import { addCompetitor, competitorView, refreshCompetitors } from '@/lib/games/competitors';
import { getThresholds, setThresholds } from '@/lib/games/competitor-alerts';
import { DEFAULT_THRESHOLDS, detectAlerts, releaseAge, windowPct, type CountSnap } from '@/lib/games/competitor-util';
import { parseSteamDate, setMarketGapForTests } from '@/lib/market/sources';
import { setMarketFetchForTests } from './_steam-reviews';
import { setPushSenderForTests } from '@/lib/push';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/** Leírás 7.1, 3. rész: lista/akciós ár külön, időablakos pozitív %, megjelenés óta eltelt idő, hivatalos bejelentések, jelzések duplikáció nélkül. */
let userId = '';
let news: { gid: string; title: string; url: string; date: number; feedname: string; feed_type: number }[] = [];
let reviews: [number, number] = [9000, 1000];
const now = () => Math.floor(Date.now() / 1000);
beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  userId = (await q1<{ id: string }>(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`))!.id;
  news = [{ gid: '100', title: 'Patch 1.0.1', url: 'https://store.steampowered.com/news/app/1079800/view/100', date: now() - 40 * 86400, feedname: 'steam_community_announcements', feed_type: 1 },
    { gid: '99', title: 'Third-party review', url: 'https://example.com/x', date: now() - 1000, feedname: 'pcgamer', feed_type: 0 }];
  reviews = [9000, 1000];
  setMarketGapForTests(0);
  setPushSenderForTests(async () => undefined);
  setMarketFetchForTests((async (u: string) => {
    if (u.includes('ISteamNews')) return new Response(JSON.stringify({ appnews: { appid: 1079800, newsitems: news } }));
    if (u.includes('appdetails')) return new Response(JSON.stringify({ 1079800: { success: true, data: { name: 'Pistol Whip', release_date: { date: 'Nov 7, 2019', coming_soon: false },
      price_overview: { currency: 'USD', initial: 2499, final: 1249, discount_percent: 50, initial_formatted: '$24.99', final_formatted: '$12.49' }, genres: [], categories: [{ description: 'VR Only' }] } } }));
    if (u.includes('appreviews/1079800')) return new Response(JSON.stringify({ success: 1, query_summary: { total_reviews: reviews[0] + reviews[1], total_positive: reviews[0], total_negative: reviews[1] } }));
    return new Response('', { status: 404 });
  }) as unknown as typeof fetch);
});
afterEach(() => { setMarketFetchForTests(null); setPushSenderForTests(null); });
afterAll(closePool);

const day = (ago: number) => new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10);
const snap = (ago: number, pos: number, neg: number): CountSnap => ({ day: day(ago), total: pos + neg, positive: pos, negative: neg });

describe('tiszta számítások', () => {
  it('Steam-dátum: csak napra pontos dátumból (negyedév, „hamarosan” → null)', () => {
    expect(parseSteamDate('May 21, 2019')).toBe('2019-05-21');
    expect(parseSteamDate('21 May, 2019')).toBe('2019-05-21');
    expect(parseSteamDate('Sept 3, 2024')).toBe('2024-09-03');
    expect(parseSteamDate('Q1 2025')).toBeNull();
    expect(parseSteamDate('Coming soon')).toBeNull();
    expect(parseSteamDate('Feb 30, 2024')).toBeNull();
    expect(parseSteamDate(null)).toBeNull();
  });
  it('időablakos pozitív % a pillanatkép-különbségből; negatív különbségnél (törlés) null', () => {
    expect(windowPct([snap(31, 900, 100), snap(0, 960, 140)], 30)).toMatchObject({ pct: 60, n: 100 });
    expect(windowPct([snap(10, 900, 100), snap(0, 960, 140)], 30)).toBeNull();   // nincs elég régi pillanatkép
    expect(windowPct([snap(31, 900, 100), snap(0, 890, 140)], 30)).toBeNull();
  });
  it('megjelenés óta: csak a tűréshatáron belüli valódi pillanatkép', () => {
    const rel = day(40);
    const r = releaseAge([snap(33, 10, 0), snap(9, 50, 5)], rel);
    expect(r.find((x) => x.offset === 7)!.total).toBe(10);
    expect(r.find((x) => x.offset === 30)!.total).toBe(55);   // 31. nap, tűrés ±3
    expect(r.find((x) => x.offset === 90)!.total).toBeNull();
    expect(releaseAge([snap(1, 1, 1)], null).every((x) => x.total === null)).toBe(true);
  });
  it('jelzés-szabályok: romlás / javulás / megugrás, kis mintára és kikapcsolva nem', () => {
    const t = DEFAULT_THRESHOLDS;
    expect(detectAlerts([snap(31, 900, 100), snap(0, 930, 170)], t).map((a) => a.kind)).toEqual(['ertekeles_romlas']);   // 30%, összesen ~84,5%
    expect(detectAlerts([snap(31, 500, 500), snap(0, 590, 510)], t).map((a) => a.kind)).toEqual(['ertekeles_javulas']);
    expect(detectAlerts([snap(31, 900, 100), snap(0, 905, 110)], t)).toEqual([]);   // 15 új értékelés < 30
    expect(detectAlerts([snap(31, 900, 100), snap(0, 930, 170)], { ...t, enabled: false })).toEqual([]);
    const jump = [snap(40, 1000, 0), snap(7, 1040, 0), snap(0, 1100, 0)];   // előtte ~8,5/hét, most 60/hét
    expect(detectAlerts(jump, t).map((a) => a.kind)).toEqual(['ertekeles_ugras']);
    expect(detectAlerts([snap(40, 1000, 0), snap(20, 1040, 0), snap(0, 1100, 0)], t)).toEqual([]);   // ritka pillanatkép: nem jelez
  });
});

describe('gyűjtés és jelzések', () => {
  async function setup() {
    const own = await createGame({ name: 'Frost Arena', origin: 'kezi' });
    const r = await addCompetitor(own, { url: 'https://store.steampowered.com/app/1079800/' }, userId);
    return { own, comp: r.competitorId };
  }
  const alerts = async (own: string) => q<{ kind: string; title: string }>(`SELECT kind, title FROM competitor_alerts WHERE game_id = $1 ORDER BY created_at`, [own]);

  it('ár külön mezőben, megjelenési nap, bejelentések (csak hivatalos); első gyűjtéskor nincs jelzés', async () => {
    const { own, comp } = await setup();
    await refreshCompetitors(own, userId);
    const m = (await q1<{ list_price: string; final_price: string; discount_pct: number; currency: string }>(`SELECT list_price, final_price, discount_pct, currency FROM game_metrics WHERE game_id = $1 ORDER BY day DESC LIMIT 1`, [comp]))!;
    expect([Number(m.list_price), Number(m.final_price), m.discount_pct, m.currency]).toEqual([24.99, 12.49, 50, 'USD']);
    expect((await q1<{ release_on: string }>(`SELECT release_on FROM games WHERE id = $1`, [comp]))!.release_on).toBe('2019-11-07');
    expect((await q(`SELECT gid FROM game_announcements WHERE game_id = $1`, [comp])).map((x) => (x as { gid: string }).gid)).toEqual(['100']);
    expect(await alerts(own)).toEqual([]);
    const v = (await competitorView(own))!;
    const c = v.active[0];
    expect(c.steam!.price).toEqual({ currency: 'USD', list: 24.99, final: 12.49, discountPct: 50 });
    expect(c.releaseOn).toBe('2019-11-07');
    expect(c.announcements[0].title).toBe('Patch 1.0.1');
  });

  it('új hivatalos bejelentés → egy jelzés + értesítés a belső csapatnak; ismételt frissítésnél nincs duplikáció', async () => {
    const { own } = await setup();
    await refreshCompetitors(own, userId);
    news = [{ gid: '101', title: 'Big Update 2.0', url: 'https://store.steampowered.com/news/app/1079800/view/101', date: now() - 3600, feedname: 'steam_community_announcements', feed_type: 1 }, ...news];
    await refreshCompetitors(own, userId);
    await refreshCompetitors(own, userId);
    const a = await alerts(own);
    expect(a.map((x) => x.kind)).toEqual(['uj_bejelentes']);
    expect(a[0].title).toContain('Pistol Whip');
    const nt = await q<{ role: string }>(`SELECT u.role FROM notifications n JOIN users u ON u.id = n.user_id WHERE n.title = $1`, [a[0].title]);
    expect(nt.length).toBeGreaterThan(0);
    expect(nt.every((x) => ['admin', 'csapattag'].includes(x.role))).toBe(true);
    expect((await competitorView(own))!.alerts).toHaveLength(1);
  });

  it('értékelés-romlás jelzés valódi pillanatképből; 14 napon belül nem ismétlődik; kikapcsolva nincs', async () => {
    const { own, comp } = await setup();
    await q(`INSERT INTO game_metrics (game_id, store, day, reviews_total, positive, negative) VALUES ($1, 'steam', current_date - 31, 9800, 8900, 900)`, [comp]);
    await refreshCompetitors(own, userId);   // 9000/1000 most: az utolsó 30 nap 100 pozitív / 100 negatív = 50%, összesen 90%
    expect((await alerts(own)).map((x) => x.kind)).toEqual(['ertekeles_romlas']);
    reviews = [9001, 1100];
    await refreshCompetitors(own, userId);
    expect(await alerts(own)).toHaveLength(1);
    const v = (await competitorView(own))!;
    expect(v.active[0].steam!.recent30).toMatchObject({ n: 301 });
    await setThresholds({ ...(await getThresholds()), enabled: false }, userId);
    await q(`DELETE FROM competitor_alerts`);
    await refreshCompetitors(own, userId);
    expect(await alerts(own)).toEqual([]);
  });

  it('összevonásnál a bejelentések és a megjelenési nap átkerülnek', async () => {
    const { own, comp } = await setup();
    await refreshCompetitors(own, userId);
    const dup = await createGame({ name: 'Pistol Whip (dup)', origin: 'kezi' });
    await mergeGames(dup, comp, userId);
    expect((await q1<{ release_on: string }>(`SELECT release_on FROM games WHERE id = $1`, [dup]))!.release_on).toBe('2019-11-07');
    expect((await q(`SELECT 1 FROM game_announcements WHERE game_id = $1`, [dup])).length).toBe(1);
  });
});
