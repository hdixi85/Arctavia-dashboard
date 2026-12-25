import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { setAiMode, setAIProviderForTests } from '@/lib/ai';
import { createIngestKey } from '@/lib/ingest';
import { getThread } from '@/lib/inbox';
import { setMarketGapForTests } from '@/lib/market/sources';
import { setMarketFetchForTests } from './_steam-reviews';
import { decide, financeFor, gateFor, ingestScores, latestScore, rescoreDue, savePsSettings, scoresForChat, setProfile, DEFAULT_SETTINGS, CHAT_DIM_KEYS, type ChatDimKey, type GateItem } from '@/lib/publisher-score';
import { bandOf, cardExtras, computeProposal, executeDueProposals, holdLabel, openProposals, proposalStats, refreshProposals, tierOf } from '@/lib/ps-proposal';
import { currentFx, FX_FALLBACK, FxIn, hufToUsd, setFx } from '@/lib/fx';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/**
 * 9. végső kapu – 3. rész (Dani 2026-12-21): USD alapdeviza (kezdő árfolyam: EKB 2026-12-21), 30 000 USD ±10%, döntési javaslat;
 * 24 óra után magától CSAK „Nem kell” / „További adat”; „Kell”, prémium, határon, ismeretlen profit, szerződés / NDA / pénz → mindig Dani.
 */
const S = { premiumUsd: 30000, bandPct: 10 };
const item = (key: string, ok: boolean): GateItem => ({ key, ok, label: key.toUpperCase(), detail: 'd' });
const allOk = ['qa', 'benchmark', 'business', 'finance', 'rights', 'complete', 'score', 'trust'].map((k) => item(k, true));
const withFail = (...keys: string[]) => allOk.map((i) => (keys.includes(i.key) ? { ...i, ok: false } : i));
const P = (alap: number | null) => (alap === null ? null : { pesszimista: alap / 2, alap, optimista: alap * 2 });

