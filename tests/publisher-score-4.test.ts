import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { setAiMode, setAIProviderForTests } from '@/lib/ai';
import { createIngestKey } from '@/lib/ingest';
import { setMarketGapForTests } from '@/lib/market/sources';
import { setMarketFetchForTests } from './_steam-reviews';
import {
  CHAT_DIM_KEYS, chatPlatforms, creatorFit, DEFAULT_SETTINGS, derive, getPsSettings, ingestScores, latestScore, replyDelay, savePsSettings, scoresForChat, SettingsIn, storeFacts,
  type ChatDimKey, type DeriveCtx, type Dim, type DimKey,
} from '@/lib/publisher-score';
import { creatorRating, expectedScore, isDated, shownScore, materialsRating, pctRating, platformRating, replyRating, storeStateRating } from '@/lib/ps-subs';
import { buildMentioned } from '@/lib/build-detect';
import { finishCal, ratioRating, type Calibration, type PeerData, type StoreCalibration } from '@/lib/ps-data';
import type { StoreCheck } from '@/lib/inbox';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/** Publisher Score 4. szabályverzió (Dani 2026-12-16): részpontok, Platform szempont, háromlépcsős küszöb 40 / 60 / 80. */
let uid = '';
let keyId = '';
const DEVS: Record<string, { name: string; reviews: number; dev: string }> = {
  '8001': { name: 'Quiet Fox Earlier Game', reviews: 6000, dev: 'Quiet Fox' },
  '8002': { name: 'Someone Else Game', reviews: 90000, dev: 'Big Studio' },
  '8003': { name: 'Quiet Fox Small Game', reviews: 300, dev: 'Quiet Fox Studio' },
};
beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  uid = (await q1<{ id: string }>(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`))!.id;
  setAIProviderForTests(null);
  await setAiMode('kulso');
  keyId = (await createIngestKey(uid, 'teszt')).id;
  await q(`UPDATE mail_threads SET is_pitch = true WHERE subject LIKE 'New game pitch – Rustwood%'`);
  setMarketGapForTests(0);
  setMarketFetchForTests((async (u: string) => {
    const app = /appids=(\d+)/.exec(u)?.[1];
    if (app && DEVS[app]) return new Response(JSON.stringify({ [app]: { success: true, data: { name: DEVS[app].name, is_free: false, developers: [DEVS[app].dev],
      release_date: { date: '1 Jan, 2023' }, genres: [], categories: [] } } }));
    const rv = /appreviews\/(\d+)/.exec(u)?.[1];
    if (rv && DEVS[rv]) return new Response(JSON.stringify({ success: 1, query_summary: { total_reviews: DEVS[rv].reviews, total_positive: DEVS[rv].reviews, total_negative: 0 } }));
    return new Response('', { status: 404 });
  }) as unknown as typeof fetch);
}, 30000);
afterEach(async () => { setMarketFetchForTests(null); await setAiMode('api').catch(() => {}); setAIProviderForTests(null); });
afterAll(closePool);

const QUOTE = 'a turn-based tactics game for PC';
const levelDims = (r: number | null) => Object.fromEntries(CHAT_DIM_KEYS.map((k) => [k, { rating: r, quote: r === null ? '' : 'x', source: r === null ? null : 'level', note: '' }])) as Record<ChatDimKey, Dim>;
const sub = (r: { dims: Record<DimKey, Dim> }, key: string) => Object.values(r.dims).flatMap((d) => d.subs ?? []).find((x) => x.key === key)!;
const cal1 = (): StoreCalibration => finishCal({ games: [
  { gameId: 'a', name: 'A', store: 'steam', reviews: 1000, units: 20000, netUsd: 200000, listPriceUsd: 20, ratio: 20, source: 'steam_api' },
  { gameId: 'b', name: 'B', store: 'steam', reviews: 2000, units: 80000, netUsd: 600000, listPriceUsd: 15, ratio: 40, source: 'steam_api' },
], ratios: [], ratioMin: null, ratioMed: null, ratioMax: null, reviewsMedian: null, netUsdMedian: null, unitsMedian: null, realized: null });
const emptyCal = (): StoreCalibration => finishCal({ games: [], ratios: [], ratioMin: null, ratioMed: null, ratioMax: null, reviewsMedian: null, netUsdMedian: null, unitsMedian: null, realized: null });
const peer = (id: string, reviews: number, ageYears: number, positivePct: number | null = 90): PeerData => ({ store: 'steam', id, name: `P${id}`, reviews, positivePct, listUsd: 20, free: false, releaseOn: null, fetchedAt: '', ageYears });
const ctx = (o: Partial<DeriveCtx> = {}): DeriveCtx => {
  const cal: Calibration = { steam: cal1(), quest: emptyCal() };
  return { model: 'premium', profile: 'premium', peers: [], game: null, claims: { priceUsd: null, wishlist: null, mau: null, payerPct: null, arppuMonthlyUsd: null }, cal,
    anchors: { peersPc: 1500, peersVr: 1500, reviewsSteam: cal.steam.reviewsMedian, reviewsQuest: null, netUsdSteam: cal.steam.netUsdMedian, netUsdQuest: null, f2pNet12mUsd: null, wishlist: null, profitHuf: null, profitPerHourHuf: null },
    qa: null, finance: null, capacityHoursMonth: 2, ...o };
};
const steamSc = (o: Record<string, unknown> = {}): StoreCheck => ({ key: 'k', at: new Date().toISOString(), verdict: 'bizonytalan', reason: '', similar: [],
  items: [{ store: 'steam', url: 'u', steam: { appId: 4242, name: 'G', url: 'u', fetchedAt: '', price: null, free: false, releaseDate: 'Coming soon', comingSoon: true, genres: [], vr: false, reviews: null, ...o } as never }] });

describe('rögzített szabályok (rubrika)', () => {
  it('egy szám (Dani 2026-12-16: „Várható pont”): a hiányzó részpont átlagos (5/10), vagyis alsó határ + a hiányzó rész fele', () => {
    expect(expectedScore(12.1, 54.1)).toBe(33.1);
    expect(expectedScore(80, 80)).toBe(80);
    expect(expectedScore(0, 100)).toBe(50);
    expect(expectedScore(66, 82)).toBe(74);
    expect(expectedScore(62.3, 81.4)).toBe(71.9);   // egy tizedesre
    expect(shownScore(47.4, 47.5)).toBe(47);          // egyszer kerekít (kétszeri kerekítéssel 47,45 → 47,5 → 48 lett volna)
    expect(shownScore(62.3, 81.4)).toBe(72);
  });

  it('platform (Dani: VR 10, csak PC 6, csak mobil 3, csak konzol 0); pozitív arány a Steam-sávok szerint; válaszidő; creatorok; bolti állapot; anyagok; dátum', () => {
    expect(platformRating(new Set(['vr', 'pc']))).toBe(10);
    expect(platformRating(new Set(['pc', 'mobil']))).toBe(6);
    expect(platformRating(new Set(['mobil']))).toBe(3);
    expect(platformRating(new Set(['konzol']))).toBe(0);
    expect(platformRating(new Set(['konzol', 'pc']))).toBe(6);
    expect(platformRating(new Set())).toBeNull();
    expect(platformRating(new Set())).toBeNull();
    expect([95, 94.9, 80, 79, 70, 40, 39, null].map((x) => pctRating(x))).toEqual([9, 7, 7, 5, 5, 3, 1, null]);
    expect([24, 25, 72, 168, 336, 337, null, -1].map((x) => replyRating(x))).toEqual([9, 7, 7, 5, 3, 1, null, null]);
    expect([20, 19, 10, 5, 1, 0, null].map((x) => creatorRating(x))).toEqual([9, 7, 7, 5, 3, 1, null]);
    expect(storeStateRating({ released: true, earlyAccess: false, comingSoon: false, dated: true })).toBe(10);
    expect(storeStateRating({ released: true, earlyAccess: true, comingSoon: false, dated: true })).toBe(8);
    expect(storeStateRating({ released: false, earlyAccess: false, comingSoon: true, dated: true })).toBe(6);
    expect(storeStateRating({ released: false, earlyAccess: false, comingSoon: true, dated: false })).toBe(4);
    expect(storeStateRating(null)).toBeNull();
    expect([materialsRating(true, false), materialsRating(false, true), materialsRating(false, false), materialsRating(null, true)]).toEqual([8, 4, 2, null]);
    expect(['Q3 2026', 'Mar 2027', '1 Mar, 2026', 'Coming soon', 'To be announced', 'TBA 2026', null].map(isDated)).toEqual([true, true, true, false, false, false, false]);
  });

  it('bolti adat: platform a Steam VR-kategóriájából (különben PC), a Quest-oldal VR; Early Access a műfajból; régi bolti adatnál a trailer „nem tudjuk”', () => {
    expect(storeFacts(steamSc({ vr: true, trailer: { hls: 'x', mp4: null, webm: null, poster: null }, screenshot: 's', developers: ['Quiet Fox'] }))).toEqual({
      platforms: ['vr'], storeState: { released: false, comingSoon: true, earlyAccess: false, dated: false }, materials: { trailer: true, screenshot: true }, developers: ['Quiet Fox'], steamAppId: 4242 });
    const ea = storeFacts(steamSc({ comingSoon: false, releaseDate: '2 Feb, 2026', genres: ['Action', 'Early Access'], trailer: null }));
    expect(ea).toMatchObject({ platforms: ['pc'], storeState: { released: true, earlyAccess: true, dated: true }, materials: { trailer: false, screenshot: false }, developers: null });
    expect(storeFacts(steamSc({})).materials).toEqual({ trailer: null, screenshot: false });           // régi gyorsítótár: nincs trailer-mező
    const quest: StoreCheck = { ...steamSc(), items: [{ store: 'quest', url: 'q', quest: { metaId: '1', vrdbUrl: '', metaUrl: '', fetchedAt: '', rating: 4.5, ratingCount: 120, releaseDate: null, price: null, image: 'i', trailer: null } }] };
    expect(storeFacts(quest)).toMatchObject({ platforms: ['vr'], storeState: { released: true }, materials: { trailer: false, screenshot: true } });
    expect(storeFacts(null)).toEqual({ platforms: [], storeState: null, materials: null, developers: null, steamAppId: null });
  });

  it('a chat platform-listája: csak ellenőrzött idézettel, és csak az az elem, amelyet az idézet meg is nevez', () => {
    const texts = ['Our game launches on Meta Quest 3 and PC VR this summer, mobile later maybe.'];
    expect(chatPlatforms({ list: ['quest', 'pcvr', 'konzol'], quote: 'Our game launches on Meta Quest 3 and PC VR this summer' }, texts).sort()).toEqual(['vr']);
    expect(chatPlatforms({ list: ['konzol'], quote: 'Our game launches on Meta Quest 3 and PC VR this summer' }, texts)).toEqual([]);   // az idézet nem említ konzolt
    expect(chatPlatforms({ list: ['quest'], quote: 'Our game launches on Quest 4 next week' }, texts)).toEqual([]);                   // nincs ilyen mondat
    expect(chatPlatforms({ list: ['mobil'], quote: 'mobile later maybe' }, texts)).toEqual(['mobil']);
    expect(chatPlatforms(null, texts)).toEqual([]);
  });
});

describe('levezetés részpontokra', () => {
  it('platform: a bolti adat elsőbbséget kap; a fejlesztő állítása is számít (nincs 7-es plafon – tény, nem minőségi vélemény); csak konzol → 0 pont (ismert adat, nem „nincs adat”)', () => {
    expect(sub(derive(levelDims(null), ctx({ platforms: { store: ['vr'], level: [], quote: '' } })), 'platform')).toMatchObject({ rating: 10, source: 'store' });
    // Dani 2026-12-20 („Maradjon 7”): a fejlesztő saját platform-állítása is legfeljebb 7
    expect(sub(derive(levelDims(null), ctx({ platforms: { store: ['pc'], level: ['vr'], quote: 'Quest version' } })), 'platform')).toMatchObject({ rating: 7, source: 'level', quote: 'Quest version', capped: true });
    expect(sub(derive(levelDims(null), ctx({ platforms: { store: [], level: ['pc'], quote: 'PC version' } })), 'platform')).toMatchObject({ rating: 6, source: 'level' });
    expect(sub(derive(levelDims(null), ctx({ platforms: { store: ['vr'], level: ['pc'], quote: 'x' } })), 'platform')).toMatchObject({ rating: 10, source: 'store', quote: '' });
    expect(sub(derive(levelDims(null), ctx({ platforms: { store: [], level: ['mobil'], quote: 'x' } })), 'platform').rating).toBe(3);
    const k = sub(derive(levelDims(null), ctx({ platforms: { store: [], level: ['konzol'], quote: 'x' } })), 'platform');
    expect(k).toMatchObject({ rating: 0, source: 'level', quote: 'x' });
    expect(k.note).toMatch(/konzol 0/);
    expect(derive(levelDims(null), ctx()).dims.platform.rating).toBeNull();
  });

  it('piac: pozitív arány a 3 hasonló játékból (a Quest nem ad arányt); trend: friss (½–2 év) vs régebbi, 3 játéknál csak 3–7 pont között', () => {
    const r = derive(levelDims(null), ctx({ peers: [peer('1', 1000, 1, 96), peer('2', 2000, 1.5, 85), peer('3', 4000, 3, 72)] }));
    expect(sub(r, 'hasonlok_arany')).toMatchObject({ rating: 7, source: 'adat' });                // medián 85%
    // friss: 1000/1 = 1000, 2000/1,5 = 1333 → medián 1167; régebbi: 4000/2 = 2000 → 3 alá esne, de legalább 3
    expect(sub(r, 'trend')).toMatchObject({ rating: Math.max(3, ratioRating((1000 + 2000 / 1.5) / 2, 2000)!), source: 'adat', weak: true });
    expect(sub(derive(levelDims(null), ctx({ peers: [peer('1', 90000, 1), peer('2', 2000, 3), peer('3', 4000, 3)] })), 'trend').rating).toBe(7);   // 10 helyett legfeljebb 7
    expect(sub(derive(levelDims(null), ctx({ peers: [peer('1', 10, 1), peer('2', 20000, 3), peer('3', 40000, 3)] })), 'trend').rating).toBe(3);      // 0 helyett legalább 3
    // csak friss, vagy a friss fél évnél fiatalabb (megjelenési csúcs) → nincs trend
    expect(sub(derive(levelDims(null), ctx({ peers: [peer('1', 1000, 1), peer('2', 2000, 1.5), peer('3', 4000, 1)] })), 'trend').rating).toBeNull();
    const young = sub(derive(levelDims(null), ctx({ peers: [peer('1', 1000, 0.2), peer('2', 2000, 3), peer('3', 4000, 3)] })), 'trend');
    expect(young.rating).toBeNull();
    expect(young.note).toMatch(/0 \/ 2/);
    expect(sub(derive(levelDims(null), ctx({ peers: [peer('1', 1000, 1, null), peer('2', 3000, 1.5, null), peer('3', 4000, 3, 90)] })), 'hasonlok_arany').rating).toBeNull();
  });

  it('első benyomás: a játék saját Steam-értékelése (legalább 10 értékelésnél), különben a chat előzetes véleménye (legfeljebb 7)', () => {
    const g = (reviews: number, pct: number) => ({ store: 'steam' as const, reviews, released: true, priceUsd: 20, positivePct: pct });
    expect(sub(derive(levelDims(9), ctx({ game: g(50, 96) })), 'elso_benyomas')).toMatchObject({ rating: 9, source: 'adat' });
    expect(sub(derive(levelDims(9), ctx({ game: g(9, 96) })), 'elso_benyomas')).toMatchObject({ rating: 7, source: 'level', capped: true });
    expect(sub(derive(levelDims(9), ctx({ game: g(500, 35) })), 'elso_benyomas').rating).toBe(1);
  });

  it('csapat: korábbi játékok a saját Steam-mércéhez (a legjobb); válaszidő; készültség: QA 10, ígért build 6; creatorok csak 20 aktív felett; a chat további részpontjai legfeljebb 7', () => {
    const r = derive(levelDims(null), ctx({ devGames: [{ name: 'A', id: '1', reviews: 300 }, { name: 'B', id: '2', reviews: 6000 }], reply: { hours: 30, n: 1 },
      build: 'van', creators: { total: 25, match: 6 }, platforms: { store: ['vr'], level: [], quote: '' },
      chatSubs: { utem: { rating: 9, quote: 'q', source: 'level', note: '' }, kozosseg: { rating: 4, quote: 'q', source: 'store', note: '' }, penzugyi_kockazat: { rating: null, quote: '', source: null, note: 'Nem derül ki.' } } }));
    expect(sub(r, 'korabbi_jatekok')).toMatchObject({ rating: ratioRating(6000, 1500), source: 'adat' });
    expect(sub(r, 'korabbi_jatekok').note).toContain('B');
    expect(sub(r, 'megbizhatosag')).toMatchObject({ rating: 7, source: 'adat', weak: true });          // 30 óra, egyetlen eset
    expect(sub(r, 'build')).toMatchObject({ rating: 6, source: 'level' });
    expect(sub(r, 'creator_illeszkedes')).toMatchObject({ rating: 5, source: 'adat' });
    expect(sub(r, 'utem')).toMatchObject({ rating: 7, capped: true });
    expect(sub(r, 'kozosseg')).toMatchObject({ rating: 4, source: 'store' });
    expect(sub(r, 'penzugyi_kockazat')).toMatchObject({ rating: null, note: 'Nem derül ki.' });
    expect(sub(derive(levelDims(null), ctx({ build: 'windows', qa: { reports: 1, scoreMedian: 60, critical: 0 } })), 'build').rating).toBe(10);
    expect(sub(derive(levelDims(null), ctx({ creators: { total: 19, match: 19 } })), 'creator_illeszkedes').rating).toBeNull();
    expect(sub(derive(levelDims(null), ctx({ devGames: [{ name: 'A', id: '1', reviews: 300 }], anchors: { ...ctx().anchors, reviewsSteam: null } })), 'korabbi_jatekok').rating).toBeNull();
    // a szempont pontja a részpontok pontértékkel súlyozott átlaga: csapat = (10×3 + 7×1) / 4 → 9
    expect(r.dims.csapat.rating).toBe(Math.round((ratioRating(6000, 1500)! * 3 + 7 * 1) / 4));
  });
});

describe('adatbázissal', () => {
  const rustId = async () => (await q1<{ id: string }>(`SELECT id FROM mail_threads WHERE subject LIKE 'New game pitch – Rustwood%'`))!.id;

  it('a fejlesztő korábbi játékai: csak az számít, amelynek Steam-adatlapján ugyanaz a fejlesztő szerepel; a beküldött játék kimarad', async () => {
    const id = await rustId();
    await q(`UPDATE mail_threads SET store_check = $2 WHERE id = $1`, [id, JSON.stringify(steamSc({ appId: 8003, developers: ['Quiet Fox'] }))]);
    const t = (await scoresForChat()).threads.find((x) => x.threadId === id)!;
    const dims = Object.fromEntries(CHAT_DIM_KEYS.map((k) => [k, { rating: null, quote: '', note: '' }]));
    await ingestScores({ scores: [{ providerThreadId: t.providerThreadId, basisKey: t.basisKey, gameName: 'Rustwood', dims, devGames: [
      { store: 'steam', id: '8001', name: 'x' }, { store: 'steam', id: '8002', name: 'y' }, { store: 'steam', id: '8003', name: 'z' }] } as never] }, keyId);
    const s = (await latestScore(id))!;
    const k = s.dims.csapat.subs!.find((x) => x.key === 'korabbi_jatekok')!;
    // saját Steam-mérce nincs a demóadatban → nincs pont, de az igazolt játék megvan
    expect(k.rating).toBeNull();
    expect(k.note).toMatch(/mérce/);
    expect((await q1<{ data: { developers: string[] } }>(`SELECT data FROM ps_store_cache WHERE store = 'steam' AND ext_id = '8001'`))!.data.developers).toEqual(['Quiet Fox']);
    expect(await q1(`SELECT 1 FROM ps_store_cache WHERE ext_id = '8003'`)).toBeNull();             // a beküldött játékot nem kérdezi le
    // mércével: 8001 (Quiet Fox, 6000) számít, 8002 (más fejlesztő, 90000) nem
    await savePsSettings({ ...DEFAULT_SETTINGS, anchors: { ...DEFAULT_SETTINGS.anchors, reviewsSteam: 1500 } }, uid);
    const t2 = (await scoresForChat()).threads.find((x) => x.threadId === id);
    expect(t2).toBeUndefined();                                                                     // nincs új levél → a chat nem kapja újra
    await q(`INSERT INTO app_settings (key, value, updated_at) VALUES ('publisher_score.recalc', '{}', now() + interval '1 second') ON CONFLICT (key) DO UPDATE SET updated_at = now() + interval '1 second'`);
    const { rescoreDue } = await import('@/lib/publisher-score');
    await rescoreDue(10);
    const k2 = (await latestScore(id))!.dims.csapat.subs!.find((x) => x.key === 'korabbi_jatekok')!;
    expect(k2).toMatchObject({ rating: ratioRating(6000, 1500), source: 'adat' });
    expect(k2.note).toContain('Quiet Fox Earlier Game');
    expect(k2.note).toContain('1 igazolt');
  });

  it('fejlesztő neve idézettel is jó (ha a Steam-adatlapon nincs); idézet nélkül a korábbi játék nem ellenőrizhető', async () => {
    const id = await rustId();
    const t = (await scoresForChat()).threads.find((x) => x.threadId === id)!;
    const dims = Object.fromEntries(CHAT_DIM_KEYS.map((k) => [k, { rating: null, quote: '', note: '' }]));
    const send = (developer: unknown) => ingestScores({ scores: [{ providerThreadId: t.providerThreadId, basisKey: t.basisKey, gameName: 'Rustwood', dims, developer,
      devGames: [{ store: 'steam', id: '8001', name: 'x' }] } as never] }, keyId);
    await send({ name: 'Quiet Fox', quote: 'Quiet Fox Games presents' });                          // nincs ilyen mondat a levélben
    expect((await latestScore(id))!.dims.csapat.subs!.find((x) => x.key === 'korabbi_jatekok')!.note).toMatch(/fejlesztő nevét/);
    // a seed levélben a feladó neve: „Theo” (solo developer) – a Rustwood-levél szövegéből idézve
    await q(`UPDATE mail_messages SET body_text = body_text || E'\\n\\nQuiet Fox – indie studio' WHERE thread_id = $1 AND direction = 'in'`, [id]);
    const t2 = (await scoresForChat()).threads.find((x) => x.threadId === id) ?? t;
    await ingestScores({ scores: [{ providerThreadId: t2.providerThreadId, basisKey: t2.basisKey, gameName: 'Rustwood', dims, developer: { name: 'Quiet Fox', quote: 'Quiet Fox – indie studio' },
      devGames: [{ store: 'steam', id: '8001', name: 'x' }] } as never] }, keyId);
    expect((await latestScore(id))!.dims.csapat.subs!.find((x) => x.key === 'korabbi_jatekok')!.note).toMatch(/mérce/);   // igazolt, csak mérce nincs
  });

  it('válaszidő: a mi (egymás utáni) leveleink közül az elsőtől a következő bejövő levélig; automatikus válasz nem számít; build-említés csak bejövő levélből', async () => {
    const id = await rustId();
    expect(await replyDelay(id)).toEqual({ hours: null, n: 0 });
    await q(`INSERT INTO mail_messages (thread_id, provider_message_id, direction, from_addr, body_text, sent_at, is_automated) VALUES
      ($1, 'o1', 'out', 'a', 'Please send us a playable build.', now() - interval '20 days', false),
      ($1, 'auto', 'in', 'b', 'Out of office', now() - interval '20 days' + interval '1 minute', true),
      ($1, 'o1b', 'out', 'a', 'Reminder', now() - interval '18 days', false),
      ($1, 'i1', 'in', 'b', 'Hello', now() - interval '17 days', false),
      ($1, 'o2', 'out', 'a', 'Thanks', now() - interval '10 days', false),
      ($1, 'i2', 'in', 'b', 'Hi', now() - interval '10 days' + interval '6 hours', false)`, [id]);
    // 1. kör: o1 → i1 = 72 óra (az emlékeztető és az automatikus válasz nem számít); 2. kör: 6 óra → medián 39
    expect(await replyDelay(id)).toEqual({ hours: 39, n: 2 });
    expect(await buildMentioned(id)).toBe(false);                                                   // a mi kérésünk nem számít
    await q(`UPDATE mail_messages SET body_text = 'Here is the Steam key for the demo.' WHERE provider_message_id = 'i2' AND thread_id = $1`, [id]);
    expect(await buildMentioned(id)).toBe(true);
  });

  it('illő creatorok: nem tiltott, nem törölt, a fókusz illik a platformhoz (VR → vr / quest / psvr …)', async () => {
    await q(`INSERT INTO creators (name, norm_name, focus) VALUES ('a', 'a', '{Quest}'), ('b', 'b', '{pc}'), ('c', 'c', '{horror}'), ('d', 'd', '{psvr2}')`);
    await q(`INSERT INTO creators (name, norm_name, focus, blocked) VALUES ('e', 'e', '{vr}', true)`);
    await q(`INSERT INTO creators (name, norm_name, focus, deleted_at) VALUES ('f', 'f', '{vr}', now())`);
    const base = (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM creators WHERE NOT blocked AND deleted_at IS NULL`))!.n;
    const vr = await creatorFit(['vr']);
    expect(vr!.total).toBe(base);
    expect(vr!.match).toBeGreaterThanOrEqual(2);
    expect((await creatorFit(['pc']))!.match).toBeGreaterThanOrEqual(1);
    expect(await creatorFit([])).toBeNull();
  });

  it('beállítások: alapból 45 / 60 / 80 (Dani); sorrend kötelező; a migráció a régi mentett 60-at átírja, a többi értéket megtartja', async () => {
    expect(DEFAULT_SETTINGS).toMatchObject({ prescreen: 45, midpoint: 60, final: 80 });
    expect(await getPsSettings()).toMatchObject({ prescreen: 45, midpoint: 60, final: 80 });
    expect(SettingsIn.safeParse({ ...DEFAULT_SETTINGS, midpoint: 85 }).success).toBe(false);
    expect(SettingsIn.safeParse({ ...DEFAULT_SETTINGS, prescreen: 65 }).success).toBe(false);
    expect(SettingsIn.safeParse(DEFAULT_SETTINGS).success).toBe(true);
    // régi mentett beállítás (előszűrés 60, saját mérce) → a 063-as migráció lefuttatva újra
    await q(`INSERT INTO app_settings (key, value) VALUES ('publisher_score.settings', $1)`, [JSON.stringify({ prescreen: 60, final: 80, trustMin: 70, anchors: { reviewsSteam: 1234 } })]);
    const fs = await import('node:fs');
    await q(fs.readFileSync('db/migrations/063_ps_rubric4.sql', 'utf8'));
    expect(await getPsSettings()).toMatchObject({ prescreen: 40, midpoint: 60, final: 80, trustMin: 70, anchors: { reviewsSteam: 1234 } });
    // 072 (Dani 2026-12-17: „legyen 45 pont”): a 40 → 45, a többi marad
    await q(fs.readFileSync('db/migrations/072_ps_prescreen45.sql', 'utf8'));
    expect(await getPsSettings()).toMatchObject({ prescreen: 45, midpoint: 60, final: 80, trustMin: 70, anchors: { reviewsSteam: 1234 } });
    expect((await q1(`SELECT value FROM app_settings WHERE key = 'publisher_score.recalc'`))).toMatchObject({ value: { reason: 'prescreen 45' } });
    const chat = await scoresForChat();
    expect(chat.thresholds).toEqual({ prescreen: 45, prescreenNonVr: 50, midpoint: 60, final: 80 });
    expect(chat.dimensions.find((d) => d.key === 'platform')).toMatchObject({ weight: 10, subs: [{ key: 'platform', points: 10, stage: 1, fromChat: false }] });
    expect(chat.dimensions.find((d) => d.key === 'minoseg')!.subs.find((x) => x.key === 'qa')).toMatchObject({ stage: 2, fromChat: false });
    expect(chat.howTo.join(' ')).toMatch(/platforms/);
  });
});

describe('072: első szűrés 45 (Dani 2026-12-17)', () => {
  it('kézzel beállított más értéket nem ír át', async () => {
    const fs = await import('node:fs');
    await q(`DELETE FROM app_settings WHERE key IN ('publisher_score.settings', 'publisher_score.thresholds')`);
    await q(`INSERT INTO app_settings (key, value) VALUES ('publisher_score.settings', $1)`, [JSON.stringify({ prescreen: 50, midpoint: 65, final: 85 })]);
    await q(fs.readFileSync('db/migrations/072_ps_prescreen45.sql', 'utf8'));
    expect(await getPsSettings()).toMatchObject({ prescreen: 50, prescreenNonVr: 50, midpoint: 65, final: 85 });
    await q(`DELETE FROM app_settings WHERE key = 'publisher_score.settings'`);
  });
});
