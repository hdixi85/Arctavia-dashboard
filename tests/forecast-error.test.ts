import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q } from '@/lib/db';
import { errorStats, expectedShare, makeCheck, reviewEstimate, scaleRange } from '@/lib/forecast-error';
import { addLink, createGame } from '@/lib/games';
import { releaseOverview, releaseView } from '@/lib/release-tracking';
import { addDays } from '@/lib/release-util';
import { budapestDay } from '@/lib/time';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/**
 * Előrejelzési hibamérés (V1.8 15.; Dani 2026-12-20: a becslés az első évre szól, +30 / +90 a saját eladási görbével; eladás + értékelésszám).
 * MAE / medián abszolút hiba / sávlefedettség / mintaelemszám; 3 alatt nincs hibaszám; MAPE nincs. BIZALMAS: csak admin.
 */
describe('tiszta számítások', () => {
  it('várt rész: +365 = 1; +30 = 1. hónap; +90 = első 3 hónap; görbe nélkül / hibás görbénél null', () => {
    const curve = [0.5, 0.1, 0.1, 0.05, 0.05, 0.04, 0.04, 0.03, 0.03, 0.02, 0.02, 0.02];
    expect(expectedShare(365, null)).toBe(1);
    expect(expectedShare(30, curve)).toBe(0.5);
    expect(expectedShare(90, curve)).toBeCloseTo(0.7);
    expect(expectedShare(30, null)).toBeNull();
    expect(expectedShare(90, curve.slice(0, 11))).toBeNull();
    expect(expectedShare(30, [0, ...curve.slice(1)])).toBeNull();
    expect(expectedShare(30, [-1, ...curve.slice(1)])).toBeNull();
    expect(scaleRange({ pesszimista: 100, alap: 201, optimista: 300 }, 0.5)).toEqual({ pesszimista: 50, alap: 101, optimista: 150 });
  });

  it('értékelésszám-becslés: az azonos boltbeli hasonló játékok negyedei; 3 alatt nincs', () => {
    const peers = [{ store: 'steam', reviews: 40 }, { store: 'steam', reviews: 60 }, { store: 'steam', reviews: 100 }, { store: 'quest', reviews: 9999 }, { store: 'steam', reviews: null }];
    expect(reviewEstimate(peers, 'steam')).toEqual({ pesszimista: 50, alap: 60, optimista: 80 });
    expect(reviewEstimate(peers, 'quest')).toBeNull();
    expect(reviewEstimate(peers.slice(0, 2), 'steam')).toBeNull();
    expect(reviewEstimate(null, 'steam')).toBeNull();
    expect(reviewEstimate(peers, null)).toBeNull();
  });

  it('ellenőrzési pont: ítélet és abszolút hiba csak becslés + tény mellett; 0 tény is mérhető (nincs osztás)', () => {
    const e = { pesszimista: 100, alap: 200, optimista: 300 };
    expect(makeCheck('eladas', 365, e, null, 0)).toMatchObject({ verdict: 'alatta', absError: 200, share: 1 });
    expect(makeCheck('eladas', 30, e, null, 50)).toMatchObject({ share: null, expected: null, verdict: null, absError: null });
    expect(makeCheck('eladas', 365, e, null, null)).toMatchObject({ verdict: null, absError: null });
    expect(makeCheck('ertekeles', 365, null, null, 10)).toMatchObject({ expected: null, verdict: null });
  });

  it('összesítés: 3 alatt nincs szám; lefedettség, átlag és medián abszolút hiba; 5 alatt „kevés adat”', () => {
    const e = { pesszimista: 100, alap: 200, optimista: 300 };
    const two = [makeCheck('eladas', 365, e, null, 150), makeCheck('eladas', 365, e, null, 400)];
    const s2 = errorStats(two).find((s) => s.measure === 'eladas' && s.offset === 365)!;
    expect(s2).toMatchObject({ n: 2, inside: 1, over: 1, under: 0, coveragePct: null, mae: null, medae: null, few: true });
    const four = [...two, makeCheck('eladas', 365, e, null, 50), makeCheck('eladas', 365, e, null, 210)];   // hibák: 50, 200, 150, 10
    const s4 = errorStats(four).find((s) => s.measure === 'eladas' && s.offset === 365)!;
    expect(s4).toMatchObject({ n: 4, inside: 2, over: 1, under: 1, coveragePct: 50, mae: 102.5, medae: 100, few: true });
    const five = [...four, makeCheck('eladas', 365, e, null, 200)];
    expect(errorStats(five).find((s) => s.measure === 'eladas' && s.offset === 365)).toMatchObject({ n: 5, coveragePct: 60, medae: 50, few: false });
    // a többi mérés / nap üres, és a tény nélküli pont nem számít
    const st = errorStats([...five, makeCheck('eladas', 365, e, null, null)]);
    expect(st).toHaveLength(6);
    expect(st.find((s) => s.measure === 'eladas' && s.offset === 365)?.n).toBe(5);
    expect(st.filter((s) => !(s.measure === 'eladas' && s.offset === 365)).every((s) => s.n === 0 && s.mae === null)).toBe(true);
  });
});