describe('tiszta függvények: besorolás és javaslat', () => {
  it('sáv: 30 000 ± 10% → 27 000 – 33 000, mindkét vége „határon”', () => {
    expect(bandOf(S)).toEqual({ low: 27000, high: 33000 });
    expect(tierOf(null, S)).toBe('ismeretlen');
    expect(tierOf(0, S)).toBe('veszteseges');
    expect(tierOf(-5, S)).toBe('veszteseges');
    expect(tierOf(26999.99, S)).toBe('automatizalt');
    expect(tierOf(27000, S)).toBe('hataron');
    expect(tierOf(30000, S)).toBe('hataron');
    expect(tierOf(33000, S)).toBe('hataron');
    expect(tierOf(33000.01, S)).toBe('premium');
    expect(tierOf(20000, { premiumUsd: 30000, bandPct: 0 })).toBe('automatizalt');
    expect(tierOf(30000, { premiumUsd: 30000, bandPct: 0 })).toBe('hataron');
  });

  it('emberi teszt nélkül (QA) és felfüggesztve nincs javaslat', () => {
    expect(computeProposal({ gate: 'QA', items: allOk, profitUsd: P(10000), settings: S, legalOrMoney: false, humanKellBefore: false })).toBeNull();
    expect(computeProposal({ gate: 'PAUSED', items: allOk, profitUsd: P(10000), settings: S, legalOrMoney: false, humanKellBefore: false })).toBeNull();
  });

  it('„Kell” soha nem mehet magától – akkor sem, ha 30 000 alatt van', () => {
    const c = computeProposal({ gate: 'DONTESRE_KESZ', items: allOk, profitUsd: P(10000), settings: S, legalOrMoney: false, humanKellBefore: false })!;
    expect(c).toMatchObject({ proposal: 'kell', tier: 'automatizalt', autoAllowed: false });
    expect(c.holds).toEqual(['kell']);
  });

  it('veszteséges (teljes adat) → „Nem kell”, magától mehet; adathiány → „További adat”, magától mehet, ha a profit ismert és a sáv alatt van', () => {
    const a = computeProposal({ gate: 'DONTESRE_KESZ', items: allOk, profitUsd: P(-100), settings: S, legalOrMoney: false, humanKellBefore: false })!;
    expect(a).toMatchObject({ proposal: 'nem_kell', tier: 'veszteseges', autoAllowed: true, holds: [] });
    const b = computeProposal({ gate: 'NEEDS_DATA', items: withFail('benchmark'), profitUsd: P(10000), settings: S, legalOrMoney: false, humanKellBefore: false })!;
    expect(b).toMatchObject({ proposal: 'tovabbi_adat', tier: 'automatizalt', autoAllowed: true });
    expect(b.reasons[0]).toContain('BENCHMARK');
    // pénzügy nélkül a profit ismeretlen → nem tudni, hogy 30 000 alatt van-e → Dani dönt
    const c = computeProposal({ gate: 'NEEDS_DATA', items: withFail('finance'), profitUsd: null, settings: S, legalOrMoney: false, humanKellBefore: false })!;
    expect(c).toMatchObject({ proposal: 'tovabbi_adat', tier: 'ismeretlen', autoAllowed: false, holds: ['ismeretlen'] });
  });

  it('a jogok hiánya nem „További adat” (emberi lépés); a küszöb alatti pont / kapacitás „Nem kell”', () => {
    const a = computeProposal({ gate: 'NEEDS_DATA', items: withFail('rights'), profitUsd: P(10000), settings: S, legalOrMoney: false, humanKellBefore: false })!;
    expect(a.proposal).toBe('kell');
    expect(a.nextStep).toContain('jelöld be');
    const b = computeProposal({ gate: 'KUSZOB_ALATT', items: [...withFail('score'), item('capacity', false)], profitUsd: P(10000), settings: S, legalOrMoney: false, humanKellBefore: false })!;
    expect(b).toMatchObject({ proposal: 'nem_kell', autoAllowed: true });
    expect(b.reasons).toHaveLength(2);
  });

  it('te döntesz: prémium, határon, szerződés / pénz, korábbi emberi „Kell” – ilyenkor nincs 24 órás automatikus döntés', () => {
    const base = { gate: 'KUSZOB_ALATT' as const, items: withFail('score'), settings: S, legalOrMoney: false, humanKellBefore: false };
    expect(computeProposal({ ...base, profitUsd: P(50000) })!).toMatchObject({ tier: 'premium', autoAllowed: false, holds: ['premium'] });
    expect(computeProposal({ ...base, profitUsd: P(29000) })!).toMatchObject({ tier: 'hataron', autoAllowed: false, holds: ['hataron'] });
    expect(computeProposal({ ...base, profitUsd: P(10000), legalOrMoney: true })!).toMatchObject({ autoAllowed: false, holds: ['jogi_penz'] });
    expect(computeProposal({ ...base, profitUsd: P(10000), humanKellBefore: true })!).toMatchObject({ autoAllowed: false, holds: ['kell_volt'] });
    expect(holdLabel('hataron', S)).toContain('27');
    expect(holdLabel('premium', S)).toContain('33');
  });

  it('ujjlenyomat: a profit változása a sávon belül nem változtatja (a határidő marad), a besorolás igen', () => {
    const k = (alap: number) => computeProposal({ gate: 'KUSZOB_ALATT', items: withFail('score'), profitUsd: P(alap), settings: S, legalOrMoney: false, humanKellBefore: false })!.key;
    expect(k(10000)).toBe(k(20000));
    expect(k(10000)).not.toBe(k(29000));
  });

  it('árfolyam: kezdőérték az EKB 2026-12-21-i adatából (365,40 / 1,0707), a bemenet ellenőrzött', () => {
    expect(FX_FALLBACK.rate).toBeCloseTo(365.40 / 1.0707, 3);
    expect(hufToUsd(3_412_720, { rate: 341.272 })).toBeCloseTo(10000, 6);
    expect(hufToUsd(null, { rate: 341.272 })).toBeNull();
    expect(FxIn.safeParse({ rate: 3.4, date: '2026-12-21', source: 'elírás' }).success).toBe(false);
    expect(FxIn.safeParse({ rate: 350, date: '2026-12-21', source: 'MNB' }).success).toBe(true);
  });
});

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
const peersIn = [{ store: 'steam' as const, id: '9001', name: 'Peer One VR', why: 'VR' }, { store: 'steam' as const, id: '9002', name: 'Peer Two VR', why: 'VR' },
  { store: 'steam' as const, id: '9003', name: 'Peer Three VR', why: 'VR' }, { store: 'steam' as const, id: '9004', name: 'Old Classic VR', why: 'VR' }];
