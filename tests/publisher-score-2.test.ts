import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { setAiMode, setAIProviderForTests } from '@/lib/ai';
import { createIngestKey } from '@/lib/ingest';
import { getThread } from '@/lib/inbox';
import { setMarketGapForTests } from '@/lib/market/sources';
import { setMarketFetchForTests } from './_steam-reviews';
import {
  claimOk, decide, derive, DIMS, gateFor, ingestScores, latestScore, numbersIn, overrideDim, publicScore, rescore, rescoreDue, savePsSettings, scoresForChat,
  psBriefForProject, psBriefs, psBriefsForGames, RUBRIC_VERSION, suggestedAnchors,
  DEFAULT_SETTINGS, CHAT_DIM_KEYS, type ChatDimKey, type DeriveCtx, type Dim, type DimKey,
} from '@/lib/publisher-score';
import { f2pRevenue12, finishCal, loadRating, ownCalibration, ownWishlistAtRelease, premiumEstimate, pickPeers, quantile, ratioRating, type Calibration, type PeerData, type StoreCalibration } from '@/lib/ps-data';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/** V1.8 9. Publisher Score, 2. lépés (Dani, 2026-12-16: „jól legyen szofisztikálva, hogy minél validabb számok jöjjenek ki”; mérce: „a és b keveréke”). */
let uid = '';
let keyId = '';
const APPS: Record<string, { name: string; reviews: number; price?: number; free?: boolean; date?: string }> = {
  '9001': { name: 'Peer One VR', reviews: 1000, price: 1999 }, '9002': { name: 'Peer Two VR', reviews: 2000, price: 2499 }, '9003': { name: 'Peer Three VR', reviews: 4000, price: 1999 },
  '9004': { name: 'Old Classic VR', reviews: 90000, price: 999, date: '1 Jan, 2016' }, '9005': { name: 'Free Arena VR', reviews: 50000, free: true },
  '7001': { name: 'Own Hit VR', reviews: 500, price: 2000 },
};
let calls: string[] = [];
beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  uid = (await q1<{ id: string }>(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`))!.id;
  setAIProviderForTests(null);
  await setAiMode('kulso');
  keyId = (await createIngestKey(uid, 'teszt')).id;
  await q(`UPDATE mail_threads SET is_pitch = true WHERE subject LIKE 'New game pitch – Rustwood%'`);
  calls = [];
  setMarketGapForTests(0);
  setMarketFetchForTests((async (u: string) => {
    calls.push(u);
    const app = /appids=(\d+)/.exec(u)?.[1];
    if (app && APPS[app]) {
      const a = APPS[app];
      return new Response(JSON.stringify({ [app]: { success: true, data: { name: a.name, is_free: !!a.free,
        price_overview: a.price ? { final_formatted: `$${a.price / 100}`, initial: a.price, final: a.price, currency: 'USD', discount_percent: 0 } : undefined,
        release_date: { date: a.date ?? '1 Jan, 2024' }, genres: [], categories: [{ description: 'VR Only' }] } } }));
    }
    const rv = /appreviews\/(\d+)/.exec(u)?.[1];
    if (rv && APPS[rv]) return new Response(JSON.stringify({ success: 1, query_summary: { total_reviews: APPS[rv].reviews, total_positive: Math.round(APPS[rv].reviews * 0.9), total_negative: 0 } }));
    return new Response('', { status: 404 });
  }) as unknown as typeof fetch);
}, 30000);
afterEach(async () => { setMarketFetchForTests(null); await setAiMode('api').catch(() => {}); setAIProviderForTests(null); });
afterAll(closePool);

const QUOTE = 'a turn-based tactics game for PC';
const aiDims = (rating: number | null) => Object.fromEntries(CHAT_DIM_KEYS.map((k) => [k, { rating, quote: rating === null ? '' : QUOTE, note: '' }])) as Record<ChatDimKey, { rating: number | null; quote: string; note: string }>;
const levelDims = (r: number | null, source: Dim['source'] = 'level') => Object.fromEntries(CHAT_DIM_KEYS.map((k) => [k, { rating: r, quote: r === null ? '' : 'x', source: r === null ? null : source, note: '' }])) as Record<ChatDimKey, Dim>;
/** egy részpont a levezetés eredményéből */
const sub = (r: { dims: Record<DimKey, Dim> }, key: string) => Object.values(r.dims).flatMap((d) => d.subs ?? []).find((x) => x.key === key)!;
const cal1 = (over: Partial<StoreCalibration> = {}): StoreCalibration => finishCal({ games: [
  { gameId: 'a', name: 'A', store: 'steam', reviews: 1000, units: 20000, netUsd: 200000, listPriceUsd: 20, ratio: 20, source: 'steam_api' },
  { gameId: 'b', name: 'B', store: 'steam', reviews: 2000, units: 80000, netUsd: 600000, listPriceUsd: 15, ratio: 40, source: 'steam_api' },
], ratios: [], ratioMin: null, ratioMed: null, ratioMax: null, reviewsMedian: null, netUsdMedian: null, unitsMedian: null, realized: null, ...over });
const emptyCal = (): StoreCalibration => finishCal({ games: [], ratios: [], ratioMin: null, ratioMed: null, ratioMax: null, reviewsMedian: null, netUsdMedian: null, unitsMedian: null, realized: null });
const peer = (id: string, reviews: number | null, o: Partial<PeerData> = {}): PeerData => ({ store: 'steam', id, name: `P${id}`, reviews, positivePct: 90, listUsd: 20, free: false, releaseOn: '2024-01-01', fetchedAt: '', ageYears: 2, ...o });
const ctx = (o: Partial<DeriveCtx> = {}): DeriveCtx => {
  const cal: Calibration = { steam: cal1(), quest: emptyCal() };
  return { model: 'premium', profile: 'premium', peers: [], game: null, claims: { priceUsd: null, wishlist: null, mau: null, payerPct: null, arppuMonthlyUsd: null }, cal,
    anchors: { peersPc: 1500, peersVr: 1500, reviewsSteam: cal.steam.reviewsMedian, reviewsQuest: null, netUsdSteam: cal.steam.netUsdMedian, netUsdQuest: null, f2pNet12mUsd: null, wishlist: null, profitHuf: null, profitPerHourHuf: null },
    qa: null, finance: null, capacityHoursMonth: 2, ...o };
};

describe('számítás (tiszta függvények)', () => {
  it('log skála: a mércével egyező = 5, 2× = 7,5 → 8, 4× = 10, fele = 2,5 → 3, negyede = 0; nincs mérce → null', () => {
    expect(ratioRating(100, 100)).toBe(5);
    expect(ratioRating(200, 100)).toBe(8);
    expect(ratioRating(400, 100)).toBe(10);
    expect(ratioRating(5000, 100)).toBe(10);
    expect(ratioRating(50, 100)).toBe(3);
    expect(ratioRating(25, 100)).toBe(0);
    expect(ratioRating(0, 100)).toBe(0);
    expect(ratioRating(100, null)).toBeNull();
    expect(ratioRating(100, 0)).toBeNull();
    expect(quantile([100, 200, 400], 0.25)).toBe(150);
    expect(quantile([100, 200, 400], 0.75)).toBe(300);
  });

  it('kalibráció: eladott darab / értékelés saját játékonként, sáv (legkisebb–legnagyobb), 50 értékelés alatt nem kalibrál', () => {
    const c = cal1();
    expect(c).toMatchObject({ ratioMin: 20, ratioMed: 30, ratioMax: 40, reviewsMedian: 1500, netUsdMedian: 400000, unitsMedian: 50000 });
    // realizált hányad: A 200000/20000/20 = 0,5; B 600000/80000/15 = 0,5
    expect(c.realized).toBeCloseTo(0.5, 5);
  });

  it('korai megtérülés-becslés (prémium): alsó negyed × legkisebb arány / medián × medián / felső negyed × legnagyobb; bevétel = darab × ár × realizált', () => {
    const e = premiumEstimate([1000, 2000, 4000], cal1(), 20, 400000)!;
    expect(e.units).toEqual({ pesszimista: 1500 * 20, alap: 2000 * 30, optimista: 3000 * 40 });
    expect(e.revenueUsd).toEqual({ pesszimista: 30000 * 20 * 0.5, alap: 60000 * 20 * 0.5, optimista: 120000 * 20 * 0.5 });
    expect(e.basis).toBe('bevetel');
    expect(e.rating).toBe(ratioRating(600000, 400000));
    // ár nélkül a darabszámot hasonlítja a saját darab-mediánhoz
    const d = premiumEstimate([1000, 2000, 4000], cal1(), null, 400000)!;
    expect(d.basis).toBe('darab');
    expect(d.rating).toBe(ratioRating(60000, 50000));
    // saját kalibráció nélkül nincs becslés (egyetemes szorzó nincs)
    expect(premiumEstimate([1000, 2000, 4000], emptyCal(), 20, 400000)).toBeNull();
  });

  it('F2P: csak a fejlesztő adataiból (havi aktív × fizetők aránya × havi költés × 12); hiány → null; terhelés a tervezett órákból', () => {
    expect(f2pRevenue12(10000, 2, 10)).toBe(24000);
    expect(f2pRevenue12(10000, null, 10)).toBeNull();
    expect(f2pRevenue12(10000, 120, 10)).toBeNull();
    expect(loadRating(12, 2)).toBe(10);     // 1 óra / hó
    expect(loadRating(24, 2)).toBe(8);      // 2 óra / hó
    expect(loadRating(48, 2)).toBe(5);
    expect(loadRating(96, 2)).toBe(2);
    expect(loadRating(200, 2)).toBe(0);
    expect(loadRating(null, 2)).toBeNull();
  });

  it('a fejlesztő számszerű állítása csak akkor számít, ha az idézet szó szerint ott van ÉS a szám is benne van', () => {
    expect(numbersIn('We have 50,000 wishlists and sell for $14.99')).toEqual(expect.arrayContaining([50000, 14.99]));
    expect(numbersIn('around 12k players monthly')).toContain(12000);
    const texts = ['Rustwood has 25,000 wishlists already. Price: $19.99 at launch.'];
    expect(claimOk({ value: 25000, quote: 'Rustwood has 25,000 wishlists already.' }, texts)).toBe(25000);
    expect(claimOk({ value: 50000, quote: 'Rustwood has 25,000 wishlists already.' }, texts)).toBeNull();      // a szám nincs az idézetben
    expect(claimOk({ value: 25000, quote: 'We have 25,000 wishlists today, verified.' }, texts)).toBeNull();     // az idézet nincs a levélben
    expect(claimOk(null, texts)).toBeNull();
    // pénz csak dollárban: euró-idézetből nem lesz USD-ár
    expect(claimOk({ value: 19.99, quote: 'Price: $19.99 at launch.' }, texts, { usd: true })).toBe(19.99);
    expect(claimOk({ value: 19.99, quote: 'Price: 19,99 EUR at launch.' }, ['Price: 19,99 EUR at launch.'], { usd: true })).toBeNull();
  });
});

describe('levezetés: tények adatból, a fejlesztő állítása legfeljebb 7', () => {
  it('piac adatból: 3+ használható összehasonlító játék értékelésszám-mediánja a saját mércéhez; régi és ingyenes kimarad', () => {
    const r = derive(levelDims(9), ctx({ anchors: { ...ctx().anchors, reviewsSteam: 1777 }, peers: [peer('1', 1000), peer('2', 3000), peer('3', 6000), peer('4', 99999, { ageYears: 9 }), peer('5', 80000, { free: true })] }));
    expect(sub(r, 'hasonlok_ertekeles')).toMatchObject({ rating: ratioRating(3000, 1500), source: 'adat' });
    expect(r.dims.piac).toMatchObject({ source: 'adat', derived: true });
    expect(r.facts.peers!.used.map((p) => p.id)).toEqual(['1', '2', '3']);
    expect(r.facts.peers!.skipped.map((p) => p.why)).toEqual([expect.stringContaining('régebbi'), expect.stringContaining('ingyenes')]);
    expect(r.facts.piac!.derived).toBe(true);
    // a jegyzetben nincs saját (bizalmas) szám – a piaci mérce (peersPc) nem az
    expect(JSON.stringify(r.dims.piac)).not.toContain('1777');
  });

  it('hasonló játékok (5. verzió): az első 3 leghasonlóbb számít, a többi tartalék; ha mind siker, a harmadik helyére gyengébb kerül', () => {
    const four = derive(levelDims(5), ctx({ peers: [peer('1', 1000), peer('2', 2000), peer('3', 4000), peer('4', 64000)] }));
    expect(four.facts.peers!.used.map((p) => p.id)).toEqual(['1', '2', '3']);
    expect(four.facts.peers!.skipped).toMatchObject([{ name: 'P4', store: 'steam', id: '4', why: expect.stringMatching(/tartalék/) }]);
    expect(four.facts.piac!.peerMedianReviews).toBe(2000);
    const hits = derive(levelDims(5), ctx({ peers: [peer('1', 50000), peer('2', 60000), peer('3', 70000), peer('4', 900), peer('5', 500), peer('6', 400)] }));
    expect(hits.facts.peers!.used.map((p) => p.id)).toEqual(['1', '2', '4']);                       // nem a leggyengébb, hanem a sorban következő (leghasonlóbb) gyengébb
    expect(hits.facts.peers).toMatchObject({ swapped: true });
    // más boltbeli (kisebbségi) játék nem fér össze a többivel
    const mixed = derive(levelDims(5), ctx({ peers: [peer('q', 99999, { store: 'quest' }), peer('1', 1000), peer('2', 2000), peer('3', 4000)] }));
    expect(mixed.facts.peers!.used.map((p) => p.id)).toEqual(['1', '2', '3']);
    expect(mixed.facts.peers!.skipped).toMatchObject([{ id: 'q', why: expect.stringMatching(/másik bolt/) }]);
  });

  it('kiválasztás: „Nem hasonló” és VR-játéknál a nem VR kiesik; ismétlődő jelölt egyszer számít; 3-nál kevesebbnél nem töltünk fel', () => {
    const ps = [peer('1', 1000, { vr: true }), peer('2', 2000, { vr: false }), peer('1', 1000, { vr: true }), peer('3', 3000), peer('4', 4000, { vr: true })];
    const r = pickPeers(ps, 'premium', { vrGame: true, excluded: new Set(['steam:4']) });
    expect(r.picked.map((p) => p.id)).toEqual(['1', '3']);                                         // vr ismeretlen (régi gyorsítótár) → nem dobjuk ki
    expect(r.skipped).toMatchObject([{ id: '2', why: 'nem VR-játék' }, { id: '4', excluded: true }]);
    expect(pickPeers(ps, 'premium').picked.map((p) => p.id)).toEqual(['1', '2', '3']);
    const two = derive(levelDims(null), ctx({ peers: [peer('1', 1000), peer('2', 2000)] }));
    expect(two.facts.peers!.used).toHaveLength(2);
    expect(two.facts.piac!.derived).toBe(false);
  });

  it('becsült eladás (Dani 2026-12-22): Steam 30–60, Meta 50–75 darab / értékelés, ha nincs saját arány; a saját arány előbbre való; F2P-nél nincs', () => {
    const none: Calibration = { steam: emptyCal(), quest: emptyCal() };
    const anchors = { ...ctx().anchors, reviewsSteam: null, netUsdSteam: null };
    const peers = [peer('1', 1000), peer('2', 2000), peer('3', 4000)];
    const s = derive(levelDims(null), ctx({ peers, cal: none, anchors })).facts;
    expect(s.own!.salesRatio).toEqual({ min: 30, max: 60, from: 'feltetelezes' });
    expect(s.own!.peerSales).toEqual([{ id: '1', low: 30000, high: 60000 }, { id: '2', low: 60000, high: 120000 }, { id: '3', low: 120000, high: 240000 }]);
    expect(s.own!.estimate!.units).toEqual({ pesszimista: 1500 * 30, alap: 2000 * 45, optimista: 3000 * 60 });
    expect(s.megterules).toMatchObject({ stage: null, why: expect.stringContaining('nincs saját mérce') });     // pont nem lesz belőle mérce nélkül
    const qp = peers.map((p) => ({ ...p, store: 'quest' as const }));
    expect(derive(levelDims(null), ctx({ peers: qp, cal: none, anchors })).facts.own!.peerSales![0]).toEqual({ id: '1', low: 50000, high: 75000 });
    expect(derive(levelDims(null), ctx({ peers, cal: none, anchors, salesPerReview: { steam: { min: 75, max: 100 }, quest: { min: 50, max: 75 } } })).facts.own!.peerSales![0]).toEqual({ id: '1', low: 75000, high: 100000 });
    expect(derive(levelDims(null), ctx({ peers })).facts.own!.salesRatio).toEqual({ min: 20, max: 40, from: 'sajat' });
    const f2p = derive(levelDims(null), ctx({ model: 'f2p', peers: peers.map((p) => ({ ...p, free: true })) })).facts;
    expect(f2p.peers!.used).toHaveLength(3);
    expect(f2p.own!.peerSales).toBeUndefined();
  });

  it('wishlist-mérce: üresen a saját Steam-adatból (a megjelenéskori kívánságlista-állomány mediánja); a fejlesztő száma ehhez mérve, legfeljebb 7', () => {
    const cal: Calibration = { steam: { ...cal1(), wishlistMedian: 4000 }, quest: emptyCal() };
    expect(suggestedAnchors(cal).wishlist).toBe(4000);
    expect(suggestedAnchors({ steam: cal1(), quest: emptyCal() }).wishlist).toBeNull();
    const c = ctx({ claims: { priceUsd: null, wishlist: 8000, mau: null, payerPct: null, arppuMonthlyUsd: null } });
    const r = derive(levelDims(null), { ...c, anchors: { ...c.anchors, wishlist: 4000 } });
    expect(sub(r, 'kozonseg_meret')).toMatchObject({ rating: 7, source: 'level', capped: true });   // 2× = 8 → igazolatlan, ezért 7
    expect(r.dims.wishlist.rating).toBe(7);
    // 2026-12-17: az állítás mellett a saját idézete látszik (nem a szempont általános idézete)
    expect(sub(derive(levelDims(null), { ...c, anchors: { ...c.anchors, wishlist: 4000 }, claimQuotes: { wishlist: 'We have 8000 wishlists' } }), 'kozonseg_meret').quote).toBe('We have 8000 wishlists');
    expect(sub(derive(levelDims(null), { ...c, claims: { ...c.claims, wishlist: 1000 }, anchors: { ...c.anchors, wishlist: 4000 } }), 'kozonseg_meret').rating).toBe(0);
  });

  it('kevés összehasonlító játék → a chat pontja marad, de fejlesztői állításként legfeljebb 7; bolti idézettel is legfeljebb 7 (Dani 2026-12-16)', () => {
    const r = derive(levelDims(9), ctx({ peers: [peer('1', 1000), peer('2', 3000)] }));
    expect(sub(r, 'hasonlok_ertekeles')).toMatchObject({ rating: 7, capped: true, source: 'level' });
    expect(r.facts.piac).toMatchObject({ derived: false });
    for (const k of ['csapat', 'keszultseg', 'marketing'] as DimKey[]) expect(r.dims[k].rating).toBe(7);
    const s = derive(levelDims(9, 'store'), ctx());
    expect(sub(s, 'tapasztalat')).toMatchObject({ rating: 7, capped: true, source: 'store' });     // a bolti leírást is a fejlesztő írja
    expect(sub(s, 'tapasztalat').note).toMatch(/bolti leírás/);
    expect(derive(levelDims(7, 'store'), ctx()).dims.marketing).toMatchObject({ rating: 7 });
    expect(sub(derive(levelDims(7, 'store'), ctx()), 'hook').capped).toBeFalsy();
    expect(s.dims.minoseg.rating).toBe(7);      // QA nélkül a minőség store-idézettel is csak előzetes, legfeljebb 7
    expect(sub(s, 'elso_benyomas').note).toMatch(/Előzetes/);
  });

  it('minőség kizárólag emberi QA-ból (a chat 10-ese nem számít); kritikus hiba → legfeljebb 4', () => {
    const r = derive(levelDims(10), ctx({ qa: { reports: 2, scoreMedian: 85, critical: 0 } }));
    expect(sub(r, 'qa')).toMatchObject({ rating: 9, source: 'adat', stage: 2 });   // 85/100 → 8,5 → 9
    expect(r.dims.minoseg).toMatchObject({ rating: Math.round((9 * 19 + 7 * 6) / 25), source: 'adat' });   // a QA (19) és az első benyomás (6, legfeljebb 7) súlyozva
    expect(sub(derive(levelDims(2), ctx({ qa: { reports: 1, scoreMedian: 85, critical: 1 } })), 'qa').rating).toBe(4);
    expect(derive(levelDims(10), ctx()).dims.minoseg.rating).toBe(7);
    expect(sub(derive(levelDims(10), ctx()), 'qa').rating).toBeNull();
  });

  it('megjelent játék közönsége a saját értékelésszámából; különben igazolt wishlist a beállított mércéhez (legfeljebb 7)', () => {
    const r = derive(levelDims(9), ctx({ game: { store: 'steam', reviews: 6000, released: true, priceUsd: 20 } }));
    expect(sub(r, 'kozonseg_meret')).toMatchObject({ rating: ratioRating(6000, 1500), source: 'adat' });
    const c = ctx({ claims: { priceUsd: null, wishlist: 80000, mau: null, payerPct: null, arppuMonthlyUsd: null } });
    c.anchors.wishlist = 10000;
    expect(sub(derive(levelDims(null), c), 'kozonseg_meret')).toMatchObject({ rating: 7, source: 'level' });      // 8× → 10, de állításként 7
    expect(derive(levelDims(null), ctx({ claims: { priceUsd: null, wishlist: 80000, mau: null, payerPct: null, arppuMonthlyUsd: null } })).dims.wishlist.rating).toBeNull();   // nincs mérce
  });

  it('megtérülés: pénzügyi számítás > korai becslés (prémium) > a chat; a pesszimista forgatókönyv külön részpont (végső kapu); veszteséges → 0; mérce nélkül nincs pont', () => {
    const peers = [peer('1', 1000), peer('2', 2000), peer('3', 4000)];
    const est = derive(levelDims(null), ctx({ peers, game: { store: 'steam', reviews: null, released: false, priceUsd: 20 } }));
    expect(est.facts.megterules!.stage).toBe('becsles');
    expect(sub(est, 'profit')).toMatchObject({ rating: ratioRating(600000, 400000), source: 'adat' });
    expect(sub(est, 'lefele').rating).toBeNull();                                                         // csak pénzügyi számításból
    expect(est.facts.own!.estimate!.revenueUsd!.alap).toBe(600000);
    const fin = (alap: number, pess: number) => ({ pesszimista: pess, alap, optimista: alap * 2, plannedHours: 120 });
    const c = ctx({ peers, finance: fin(10_000_000, 2_000_000) });
    expect(derive(levelDims(null), c).facts.megterules).toMatchObject({ stage: 'becsles', why: expect.stringContaining('mérce') });   // nincs profit-mérce → a korai becslés számít, és ezt jelzi
    expect(derive(levelDims(null), { ...c, peers: [] }).facts.megterules).toMatchObject({ stage: null, why: expect.stringContaining('mérce') });
    c.anchors.profitHuf = 5_000_000;
    expect(sub(derive(levelDims(null), c), 'profit')).toMatchObject({ rating: 8, source: 'adat' });                               // 2× a mércének
    expect(sub(derive(levelDims(null), c), 'lefele')).toMatchObject({ rating: ratioRating(2_000_000, 5_000_000), source: 'adat', stage: 3 });
    const neg = derive(levelDims(null), { ...c, finance: fin(10_000_000, -1_000_000) });
    expect([sub(neg, 'profit').rating, sub(neg, 'lefele').rating]).toEqual([8, 0]);                                                // veszteséges pesszimista → 0 (nem több, mint a kis nyereség)
    expect(sub(derive(levelDims(null), { ...c, finance: fin(-500_000, -2_000_000) }), 'profit').rating).toBe(0);   // veszteség → 0
    // automatizált profil: profit / emberóra
    const a = ctx({ profile: 'automatizalt', finance: fin(1_200_000, 600_000) });
    a.anchors.profitPerHourHuf = 10_000;
    expect(sub(derive(levelDims(null), a), 'profit').rating).toBe(5);                                                                 // 1 200 000 / 120 óra = 10 000 Ft/óra
    expect(derive(levelDims(null), a).load).toMatchObject({ rating: 0, source: 'adat' });                                             // 120 óra ÷ 12 = 10 óra / hó > a 2 órás kapacitás 4-szerese → 0
  });

  it('F2P: értékelésből soha; a fejlesztő adataiból a beállított F2P-mércéhez, legfeljebb 7; mérce nélkül nincs pont', () => {
    const peers = [peer('1', 1000), peer('2', 2000), peer('3', 4000)];
    const claims = { priceUsd: null, wishlist: null, mau: 100000, payerPct: 3, arppuMonthlyUsd: 10 };
    const c = ctx({ model: 'f2p', peers, claims });
    expect(derive(levelDims(null), c).facts.megterules).toMatchObject({ stage: null, why: expect.stringContaining('F2P-mérce') });
    expect(derive(levelDims(null), c).dims.megterules.rating).toBeNull();
    c.anchors.f2pNet12mUsd = 90000;
    const r = derive(levelDims(null), c);
    expect(r.facts.own!.f2pRevenue12Usd).toBe(360000);
    expect(sub(r, 'profit')).toMatchObject({ rating: 7, source: 'level', capped: true });            // 4× → 10, de igazolatlan → 7
    expect(r.facts.own!.estimate).toBeUndefined();                                                     // értékelésszámból nem becsül
  });
});

// ---------------------------------------------------------------------------------------------
async function rust() {
  const p = await scoresForChat();
  const t = p.threads.find((x) => /Rustwood/.test(x.subject));
  expect(t).toBeTruthy();
  return t!;
}
async function ownSteamGame() {
  const g = (await q1<{ id: string }>(`INSERT INTO games (name, norm_name, origin) VALUES ('Own Hit VR', 'own hit vr', 'kezi') RETURNING id`))!.id;
  await q(`INSERT INTO game_links (game_id, kind, url, norm_url, external_id, source_type) VALUES ($1, 'steam', 'https://store.steampowered.com/app/7001/', 'store.steampowered.com/app/7001', '7001', 'kezi')`, [g]);
  await q(`INSERT INTO steam_fin_dates (date, date_text, status) VALUES ('2025-01-01', '2025/01/01', 'done')`);
  await q(`INSERT INTO steam_fin_rows (date, row_key, line_item_type, primary_appid, net_units_sold, net_sales_usd) VALUES ('2025-01-01', 'a', 'Package', 7001, 15000, 150000), ('2025-01-01', 'b', 'Microtransaction', 7001, 999, 5000)`);
  await q(`INSERT INTO game_metrics (game_id, store, day, reviews_total) VALUES ($1, 'steam', current_date, 500)`, [g]);
  return g;
}
const peersIn = [{ store: 'steam' as const, id: '9001', name: 'Peer One VR', why: 'VR' }, { store: 'steam' as const, id: '9002', name: 'Peer Two VR', why: 'VR' },
  { store: 'steam' as const, id: '9003', name: 'Peer Three VR', why: 'VR' }, { store: 'steam' as const, id: '9004', name: 'Old Classic VR', why: 'VR' }];

describe('adatbázissal: saját kalibráció, a chat összehasonlító játékai, bizalmasság', () => {
  it('saját kalibráció: Steam pénzügyi sorokból (a mikrotranzakció nem darab) + értékelésszám; 50 értékelés alatt nincs arány', async () => {
    const g = await ownSteamGame();
    const c = await ownCalibration();
    expect(c.steam.games).toHaveLength(1);
    expect(c.steam.games[0]).toMatchObject({ gameId: g, units: 15000, netUsd: 150000, reviews: 500, ratio: 30 });
    await q(`UPDATE game_metrics SET reviews_total = 40 WHERE game_id = $1`, [g]);
    expect((await ownCalibration()).steam.ratioMed).toBeNull();
  });

  it('a chat összehasonlító játékokat ad → az app a boltból kérdezi le; a piac adatból jön, a saját számok csak adminnak', async () => {
    await ownSteamGame();
    const t = await rust();
    const r = await ingestScores({ scores: [{ providerThreadId: t.providerThreadId, basisKey: t.basisKey, gameName: 'Rustwood Tactics', dims: aiDims(9), peers: peersIn,
      claims: { priceUsd: null, wishlist: null, mau: null, payerPct: null, arppuMonthlyUsd: null } }] }, keyId);
    expect(r.results[0].ok).toBe(true);
    expect(calls.some((u) => u.includes('appreviews/9002'))).toBe(true);
    const s = (await latestScore(t.threadId))!;
    expect(s.rubricVersion).toBe(RUBRIC_VERSION);
    expect(s.dims.piac.subs!.find((x) => x.key === 'hasonlok_ertekeles')).toMatchObject({ rating: ratioRating(2000, 6000), source: 'adat' });   // nem VR → PC-mérce (6000)
    expect(s.facts.own!.anchors).toMatchObject({ peersPc: 6000 });
    expect(s.dims.piac.subs!.find((x) => x.key === 'hasonlok_arany')).toMatchObject({ rating: 7, source: 'adat' });     // 90% pozitív (Steam „nagyon pozitív” sáv)
    expect(s.facts.peers!.skipped.map((x) => x.name)).toEqual(['Old Classic VR']);
    expect(s.facts.megterules!.stage).toBe('becsles');
    expect(s.facts.own!.ratioMed).toBe(30);
    expect(publicScore(s).facts.own).toBeUndefined();
    const asAdmin = await getThread(t.threadId, { admin: true });
    const asTeam = await getThread(t.threadId, { admin: false });
    expect(asAdmin!.publisherScore!.facts.own).toBeTruthy();
    expect(asTeam!.publisherScore!.facts.own).toBeUndefined();
    expect(asTeam!.publisherScore!.canDecide).toBe(false);
    expect(JSON.stringify(asTeam!.publisherScore)).not.toContain('150000');
    // a gyorsítótár miatt egy újabb pontozás nem kérdezi újra a boltot
    const n = calls.length;
    await ingestScores({ scores: [{ providerThreadId: t.providerThreadId, basisKey: t.basisKey, gameName: '', dims: aiDims(9), peers: peersIn }] }, keyId);
    expect(calls.length).toBe(n);
  });

  it('saját kívánságlista a megjelenéskor: csak hézag nélküli, ismert napokból; a megjelenés = első kívánságlistás vásárlás', async () => {
    await q(`INSERT INTO steam_wl_apps (appid, min_date, next_date) VALUES (1, '2025-01-01', '2025-02-01'), (2, '2025-01-01', '2025-02-01'), (3, '2025-01-01', '2025-02-01'), (4, '2025-01-01', '2025-02-01')`);
    // 1: rendben – 3 nap a megjelenés előtt, a 4. napon vásárlás
    await q(`INSERT INTO steam_wl_days (appid, date, adds, deletes, purchases, gifts) VALUES (1, '2025-01-01', 1000, 100, 0, 0), (1, '2025-01-02', 2000, 0, 0, 50), (1, '2025-01-03', 500, null, 0, null), (1, '2025-01-04', 300, 10, 400, 0)`);
    // 2: hézag (hiányzik 01-02) → kimarad
    await q(`INSERT INTO steam_wl_days (appid, date, adds, deletes, purchases, gifts) VALUES (2, '2025-01-01', 9000, 0, 0, 0), (2, '2025-01-03', 9000, 0, 0, 0), (2, '2025-01-04', 0, 0, 5, 0)`);
    // 3: ismeretlen hozzáadás egy napon → kimarad
    await q(`INSERT INTO steam_wl_days (appid, date, adds, deletes, purchases, gifts) VALUES (3, '2025-01-01', null, 0, 0, 0), (3, '2025-01-02', 500, 0, 0, 0), (3, '2025-01-03', 7000, 0, 3, 0)`);
    // 4: még nem jelent meg (nincs vásárlás) → kimarad
    await q(`INSERT INTO steam_wl_days (appid, date, adds, deletes, purchases, gifts) VALUES (4, '2025-01-01', 8000, 0, 0, 0)`);
    expect(await ownWishlistAtRelease()).toEqual([{ appid: '1', balance: 3350 }]);
    const c = await ownCalibration();
    expect(c.steam.wishlistMedian).toBe(3350);
    expect(c.steam.wishlistGames).toBe(1);
  });

  it('régebbi szabályverzió: az app azonnal újraszámol (a régi verziószám marad), a chat a régi szabállyal pontozottat újra megkapja; „remaining” a teljes hátralék', async () => {
    const t = await rust();
    await ingestScores({ scores: [{ providerThreadId: t.providerThreadId, basisKey: t.basisKey, gameName: '', dims: aiDims(9), peers: peersIn }] }, keyId);
    const r0 = (await scoresForChat()).remaining;                          // a többi (még nem pontozott) pitch-szál a demóadatban
    await q(`UPDATE app_settings SET updated_at = now() - interval '2 hours'`);
    await q(`UPDATE publisher_scores SET rubric_version = 2, created_at = now() - interval '1 hour' WHERE thread_id = $1`, [t.threadId]);
    const f = await scoresForChat();
    expect(f.threads.some((x) => x.threadId === t.threadId)).toBe(true);
    expect(f.remaining).toBe(r0 + 1);
    await q(`UPDATE publisher_scores SET dims = jsonb_set(dims, '{csapat,rating}', '9') WHERE thread_id = $1`, [t.threadId]);
    expect(await rescoreDue(10)).toBe(0);                                  // jelzés nélkül nincs újraszámolás
    // a migráció jelzése (publisher_score.recalc) → a worker újraszámol, de a szabályverzió 2 marad (a chat újrapontozza)
    await q(`INSERT INTO app_settings (key, value, updated_at) VALUES ('publisher_score.recalc', '{}', now()) ON CONFLICT (key) DO UPDATE SET updated_at = now()`);
    await q(`UPDATE publisher_scores SET dims = jsonb_set(dims, '{csapat,rating}', '9') WHERE thread_id = $1`, [t.threadId]);   // a régi szabály szerinti pont
    expect(await rescoreDue(10)).toBe(1);
    const s = (await latestScore(t.threadId))!;
    expect(s.rubricVersion).toBe(2);
    expect(s.dims.csapat.rating).toBe(7);
    expect((await scoresForChat()).threads.some((x) => x.threadId === t.threadId)).toBe(true);
    expect(await rescoreDue(10)).toBe(0);
    const howTo = (await scoresForChat()).howTo.join(' ');
    expect(howTo).toMatch(/HASONLÓSÁG alapján válassz, NE a siker alapján/);
    expect(howTo).toMatch(/bolti leírás/);
  });

  it('rövid pont listákhoz: szálanként, játékonként (a legjobb) és projektenként', async () => {
    const t = await rust();
    await ingestScores({ scores: [{ providerThreadId: t.providerThreadId, basisKey: t.basisKey, gameName: '', dims: aiDims(5) }] }, keyId);
    const b = (await psBriefs([t.threadId])).get(t.threadId)!;
    expect(b).toMatchObject({ scoreMin: 16.5, scoreMax: 83.5, prescreen: 'adat_kell', threadId: t.threadId });
    expect((await psBriefs([])).size).toBe(0);
    const g = (await q1<{ id: string }>(`INSERT INTO games (name, norm_name) VALUES ('Rustwood Tactics', 'rustwood tactics') RETURNING id`))!.id;
    await q(`UPDATE mail_threads SET game_id = $2 WHERE id = $1`, [t.threadId, g]);
    const other = (await q1<{ id: string }>(`SELECT id FROM mail_threads WHERE id <> $1 LIMIT 1`, [t.threadId]))!.id;
    await q(`UPDATE mail_threads SET game_id = $2 WHERE id = $1`, [other, g]);
    await q(`INSERT INTO publisher_scores (thread_id, basis_key, game_name, dims, score_min, score_max, trust, prescreen, source) VALUES ($1, 'x', '', '{}', 72, 90, 70, 'atment', 'app')`, [other]);
    expect((await psBriefsForGames([g])).get(g)).toMatchObject({ scoreMin: 72, threadId: other });     // a játék legjobb szála
    await q(`UPDATE mail_threads SET hidden_at = now() WHERE id = $1`, [other]);
    expect((await psBriefsForGames([g])).get(g)).toMatchObject({ scoreMin: 16.5, threadId: t.threadId });   // rejtett levelezés nem számít
    const p = (await q1<{ id: string }>(`INSERT INTO projects (name, kind) VALUES ('Rust', 'asztalon') RETURNING id`))!.id;
    expect(await psBriefForProject(p)).toBeNull();
    await q(`UPDATE mail_threads SET project_id = $2 WHERE id = $1`, [t.threadId, p]);
    expect(await psBriefForProject(p)).toMatchObject({ scoreMin: 16.5, threadId: t.threadId });
  });

  it('a régi (1. lépés szerinti) pontot újra kéri a chattől', async () => {
    const t = await rust();
    await ingestScores({ scores: [{ providerThreadId: t.providerThreadId, basisKey: t.basisKey, gameName: '', dims: aiDims(5) }] }, keyId);
    expect((await scoresForChat()).threads.some((x) => x.threadId === t.threadId)).toBe(false);
    await q(`UPDATE publisher_scores SET rubric_version = 1 WHERE thread_id = $1`, [t.threadId]);
    expect((await scoresForChat()).threads.some((x) => x.threadId === t.threadId)).toBe(true);
  });
});

describe('végső kapu, döntési kártya, felülbírálás, újraszámolás', () => {
  async function scored(rating = 9) {
    const t = await rust();
    await ingestScores({ scores: [{ providerThreadId: t.providerThreadId, basisKey: t.basisKey, gameName: 'Rustwood Tactics', dims: aiDims(rating), peers: peersIn }] }, keyId);
    return t;
  }
  async function linkGame(threadId: string) {
    const g = (await q1<{ id: string }>(`INSERT INTO games (name, norm_name) VALUES ('Rustwood Tactics', 'rustwood tactics') RETURNING id`))!.id;
    await q(`UPDATE mail_threads SET game_id = $2 WHERE id = $1`, [threadId, g]);
    return g;
  }
  async function qaReport(gameId: string, score: number, critical = false) {
    const tester = (await q1<{ id: string }>(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`))!.id;
    const a = (await q1<{ id: string }>(`INSERT INTO qa_assignments (game_id, tester_id, assigned_by, status, due_on) VALUES ($1, $2, $2, 'submitted', current_date) RETURNING id`, [gameId, tester]))!.id;
    await q(`INSERT INTO qa_reports (assignment_id, game_id, tester_id, s_gameplay, s_visual, s_technical, s_vr, s_unique, s_replay, s_commercial, strengths, weaknesses, bugs, suggestions, overall, device, playtime_min, build, tested_on, confirmed, critical)
      VALUES ($1,$2,$3,$4,$4,$4,$4,$4,$4,$4,'a','b','c','d','e','Quest 3',60,'1.0',current_date,true,$5)`, [a, gameId, tester, score, critical]);
  }

  it('kapu: játék-adatlap / QA nélkül „Emberi teszt kell”; „Kell” ilyenkor nem adható (a QA-kapu nem kerülhető meg); „Nem kell” és „További adat” igen, naplózva', async () => {
    const out0 = (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM demo_mailbox WHERE direction = 'out'`))!.n;
    const t = await scored();
    const s = (await latestScore(t.threadId))!;
    const g = await gateFor(t.threadId, s);
    expect(g.status).toBe('QA');
    expect(g.items.find((i) => i.key === 'benchmark')!.ok).toBe(true);           // 3 hasonló játék + rögzített piac-mérce (7. szabályverzió) → adatból számolt piac
    await expect(decide(t.threadId, 'kell', 'Nagyon tetszik.', uid)).rejects.toMatchObject({ code: 'QA_GATE' });
    expect((await decide(t.threadId, 'tovabbi_adat', '', uid)).gate).toBe('QA');
    await decide(t.threadId, 'nem_kell', '', uid);
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM publisher_decisions WHERE thread_id = $1`, [t.threadId]))!.n).toBe(2);
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'publisher_decision'`))!.n).toBe(2);
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM demo_mailbox WHERE direction = 'out'`))!.n).toBe(out0);      // levél nem ment ki
  });

  /** Teljes adat a végső kapuhoz: megjelent VR-játék a Steamen (trailer, 3000 értékelés, 96%), 20 VR-creator, a fejlesztő 10 / 12 óra alatt válaszolt. */
  async function richSetup(threadId: string) {
    const steam = { appId: 4242, name: 'Rustwood Tactics', url: 'https://store.steampowered.com/app/4242/', fetchedAt: new Date().toISOString(), price: '$19.99', free: false,
      releaseDate: '1 Mar, 2026', comingSoon: false, genres: ['Strategy'], vr: true, screenshot: 'https://cdn.example/s.jpg', headerImage: null, developers: ['Quiet Fox'],
      reviews: { total: 3000, positive: 2880, negative: 120, pct: 96, desc: 'Very Positive', scope: 'all' }, priceDetail: { currency: 'USD', list: 19.99, final: 19.99, discountPct: 0 },
      trailer: { hls: 'https://cdn.example/t.m3u8', mp4: null, webm: null, poster: null } };
    await q(`UPDATE mail_threads SET store_check = $2 WHERE id = $1`, [threadId, JSON.stringify({ key: 'rich', at: new Date().toISOString(), verdict: 'erdemes', reason: '', similar: [], items: [{ store: 'steam', url: steam.url, steam }] })]);
    for (let i = 0; i < 20; i++) await q(`INSERT INTO creators (name, norm_name, focus) VALUES ($1, $1, '{vr,horror}')`, [`VR Creator ${i}`]);
    await q(`INSERT INTO creators (name, norm_name, focus, blocked) VALUES ('Tiltott', 'tiltott', '{vr}', true)`);
    await q(`INSERT INTO mail_messages (thread_id, provider_message_id, direction, from_addr, body_text, sent_at) VALUES
      ($1, 'rich-o1', 'out', 'info@arctavia.games', 'Could you share more?', now() - interval '10 days'), ($1, 'rich-i1', 'in', 'theo@quietfox.example', 'Sure, here it is.', now() - interval '10 days' + interval '10 hours'),
      ($1, 'rich-o2', 'out', 'info@arctavia.games', 'Thanks!', now() - interval '9 days'), ($1, 'rich-i2', 'in', 'theo@quietfox.example', 'Great.', now() - interval '9 days' + interval '12 hours'),
      ($1, 'rich-auto', 'in', 'theo@quietfox.example', 'I am out of office.', now() - interval '9 days' + interval '1 minute')`, [threadId]);
    await q(`UPDATE mail_messages SET is_automated = true WHERE provider_message_id = 'rich-auto'`);
  }

  it('QA után a félúti ellenőrzés számít (worker); a kapu a hiányzó adatot mutatja; „Kell” csak indokkal (felülbírálás); minden kapupont megvan → „Döntésre kész”', async () => {
    await ownSteamGame();
    await richSetup((await q1<{ id: string }>(`SELECT id FROM mail_threads WHERE subject LIKE 'New game pitch – Rustwood%'`))!.id);
    const t = await rust();
    const nine = { rating: 9, quote: QUOTE, note: '' };
    await ingestScores({ scores: [{ providerThreadId: t.providerThreadId, basisKey: t.basisKey, gameName: 'Rustwood Tactics', dims: aiDims(9), peers: peersIn, subs: { utem: nine, kozosseg: nine, penzugyi_kockazat: nine } }] }, keyId);
    let s = (await latestScore(t.threadId))!;
    const subOf = (x: typeof s, key: string) => Object.values(x.dims).flatMap((d) => d.subs ?? []).find((y) => y.key === key)!;
    expect(subOf(s, 'platform')).toMatchObject({ rating: 10, source: 'store' });                       // a Steam VR-kategóriája
    expect(subOf(s, 'elso_benyomas')).toMatchObject({ rating: 9, source: 'adat' });                    // 96% pozitív, 3000 értékelés
    expect(subOf(s, 'kozonseg_meret')).toMatchObject({ rating: 10, source: 'adat', weak: true });      // 3000 / 500 = 6× → 10
    expect(subOf(s, 'megbizhatosag')).toMatchObject({ rating: 9, source: 'adat' });                    // 10 és 12 óra (az automatikus válasz nem számít) → medián 11 óra
    expect(subOf(s, 'megbizhatosag').weak).toBeFalsy();
    expect(subOf(s, 'creator_illeszkedes')).toMatchObject({ rating: 9, source: 'adat' });              // 20 nem tiltott VR-creator
    expect(subOf(s, 'anyagok')).toMatchObject({ rating: 8, source: 'store' });
    expect(subOf(s, 'bolti_allapot')).toMatchObject({ rating: 10, source: 'store' });
    expect(subOf(s, 'build').rating).toBeNull();                                                       // nem ígért buildet, QA még nincs
    expect(s.facts.stage).toMatchObject({ stage: 1, threshold: 45 });
    const gid = await linkGame(t.threadId);
    await qaReport(gid, 9);
    const before = (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM publisher_scores WHERE thread_id = $1`, [t.threadId]))!.n;
    expect(await rescoreDue(10)).toBeGreaterThanOrEqual(1);
    expect(await rescoreDue(10)).toBe(0);                                                // változás nélkül nem vesz elő újra
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM publisher_scores WHERE thread_id = $1`, [t.threadId]))!.n).toBe(before + 1);   // a régi megmarad
    s = (await latestScore(t.threadId))!;
    expect(s.source).toBe('app');
    expect(subOf(s, 'qa')).toMatchObject({ rating: 9, source: 'adat' });
    expect(subOf(s, 'build')).toMatchObject({ rating: 10, source: 'adat' });                           // kipróbált build
    // kézzel: piac (VR-mérce 100: 10) 12 + 7×0,7 = 16,9; minőség 9×1,9 + 9×0,6 = 22,5; közönség 10×0,6 + 7×0,2 + 7×0,2 = 8,8; megtérülés (korai becslés 10) 6 + 7×0,2 = 7,4;
    // platform 10; csapat 9×0,1 + 7×0,1 = 1,6; készültség 10×0,6 + 10×0,3 + 7×0,1 = 9,7; marketing 8×0,2 + 9×0,2 + 7×0,1 = 4,1 → 81; nyitott: trend 6, korábbi játékok 3, pesszimista 2
    expect(s).toMatchObject({ scoreMin: 81, scoreMax: 92 });
    expect(s.facts.stage).toEqual({ stage: 2, stageMin: 81, stageMax: 90, available: 98, threshold: 60, prop: null });
    expect(s.prescreen).toBe('atment');
    let g = await gateFor(t.threadId, s);
    expect(g.status).toBe('NEEDS_DATA');
    expect(g.missing).toEqual(expect.arrayContaining(['Három pénzügyi forgatókönyv', 'Jogok és szerződéses kockázatok tisztázva (elvi szinten)']));
    expect(g.items.find((i) => i.key === 'complete')!.ok).toBe(true);                // minden szempontra van legalább egy részpont
    await expect(decide(t.threadId, 'kell', '', uid)).rejects.toMatchObject({ code: 'REASON_REQUIRED' });
    const d = await decide(t.threadId, 'kell', 'Stratégiai cím, a pénzügyet utólag pótoljuk.', uid);
    expect(d).toMatchObject({ against: true, gate: 'NEEDS_DATA' });
    // pénzügy + jogok + profit-mérce → minden adat megvan
    await q(`INSERT INTO game_finance_versions (game_id, version, inputs, created_by) VALUES ($1, 1, $2, $3)`, [gid, JSON.stringify({ model: 'premium', currency: 'HUF', fxRateToHuf: 1,
      scenarios: { pesszimista: { units: 20000, avgPrice: 6000 }, alap: { units: 40000, avgPrice: 6000 }, optimista: { units: 80000, avgPrice: 6000 } }, dealStructure: 'fix_plus_pct',
      guaranteedFeeHuf: 2_000_000, commissionPct: 20, plannedHours: 200, hourlyCostHuf: 10000 }), uid]);
    await q(`UPDATE mail_threads SET ps_rights_ok_at = now() WHERE id = $1`, [t.threadId]);
    await savePsSettings({ ...DEFAULT_SETTINGS, anchors: { ...DEFAULT_SETTINGS.anchors, profitHuf: 1_000_000 } }, uid);
    await rescoreDue(10);
    s = (await latestScore(t.threadId))!;
    expect(s.facts.megterules!.stage).toBe('penzugy');
    const fin = s.facts.own!.finance!;
    expect(subOf(s, 'profit').rating).toBe(ratioRating(fin.alap, 1_000_000));
    expect(subOf(s, 'lefele')).toMatchObject({ rating: ratioRating(fin.pesszimista, 1_000_000), stage: 3 });
    g = await gateFor(t.threadId, s);
    expect(g.items.filter((i) => !i.ok).map((i) => i.key)).not.toContain('finance');
    // profit és pesszimista is ≫ 1 000 000 Ft → 10 / 10: 81 + 2 = 83 (a hiányzó trend és korábbi játékok 0-nak számít a végleges pontban)
    expect([subOf(s, 'profit').rating, subOf(s, 'lefele').rating]).toEqual([10, 10]);
    // adatbizalom (részpontonként): ismert 91 pont → 36,4; minőség 35 × 83,05 / 91 = 31,9; friss bolti adat 25 → 93,3 → 93
    expect(s).toMatchObject({ scoreMin: 83, scoreMax: 92, trust: 93 });
    expect(g.status).toBe('DONTESRE_KESZ');
    expect(g.missing).toEqual([]);
    expect((await decide(t.threadId, 'kell', '', uid)).against).toBe(false);
    // ha a bizalmi küszöb 95, már nem kerül döntésre (magas pont alacsonyabb bizalommal → adat kell)
    await savePsSettings({ ...DEFAULT_SETTINGS, trustMin: 95, anchors: { ...DEFAULT_SETTINGS.anchors, profitHuf: 1_000_000 } }, uid);
    expect((await gateFor(t.threadId, s)).status).toBe('NEEDS_DATA');
    // és ha a végleges küszöb 90: küszöb alatt
    await savePsSettings({ ...DEFAULT_SETTINGS, final: 90, anchors: { ...DEFAULT_SETTINGS.anchors, profitHuf: 1_000_000 } }, uid);
    expect((await gateFor(t.threadId, s)).status).toBe('KUSZOB_ALATT');
  });

  it('félúti ellenőrzés (Dani: „Magától elutasít”): emberi teszt után a 60-as küszöb számít – gyenge QA-val „nem ment át” (ez a pitch-elutasítás alapja)', async () => {
    const t = await scored(2);
    expect((await latestScore(t.threadId))!.prescreen).toBe('adat_kell');            // az első szűrésben még sok a nyitott részpont
    const gid = await linkGame(t.threadId);
    await qaReport(gid, 2);
    await rescoreDue(10);
    const s = (await latestScore(t.threadId))!;
    // chat 21 pont × 0,2 = 4,2; hasonló játékok 2000 értékeléssel a 6000-es PC-mércéhez 1 × 1,2; QA 2 × 1,9 = 3,8; build (kipróbálva) 6; 90%-os pozitív arány 7 × 0,7 = 4,9 → 20,1;
    // a félúti lépcsőben nyitott 98 − 21 − 12 − 19 − 6 − 7 = 33 → legjobb eset 53,1 < 60
    expect(s.facts.stage).toEqual({ stage: 2, stageMin: 20.1, stageMax: 53.1, available: 98, threshold: 60, prop: null });
    expect(s.prescreen).toBe('nem_ment_at');
  });

  it('kritikus QA-hiba → „Emberi teszt kell” marad', async () => {
    const t = await scored();
    const gid = await linkGame(t.threadId);
    await qaReport(gid, 8, true);
    await rescoreDue(10);
    const s = (await latestScore(t.threadId))!;
    expect(s.dims.minoseg.subs!.find((x) => x.key === 'qa')!.rating).toBe(4);
    expect((await gateFor(t.threadId, s)).status).toBe('QA');
  });

  it('felülbírálás: indokkal, új sor (a régi megmarad), a minőség nem írható felül, és egy új chat-pontozás után is megmarad', async () => {
    const t = await scored(5);
    await expect(overrideDim(t.threadId, 'csapat', 9, '', uid)).rejects.toMatchObject({ code: 'REASON_REQUIRED' });
    await expect(overrideDim(t.threadId, 'minoseg', 9, 'Kipróbáltam.', uid)).rejects.toMatchObject({ code: 'QA_ONLY' });
    const n0 = (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM publisher_scores WHERE thread_id = $1`, [t.threadId]))!.n;
    expect((await overrideDim(t.threadId, 'csapat', 9, 'Ismerjük a csapatot, két sikeres megjelenés.', uid)).changed).toBe(true);
    let s = (await latestScore(t.threadId))!;
    expect(s.source).toBe('ember');
    expect(s.dims.csapat).toMatchObject({ rating: 9, overridden: { from: 5, reason: 'Ismerjük a csapatot, két sikeres megjelenés.' } });
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM publisher_scores WHERE thread_id = $1`, [t.threadId]))!.n).toBe(n0 + 1);
    await ingestScores({ scores: [{ providerThreadId: t.providerThreadId, basisKey: t.basisKey, gameName: '', dims: aiDims(3), peers: peersIn }] }, keyId);
    s = (await latestScore(t.threadId))!;
    expect(s.dims.csapat.rating).toBe(9);
    expect(s.dims.keszultseg.rating).toBe(3);
    await overrideDim(t.threadId, 'csapat', null, '', uid);
    expect((await latestScore(t.threadId))!.dims.csapat.rating).toBe(3);
  });

  it('a minőség belső védelem szerint sem írható felül (közvetlen újraszámolásnál sem); változás nélküli újraszámolás megjelölve, a worker nem veszi elő újra', async () => {
    const t = await scored(5);
    await rescore(t.threadId, { source: 'ember', userId: uid, reason: 'x' }, { minoseg: { rating: 10, reason: 'trükk', by: uid, at: new Date().toISOString(), from: null } });
    expect((await latestScore(t.threadId))!.dims.minoseg.rating).toBe(5);
    // beállítás mentése (azonos értékkel) → a worker újraszámolja; nincs változás → nem ír új sort, de megjelöli
    const n0 = (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM publisher_scores WHERE thread_id = $1`, [t.threadId]))!.n;
    await savePsSettings(DEFAULT_SETTINGS, uid);
    expect(await rescoreDue(10)).toBe(0);
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM publisher_scores WHERE thread_id = $1`, [t.threadId]))!.n).toBe(n0);
    expect((await q1<{ r: string | null }>(`SELECT rescored_at AS r FROM publisher_scores WHERE thread_id = $1 ORDER BY created_at DESC LIMIT 1`, [t.threadId]))!.r).not.toBeNull();
  });

  it('változás nélküli újraszámolás nem ír új sort; a profilváltás igen (automatizált → Automation Score kapupont)', async () => {
    const t = await scored(6);
    expect((await rescore(t.threadId, { source: 'app', reason: 'x' })).changed).toBe(false);
    await q(`UPDATE mail_threads SET ps_profile = 'automatizalt' WHERE id = $1`, [t.threadId]);
    expect((await rescore(t.threadId, { source: 'ember', userId: uid, reason: 'Profil.' })).changed).toBe(true);
    const s = (await latestScore(t.threadId))!;
    expect(s.profile).toBe('automatizalt');
    const g = await gateFor(t.threadId, s);
    expect(g.items.map((i) => i.key)).toEqual(expect.arrayContaining(['automation', 'capacity']));
  });
});