describe('adatbázis', () => {
  const today = () => budapestDay(new Date());
  let rel = '', own = '', pitched = '';
  beforeEach(async () => {
    await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await migrate(false);
    await seed(false);
    rel = addDays(today(), -400);
    own = await createGame({ name: 'Own Rocket VR', origin: 'kezi' });
    await addLink(own, 'https://store.steampowered.com/app/4444/Own_Rocket_VR/', { sourceType: 'kezi' });
    await q(`UPDATE games SET release_on = $2 WHERE id = $1`, [own, rel]);
    pitched = await createGame({ name: 'Pitched Blade', origin: 'pitch' });
    await addLink(pitched, 'https://store.steampowered.com/app/5555/Pitched_Blade/', { sourceType: 'email' });
    await q(`UPDATE games SET release_on = $2 WHERE id = $1`, [pitched, rel]);
    await q(`INSERT INTO mail_threads (provider, provider_thread_id, subject, last_message_at, game_id) VALUES ('demo', 'th-pb', 'Pitch: Pitched Blade', now(), $1)`, [pitched]);
    // saját Steam-eladás: megjelenés napján 100, +20. napon 50, +200. napon 30 → saját görbe: 1. hónap 150/180, 7. hónap 30/180
    for (const [d, units, net] of [[rel, 100, 900], [addDays(rel, 20), 50, 450], [addDays(rel, 200), 30, 270]] as const) {
      await q(`INSERT INTO steam_fin_dates (date, date_text, status) VALUES ($1::date, $1::text, 'done') ON CONFLICT DO NOTHING`, [d]);
      await q(`INSERT INTO steam_fin_rows (date, row_key, primary_appid, gross_units_sold, net_units_sold, net_sales_usd) VALUES ($1, $2, 4444, $3, $3, $4)`, [d, 'k' + d, units, net]);
    }
    await q(`INSERT INTO steam_fin_runs (kind, started_at, finished_at, ok) VALUES ('sync', now(), now(), true)`);
  }, 30000);
  afterAll(async () => { await closePool(); });

  const peers = { store: 'steam', used: [{ store: 'steam', reviews: 40 }, { store: 'steam', reviews: 60 }, { store: 'steam', reviews: 100 }] };

  it('saját játék: eladás és értékelésszám a +30 / +90 / +365. napon, a +30 / +90 a saját görbével arányosítva', async () => {
    await q(`INSERT INTO publisher_scores (game_id, basis_key, dims, score_min, score_max, trust, prescreen, facts, created_at)
      VALUES ($1, 'a', '{}', 50, 70, 60, 'atment', $2, $3::date - 10)`, [own, JSON.stringify({ own: { estimate: { units: { pesszimista: 100, alap: 160, optimista: 200 }, basis: 'darab' } }, peers }), rel]);
    await q(`INSERT INTO game_metrics (game_id, store, day, reviews_total, positive, negative) VALUES ($1, 'steam', $2, 50, 45, 5), ($1, 'steam', $3, 70, 60, 10)`, [own, addDays(rel, 30), addDays(rel, 365)]);
    const pr = (await releaseView(own, true))!.admin!.prediction!;
    const c = (m: string, o: number) => pr.checks.find((x) => x.measure === m && x.offset === o)!;
    expect(pr.reviewEstimate).toEqual({ pesszimista: 50, alap: 60, optimista: 80 });
    expect(c('eladas', 30)).toMatchObject({ expected: { pesszimista: 83, alap: 133, optimista: 167 }, actual: 150, verdict: 'savon_belul', absError: 17 });
    expect(c('eladas', 30).share).toBeCloseTo(150 / 180);
    expect(c('eladas', 90)).toMatchObject({ actual: 150, verdict: 'savon_belul' });
    expect(c('eladas', 365)).toMatchObject({ expected: { pesszimista: 100, alap: 160, optimista: 200 }, actual: 180, verdict: 'savon_belul', absError: 20 });
    expect(c('ertekeles', 30)).toMatchObject({ expected: { pesszimista: 42, alap: 50, optimista: 67 }, actual: 50, verdict: 'savon_belul', absError: 0 });
    expect(c('ertekeles', 90)).toMatchObject({ actual: null, verdict: null });      // nincs pillanatkép a +90. nap körül – nem pótoljuk
    expect(c('ertekeles', 365)).toMatchObject({ actual: 70, verdict: 'savon_belul', absError: 10 });
    expect(pr.verdict).toBe('savon_belul');
    expect((await releaseView(own, false))!.admin).toBeUndefined();
  });

  it('tárgyalt játék: csak értékelésszám (eladás nincs); görbe nélkül csak a +365. nap mérhető; az összesítő 3 alatt nem ír számot', async () => {
    await q(`DELETE FROM steam_fin_rows`);   // nincs saját eladás → nincs 12 havi görbe
    const t = (await q<{ id: string }>(`SELECT id FROM mail_threads WHERE provider_thread_id = 'th-pb'`))[0];
    await q(`INSERT INTO publisher_scores (thread_id, basis_key, dims, score_min, score_max, trust, prescreen, facts, created_at) VALUES ($1, 'c', '{}', 20, 30, 50, 'nem_ment_at', $2, $3::date - 3)`,
      [t.id, JSON.stringify({ own: { estimate: { units: { pesszimista: 100, alap: 160, optimista: 200 }, basis: 'darab' } }, peers }), rel]);
    await q(`INSERT INTO game_metrics (game_id, store, day, reviews_total) VALUES ($1, 'steam', $2, 30), ($1, 'steam', $3, 95)`, [pitched, addDays(rel, 30), addDays(rel, 365)]);
    const pr = (await releaseView(pitched, true))!.admin!.prediction!;
    expect(pr.checks.every((x) => x.measure === 'ertekeles')).toBe(true);
    expect(pr.checks.find((x) => x.offset === 30)).toMatchObject({ share: null, expected: null, verdict: null });
    expect(pr.checks.find((x) => x.offset === 365)).toMatchObject({ actual: 95, verdict: 'felette', absError: 35 });
    const v = await releaseOverview(true);
    expect(v.forecast?.curve).toBe(false);
    expect(v.forecast?.stats.find((s) => s.measure === 'ertekeles' && s.offset === 365)).toMatchObject({ n: 1, over: 1, coveragePct: null, mae: null });
    expect((await releaseOverview(false)).forecast).toBeNull();
  });

  it('Meta Quest-es hasonló játékoknál a tény a Quest értékelésszáma (nem a Steamé)', async () => {
    const t = (await q<{ id: string }>(`SELECT id FROM mail_threads WHERE provider_thread_id = 'th-pb'`))[0];
    const qp = { store: 'quest', used: [{ store: 'quest', reviews: 40 }, { store: 'quest', reviews: 60 }, { store: 'quest', reviews: 100 }] };
    await q(`INSERT INTO publisher_scores (thread_id, basis_key, dims, score_min, score_max, trust, prescreen, facts, created_at) VALUES ($1, 'q', '{}', 50, 60, 50, 'atment', $2, $3::date - 3)`, [t.id, JSON.stringify({ peers: qp }), rel]);
    await q(`INSERT INTO game_metrics (game_id, store, day, reviews_total) VALUES ($1, 'steam', $2, 999)`, [pitched, addDays(rel, 365)]);
    await q(`INSERT INTO game_metrics (game_id, store, day, rating, rating_count) VALUES ($1, 'quest', $2, 4.2, 65)`, [pitched, addDays(rel, 365)]);
    const pr = (await releaseView(pitched, true))!.admin!.prediction!;
    expect(pr.reviewStore).toBe('quest');
    expect(pr.checks.find((x) => x.offset === 365)).toMatchObject({ actual: 65, verdict: 'savon_belul', absError: 5 });
  });

  it('összesítő 3 játéktól számot ír (értékelésszám, +365)', async () => {
    const ids = [pitched];
    for (const [i, name] of ['Alpha', 'Beta'].entries()) {
      const g = await createGame({ name: `${name} VR`, origin: 'pitch' });
      await addLink(g, `https://store.steampowered.com/app/${7000 + i}/${name}/`, { sourceType: 'email' });
      await q(`UPDATE games SET release_on = $2 WHERE id = $1`, [g, rel]);
      await q(`INSERT INTO mail_threads (provider, provider_thread_id, subject, last_message_at, game_id) VALUES ('demo', $2, 'Pitch', now(), $1)`, [g, 'th-' + name]);
      ids.push(g);
    }
    for (const [i, g] of ids.entries()) {
      await q(`INSERT INTO publisher_scores (game_id, basis_key, dims, score_min, score_max, trust, prescreen, facts, created_at) VALUES ($1, 'x', '{}', 50, 60, 50, 'atment', $2, $3::date - 3)`, [g, JSON.stringify({ peers }), rel]);
      await q(`INSERT INTO game_metrics (game_id, store, day, reviews_total) VALUES ($1, 'steam', $2, $3)`, [g, addDays(rel, 365), [55, 90, 40][i]]);   // sáv 50–80, alap 60: hibák 5, 30, 20
    }
    const s = (await releaseOverview(true)).forecast!.stats.find((x) => x.measure === 'ertekeles' && x.offset === 365)!;
    expect(s).toMatchObject({ n: 3, inside: 1, over: 1, under: 1, coveragePct: 33.3, mae: 18.3, medae: 20, few: true });
  });
});