async function rust() {
  const t = (await scoresForChat()).threads.find((x) => /Rustwood/.test(x.subject));
  expect(t).toBeTruthy();
  return t!;
}
async function ownSteamGame() {
  const g = (await q1<{ id: string }>(`INSERT INTO games (name, norm_name, origin) VALUES ('Own Hit VR', 'own hit vr', 'kezi') RETURNING id`))!.id;
  await q(`INSERT INTO game_links (game_id, kind, url, norm_url, external_id, source_type) VALUES ($1, 'steam', 'https://store.steampowered.com/app/7001/', 'store.steampowered.com/app/7001', '7001', 'kezi')`, [g]);
  await q(`INSERT INTO steam_fin_dates (date, date_text, status) VALUES ('2025-01-01', '2025/01/01', 'done')`);
  await q(`INSERT INTO steam_fin_rows (date, row_key, line_item_type, primary_appid, net_units_sold, net_sales_usd) VALUES ('2025-01-01', 'a', 'Package', 7001, 15000, 150000), ('2025-01-01', 'b', 'Microtransaction', 7001, 999, 5000)`);
  await q(`INSERT INTO game_metrics (game_id, store, day, reviews_total) VALUES ($1, 'steam', current_date, 500)`, [g]);
}
async function richSetup(threadId: string) {
  const steam = { appId: 4242, name: 'Rustwood Tactics', url: 'https://store.steampowered.com/app/4242/', fetchedAt: new Date().toISOString(), price: '$19.99', free: false,
    releaseDate: '1 Mar, 2026', comingSoon: false, genres: ['Strategy'], vr: true, screenshot: 'https://cdn.example/s.jpg', headerImage: null, developers: ['Quiet Fox'],
    reviews: { total: 3000, positive: 2880, negative: 120, pct: 96, desc: 'Very Positive', scope: 'all' }, priceDetail: { currency: 'USD', list: 19.99, final: 19.99, discountPct: 0 },
    trailer: { hls: 'https://cdn.example/t.m3u8', mp4: null, webm: null, poster: null } };
  await q(`UPDATE mail_threads SET store_check = $2 WHERE id = $1`, [threadId, JSON.stringify({ key: 'rich', at: new Date().toISOString(), verdict: 'erdemes', reason: '', similar: [], items: [{ store: 'steam', url: steam.url, steam }] })]);
  for (let i = 0; i < 20; i++) await q(`INSERT INTO creators (name, norm_name, focus) VALUES ($1, $1, '{vr,horror}')`, [`VR Creator ${i}`]);
  await q(`INSERT INTO mail_messages (thread_id, provider_message_id, direction, from_addr, body_text, sent_at) VALUES
    ($1, 'rich-o1', 'out', 'info@arctavia.games', 'Could you share more?', now() - interval '10 days'), ($1, 'rich-i1', 'in', 'theo@quietfox.example', 'Sure, here it is.', now() - interval '10 days' + interval '10 hours'),
    ($1, 'rich-o2', 'out', 'info@arctavia.games', 'Thanks!', now() - interval '9 days'), ($1, 'rich-i2', 'in', 'theo@quietfox.example', 'Great.', now() - interval '9 days' + interval '12 hours')`, [threadId]);
}
/** Teljes végső kapu (a publisher-score-2 teszt szerint: 81,9 pont, bizalom 92, „Döntésre kész”), a megadott profil-mércével. */
async function ready() {
  await ownSteamGame();
  await richSetup((await q1<{ id: string }>(`SELECT id FROM mail_threads WHERE subject LIKE 'New game pitch – Rustwood%'`))!.id);
  const t = await rust();
  const nine = { rating: 9, quote: QUOTE, note: '' };
  await ingestScores({ scores: [{ providerThreadId: t.providerThreadId, basisKey: t.basisKey, gameName: 'Rustwood Tactics', dims: aiDims(9), peers: peersIn, subs: { utem: nine, kozosseg: nine, penzugyi_kockazat: nine } }] }, keyId);
  const gid = (await q1<{ id: string }>(`INSERT INTO games (name, norm_name, trailer) VALUES ('Rustwood Tactics', 'rustwood tactics', $1) RETURNING id`,
    [JSON.stringify({ store: 'steam', hls: 'https://cdn.example/t.m3u8', mp4: null, webm: null, poster: null, page: 'https://store.steampowered.com/app/4242/' })]))!.id;
  await q(`UPDATE mail_threads SET game_id = $2 WHERE id = $1`, [t.threadId, gid]);
  const a = (await q1<{ id: string }>(`INSERT INTO qa_assignments (game_id, tester_id, assigned_by, status, due_on) VALUES ($1, $2, $2, 'submitted', current_date) RETURNING id`, [gid, uid]))!.id;
  await q(`INSERT INTO qa_reports (assignment_id, game_id, tester_id, s_gameplay, s_visual, s_technical, s_vr, s_unique, s_replay, s_commercial, strengths, weaknesses, bugs, suggestions, overall, device, playtime_min, build, tested_on, confirmed, critical)
    VALUES ($1,$2,$3,9,9,9,9,9,9,9,'a','b','c','d','e','Quest 3',60,'1.0',current_date,true,false)`, [a, gid, uid]);
  await q(`INSERT INTO game_finance_versions (game_id, version, inputs, created_by) VALUES ($1, 1, $2, $3)`, [gid, JSON.stringify({ model: 'premium', currency: 'HUF', fxRateToHuf: 1,
    scenarios: { pesszimista: { units: 20000, avgPrice: 6000 }, alap: { units: 40000, avgPrice: 6000 }, optimista: { units: 80000, avgPrice: 6000 } }, dealStructure: 'fix_plus_pct',
    guaranteedFeeHuf: 2_000_000, commissionPct: 20, plannedHours: 200, hourlyCostHuf: 10000 }), uid]);
  await q(`UPDATE mail_threads SET ps_rights_ok_at = now() WHERE id = $1`, [t.threadId]);
  await savePsSettings({ ...DEFAULT_SETTINGS, anchors: { ...DEFAULT_SETTINGS.anchors, profitHuf: 1_000_000 } }, uid);
  await rescoreDue(10);
  const fin = (await financeFor(gid))!;
  return { threadId: t.threadId, gid, alapHuf: fin.alap };
}
/** Az árfolyamot úgy állítjuk, hogy a reális profit pont a kért USD legyen (a pénzügyi számítás forintban fix). */
async function profitUsd(usd: number, alapHuf: number) {
  await q(`INSERT INTO fx_rates (rate, rate_date, source) VALUES ($1, current_date, 'teszt')`, [alapHuf / usd]);
}
const proposalsOf = (threadId: string) => q<{ status: string; proposal: string; tier: string; holds: string[]; due_at: string | null; decision_id: string | null }>(
  `SELECT status, proposal, tier, holds, due_at, decision_id FROM publisher_proposals WHERE thread_id = $1 ORDER BY created_at`, [threadId]);

describe('adatbázissal: árfolyam, javaslat, 24 óra', () => {
  it('a migráció kezdőárfolyama megvan; admin átírja, az előző megmarad', async () => {
    expect(await currentFx()).toEqual({ rate: 341.272, date: '2026-12-21', source: FX_FALLBACK.source });
    await setFx({ rate: 350.5, date: '2026-12-22', source: 'MNB' }, uid);
    expect(await currentFx()).toMatchObject({ rate: 350.5, date: '2026-12-22', source: 'MNB' });
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM fx_rates`))!.n).toBe(2);
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'fx_rate_set'`))!.n).toBe(1);
  });

  it('prémium „Döntésre kész” → „Kell” javaslat, határidő nélkül (Dani dönt), értesítés; elfogadás → „elfogadva”, az árfolyam a döntésben', async () => {
    const r = await ready();
    expect((await gateFor(r.threadId, (await latestScore(r.threadId))!)).status).toBe('DONTESRE_KESZ');
    await profitUsd(50000, r.alapHuf);
    const res = await refreshProposals();
    expect(res.created).toBe(1);
    let p = await proposalsOf(r.threadId);
    expect(p).toHaveLength(1);
    expect(p[0]).toMatchObject({ status: 'nyitott', proposal: 'kell', tier: 'premium', due_at: null });
    expect(p[0].holds.sort()).toEqual(['kell', 'premium']);
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM notifications WHERE title LIKE '⚖️ Döntési javaslat:%'`))!.n).toBeGreaterThanOrEqual(1);
    // változatlan helyzet → nincs új javaslat / értesítés
    expect((await refreshProposals()).created).toBe(0);
    expect((await executeDueProposals()).done).toBe(0);
    expect(await openProposals()).toHaveLength(1);
    const c = (await cardExtras(r.threadId))!;
    expect(c).toMatchObject({ tier: 'premium', hours: 200, sharePct: 20, competitors: [], qa: { reports: 1, critical: 0 } });
    expect(c.profitUsd!.alap).toBeCloseTo(50000, 3);
    expect(c.video).toMatchObject({ kind: 'store', store: 'steam' });
    await decide(r.threadId, 'kell', '', uid);
    p = await proposalsOf(r.threadId);
    expect(p[0]).toMatchObject({ status: 'elfogadva' });
    const d = (await q1<{ snapshot: { fx: { rate: number }; profitUsd: { alap: number } }; auto: boolean; proposal_id: string | null }>(`SELECT snapshot, auto, proposal_id FROM publisher_decisions WHERE thread_id = $1`, [r.threadId]))!;
    expect(d.auto).toBe(false);
    expect(d.proposal_id).not.toBeNull();
    expect(d.snapshot.profitUsd.alap).toBeCloseTo(50000, 3);
    // döntés után (nincs új adat) nincs új javaslat
    expect((await refreshProposals()).created).toBe(0);
    expect(await proposalStats()).toMatchObject({ elfogadva: 1, felulbiralva: 0, magatol: 0, nyitott: 0 });
  });

  it('30 000 alatt, küszöb alatti pont → „Nem kell”, automatizált besorolás (újraszámolás), 24 óra után magától – ember nélkül, levél nélkül', async () => {
    const r = await ready();
    const out0 = (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM demo_mailbox WHERE direction = 'out'`))!.n;
    await profitUsd(10000, r.alapHuf);
    await savePsSettings({ ...DEFAULT_SETTINGS, final: 90, anchors: { ...DEFAULT_SETTINGS.anchors, profitHuf: 1_000_000 } }, uid);
    const res = await refreshProposals();
    expect(res.profiled).toBe(1);
    expect((await q1<{ p: string }>(`SELECT ps_profile AS p FROM mail_threads WHERE id = $1`, [r.threadId]))!.p).toBe('automatizalt');
    let p = await proposalsOf(r.threadId);
    expect(p).toHaveLength(1);
    expect(p[0]).toMatchObject({ status: 'nyitott', proposal: 'nem_kell', tier: 'automatizalt', holds: [] });
    const hours = (new Date(p[0].due_at!).getTime() - Date.now()) / 36e5;
    expect(hours).toBeGreaterThan(23.9);
    expect(hours).toBeLessThanOrEqual(24.01);
    expect((await executeDueProposals()).done).toBe(0);                                   // még nem járt le
    await q(`UPDATE publisher_proposals SET due_at = now() - interval '1 minute' WHERE thread_id = $1`, [r.threadId]);
    // régi szabályverziójú pontra nem dönt magától, és a javaslat is megmarad (2026-12-24)
    await q(`UPDATE publisher_scores SET rubric_version = rubric_version - 1 WHERE thread_id = $1`, [r.threadId]);
    expect(await executeDueProposals()).toEqual({ done: 0, dropped: 0 });
    await q(`UPDATE publisher_scores SET rubric_version = rubric_version + 1 WHERE thread_id = $1`, [r.threadId]);
    expect(await executeDueProposals()).toEqual({ done: 1, dropped: 0 });
    p = await proposalsOf(r.threadId);
    expect(p[0]).toMatchObject({ status: 'magatol' });
    const d = (await q1<{ decision: string; auto: boolean; created_by: string | null; reason: string }>(`SELECT decision, auto, created_by, reason FROM publisher_decisions WHERE thread_id = $1`, [r.threadId]))!;
    expect(d).toMatchObject({ decision: 'nem_kell', auto: true, created_by: null });
    expect(d.reason).toContain('24 óra után');
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM notifications WHERE title LIKE '⚖️ Magától eldöntve:%'`))!.n).toBeGreaterThanOrEqual(1);
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM demo_mailbox WHERE direction = 'out'`))!.n).toBe(out0);
    // a levél oldalán: magától, 24 óra után
    const v = await getThread(r.threadId, { admin: true });
    expect(v!.publisherScore!.decisions[0]).toMatchObject({ auto: true, decision: 'nem_kell' });
    expect((await refreshProposals()).created).toBe(0);
  });

  it('kézi profil marad; határon / szerződés a levelezésben → nincs határidő; ha közben megváltozik, a lejárt javaslat elavul, nem hajtódik végre', async () => {
    const r = await ready();
    await savePsSettings({ ...DEFAULT_SETTINGS, final: 90, anchors: { ...DEFAULT_SETTINGS.anchors, profitHuf: 1_000_000 } }, uid);
    await setProfile(r.threadId, 'premium', uid);                                         // kézzel választott
    await profitUsd(29000, r.alapHuf);
    await refreshProposals();
    expect((await q1<{ p: string }>(`SELECT ps_profile AS p FROM mail_threads WHERE id = $1`, [r.threadId]))!.p).toBe('premium');
    let p = await proposalsOf(r.threadId);
    expect(p[0]).toMatchObject({ proposal: 'nem_kell', tier: 'hataron', due_at: null, holds: ['hataron'] });
    // 10 000 USD → új javaslat határidővel (a régi elavul)
    await profitUsd(10000, r.alapHuf);
    await refreshProposals();
    p = await proposalsOf(r.threadId);
    expect(p.map((x) => x.status)).toEqual(['elavult', 'nyitott']);
    expect(p[1].due_at).not.toBeNull();
    expect((await q1<{ p: string }>(`SELECT ps_profile AS p FROM mail_threads WHERE id = $1`, [r.threadId]))!.p).toBe('premium');   // a kézi választást nem írja át
    // közben szerződés kerül a levelezésbe → lejáratkor nem hajtódik végre
    await q(`INSERT INTO mail_messages (thread_id, provider_message_id, direction, from_addr, body_text, sent_at) VALUES ($1, 'nda-1', 'in', 'theo@quietfox.example', 'Please sign the attached NDA first.', now())`, [r.threadId]);
    await q(`UPDATE publisher_proposals SET due_at = now() - interval '1 minute' WHERE thread_id = $1 AND status = 'nyitott'`, [r.threadId]);
    expect(await executeDueProposals()).toEqual({ done: 0, dropped: 1 });
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM publisher_decisions WHERE thread_id = $1`, [r.threadId]))!.n).toBe(0);
    await refreshProposals();
    p = await proposalsOf(r.threadId);
    expect(p[p.length - 1]).toMatchObject({ status: 'nyitott', due_at: null, holds: ['jogi_penz'] });
  });

  it('„Kell” magától soha (a decide is elutasítja); felülbírálás → „felülbírálva”', async () => {
    const r = await ready();
    await expect(decide(r.threadId, 'kell', '', null, { auto: true })).rejects.toMatchObject({ code: 'KELL_HUMAN' });
    await profitUsd(50000, r.alapHuf);
    await refreshProposals();
    await decide(r.threadId, 'tovabbi_adat', 'Még egy tesztet kérek.', uid);
    expect((await proposalsOf(r.threadId))[0]).toMatchObject({ status: 'felulbiralva' });
    expect((await refreshProposals()).created).toBe(0);                                   // a felülbírálás után (nincs új adat) nem jön újra
    expect(await proposalStats()).toMatchObject({ felulbiralva: 1 });
  });

  it('korábbi emberi „Kell” után új adatnál a „Nem kell” javaslat nem megy magától', async () => {
    const r = await ready();
    await profitUsd(50000, r.alapHuf);
    await decide(r.threadId, 'kell', '', uid);
    // új adat: gyenge második teszt → újraszámolás, a pont a küszöb alá esik
    await savePsSettings({ ...DEFAULT_SETTINGS, final: 99, anchors: { ...DEFAULT_SETTINGS.anchors, profitHuf: 1_000_000 } }, uid);
    await q(`UPDATE publisher_scores SET created_at = now() + interval '1 second' WHERE id = (SELECT id FROM publisher_scores WHERE thread_id = $1 ORDER BY created_at DESC LIMIT 1)`, [r.threadId]);
    await profitUsd(10000, r.alapHuf);
    await refreshProposals();
    const p = await proposalsOf(r.threadId);
    const last = p[p.length - 1];
    expect(last).toMatchObject({ status: 'nyitott', proposal: 'nem_kell', due_at: null });
    expect(last.holds).toContain('kell_volt');
  });
});
