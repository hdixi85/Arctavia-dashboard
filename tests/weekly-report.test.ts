import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { addLink, createGame } from '@/lib/games';
import { buildWeeklyReport, recentWeeklyReports, reportWeek, weeklyHeadline, weeklyReportTick } from '@/lib/weekly-report';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/**
 * Heti belső játékriport (V1.8 16. + 7.1): hétfő 8:30 után egyszer, az előző hétről (hétfő–vasárnap, Budapest).
 * Számok csak az adatbázisból; a saját eladás BIZALMAS (csak admin kapja meg); levelet nem küld.
 */
// 2026-03-09 hétfő; a riport hete 2026-03-02 (hétfő) – 2026-03-08 (vasárnap). Budapest télen UTC+1.
const MON_0900 = new Date('2026-03-09T08:00:00Z');   // 9:00 Budapest

describe('tiszta számítások', () => {
  it('a riport hete: az előző hétfő–vasárnap; hétfő 8:30-tól készülhet', () => {
    const w = reportWeek(MON_0900);
    expect([w.weekStart, w.weekEnd]).toEqual(['2026-03-02', '2026-03-08']);
    expect(w.from.toISOString()).toBe('2026-03-01T23:00:00.000Z');
    expect(w.to.toISOString()).toBe('2026-03-08T23:00:00.000Z');
    expect(w.dueAt.toISOString()).toBe('2026-03-09T07:30:00.000Z');
    // vasárnap este: még az azelőtti hét a riport hete (a mostani hét csak hétfőn zárul)
    const sun = reportWeek(new Date('2026-03-08T20:00:00Z'));
    expect([sun.weekStart, sun.weekEnd]).toEqual(['2026-02-23', '2026-03-01']);
    // nyári időszámítás váltása (2026-03-29 vasárnap) után is hétfő 0:00 Budapest
    const after = reportWeek(new Date('2026-03-30T10:00:00Z'));
    expect(after.weekStart).toBe('2026-03-23');
    expect(after.to.toISOString()).toBe('2026-03-29T22:00:00.000Z');
  });
  it('fő mondat: bizalmas szám nélkül, csak ami van', () => {
    const base = { mail: { inbound: 12, outbound: 7, auto: 3, pitches: 0 }, gamesTotal: 4, decisions: { kell: 0, nemKell: 0, tovabbiAdat: 0, erdekel: 2, nemErdekel: 0 }, competitorsTotal: 0 };
    expect(weeklyHeadline(base)).toBe('Múlt héten 12 levél jött, 7 ment ki (3 magától), 4 játéknál történt valami.');
    expect(weeklyHeadline({ ...base, mail: { ...base.mail, pitches: 2 }, decisions: { ...base.decisions, kell: 1 }, competitorsTotal: 3 }))
      .toBe('Múlt héten 12 levél jött, 7 ment ki (3 magától), 4 játéknál történt valami, 2 új játékbeküldés, 1 játékdöntés, 3 versenytárs értékelésszáma változott.');
  });
});

describe('adatbázis', () => {
  let pitched = '', quiet = '', rival = '', ownG = '', thread = '';
  const msg = async (threadId: string, dir: 'in' | 'out', at: string, id: string) =>
    q(`INSERT INTO mail_messages (thread_id, provider_message_id, direction, from_addr, sent_at) VALUES ($1, $2, $3, 'x@example.com', $4)`, [threadId, id, dir, at]);
  const score = (gameId: string | null, threadId: string | null, min: number, max: number, at: string) =>
    q(`INSERT INTO publisher_scores (game_id, thread_id, basis_key, dims, score_min, score_max, trust, prescreen, facts, created_at) VALUES ($1, $2, $3, '{}', $4, $5, 50, 'atment', '{}', $6)`,
      [gameId, threadId, `k-${min}-${at}`, min, max, at]);
  const metric = (gameId: string, day: string, total: number, filter: string | null = 'F') =>
    q(`INSERT INTO game_metrics (game_id, store, day, reviews_total, positive_pct, filter) VALUES ($1, 'steam', $2, $3, 90, $4)`, [gameId, day, total, filter]);

  beforeEach(async () => {
    await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await migrate(false);
    await seed(false);
    pitched = await createGame({ name: 'Pitched Blade', origin: 'pitch' });
    quiet = await createGame({ name: 'Quiet Game', origin: 'pitch' });
    rival = await createGame({ name: 'Rival VR', origin: 'versenytars' });
    ownG = await createGame({ name: 'Own Rocket VR', origin: 'kezi' });
    await addLink(ownG, 'https://store.steampowered.com/app/4444/Own_Rocket_VR/', { sourceType: 'kezi' });
    thread = (await q1<{ id: string }>(`INSERT INTO mail_threads (provider, provider_thread_id, subject, last_message_at, game_id, is_pitch, first_seen_at)
      VALUES ('demo', 'th-pb', 'Pitch: Pitched Blade', now(), $1, true, '2026-03-03T10:00:00Z') RETURNING id`, [pitched]))!.id;
    const t2 = (await q1<{ id: string }>(`INSERT INTO mail_threads (provider, provider_thread_id, subject, last_message_at, game_id) VALUES ('demo', 'th-q', 'Quiet', now(), $1) RETURNING id`, [quiet]))!.id;
    await msg(thread, 'in', '2026-03-01T22:59:00Z', 'm0');   // vasárnap 23:59 Budapest – az előző hét, kimarad
    await msg(thread, 'in', '2026-03-01T23:00:00Z', 'm1');   // hétfő 0:00 Budapest – benne
    await msg(thread, 'out', '2026-03-05T10:00:00Z', 'm2');
    await msg(thread, 'in', '2026-03-08T22:59:00Z', 'm3');   // vasárnap 23:59 – benne
    await msg(thread, 'in', '2026-03-08T23:00:00Z', 'm4');   // hétfő 0:00 – már a mostani hét
    await msg(t2, 'in', '2026-02-20T10:00:00Z', 'q1');        // a héten nem történt semmi → nincs a listán
    // Publisher Score: a hét előtt 50–60 (55), a héten 70–80 (75)
    await score(null, thread, 50, 60, '2026-02-25T10:00:00Z');
    await score(null, thread, 70, 80, '2026-03-04T10:00:00Z');
    await q(`INSERT INTO publisher_decisions (thread_id, decision, gate_status) VALUES ($1, 'kell', 'kesz')`, [thread]);
    await q(`UPDATE publisher_decisions SET created_at = '2026-03-06T10:00:00Z'`);
    await q(`INSERT INTO game_scout_decisions (game_id, decision, decided_at) VALUES ($1, 'nem_erdekel', '2026-03-07T10:00:00Z'), ($1, 'erdekel', '2026-02-10T10:00:00Z')`, [quiet]);
    // versenytárs: hét eleji (03-01, a kezdet előtti 3 napon belül) 100 → hét végi (03-08) 130, azonos szűréssel
    await metric(rival, '2026-03-01', 100);
    await metric(rival, '2026-03-08', 130);
    await metric(rival, '2026-03-09', 999);   // a hét után
    // a versenytársnak is van a héten levele – a játékonkénti listán mégsem szerepel (az külön blokk)
    const t3 = (await q1<{ id: string }>(`INSERT INTO mail_threads (provider, provider_thread_id, subject, last_message_at, game_id) VALUES ('demo', 'th-r', 'Rival', now(), $1) RETURNING id`, [rival]))!.id;
    await msg(t3, 'in', '2026-03-04T10:00:00Z', 'r1');
  });
  afterAll(async () => { await closePool(); });

  it('levelek, játékonkénti sorok, Publisher Score változása, döntések, versenytárs-delta', async () => {
    const { data } = await buildWeeklyReport(MON_0900);
    expect(data.weekStart).toBe('2026-03-02');
    expect(data.mail).toEqual({ inbound: 3, outbound: 1, auto: 0, pitches: 1 });
    expect(data.decisions).toEqual({ kell: 1, nemKell: 0, tovabbiAdat: 0, erdekel: 0, nemErdekel: 1 });
    expect(data.games).toEqual([
      { gameId: pitched, name: 'Pitched Blade', inbound: 2, outbound: 1, scoreBefore: 55, scoreAfter: 75, decisions: ['Döntés: Kell'] },
      { gameId: quiet, name: 'Quiet Game', inbound: 0, outbound: 0, scoreBefore: null, scoreAfter: null, decisions: ['Felderítés: Nem érdekel'] },
    ]);
    expect(data.competitors).toEqual([{ gameId: rival, name: 'Rival VR', fromDay: '2026-03-01', toDay: '2026-03-08', reviewsFrom: 100, reviewsTo: 130, delta: 30, pctFrom: 90, pctTo: 90 }]);
    expect(data.gamesTotal).toBe(2);
  });

  it('versenytárs: eltérő szűrésű vagy túl régi kezdő pillanatkép nem ad deltát', async () => {
    await q(`UPDATE game_metrics SET filter = 'G' WHERE day = '2026-03-08'`);
    expect((await buildWeeklyReport(MON_0900)).data.competitors).toEqual([]);
    await q(`UPDATE game_metrics SET filter = 'F' WHERE day = '2026-03-08'`);
    await q(`UPDATE game_metrics SET day = '2026-02-26' WHERE day = '2026-03-01'`);   // 4 nappal a hét előtt: túl régi
    expect((await buildWeeklyReport(MON_0900)).data.competitors).toEqual([]);
  });

  it('saját eladás (BIZALMAS): a hét napjai és az előző hét; teljes-e a hét', async () => {
    const fin = async (date: string, units: number, usd: number) => {
      await q(`INSERT INTO steam_fin_dates (date, date_text, status) VALUES ($1::date, $1::text, 'done') ON CONFLICT DO NOTHING`, [date]);
      await q(`INSERT INTO steam_fin_rows (date, row_key, primary_appid, net_units_sold, net_sales_usd) VALUES ($1, $2, 4444, $3, $4)`, [date, 'r' + date, units, usd]);
    };
    await fin('2026-03-02', 3, 30); await fin('2026-03-08', 2, 20); await fin('2026-02-23', 1, 10); await fin('2026-02-22', 50, 500); await fin('2026-03-09', 70, 700);
    await q(`INSERT INTO steam_fin_runs (kind, started_at, finished_at, ok) VALUES ('sync', '2026-03-09T20:00:00Z', '2026-03-09T20:00:00Z', true)`);   // LA 03-09 → teljes 03-08-ig
    const s = (await buildWeeklyReport(MON_0900)).secret.sales;
    expect(s).toEqual({ coverage: '2026-03-08', complete: true, rows: [{ appid: '4444', name: 'Own Rocket VR', gameId: ownG, units: 5, usd: 50, prevUnits: 1, prevUsd: 10 }] });
    await q(`UPDATE steam_fin_runs SET finished_at = '2026-03-08T20:00:00Z'`);   // csak 03-07-ig teljes
    expect((await buildWeeklyReport(MON_0900)).secret.sales.complete).toBe(false);
  });

  it('időzítés: hétfő 8:30 előtt nem, utána egyszer; értesítés Admin / Csapattagnak; a bizalmas rész csak adminnak', async () => {
    await q(`INSERT INTO users (email, name, password_hash, role, active) VALUES ('olvaso@example.com', 'Olvasó', 'x', 'olvaso', true)`);
    for (const [date, units, usd] of [['2026-03-02', 3, 30], ['2026-03-08', 2, 20], ['2026-02-23', 1, 10]] as const) {
      await q(`INSERT INTO steam_fin_dates (date, date_text, status) VALUES ($1::date, $1::text, 'done')`, [date]);
      await q(`INSERT INTO steam_fin_rows (date, row_key, primary_appid, net_units_sold, net_sales_usd) VALUES ($1, $2, 4444, $3, $4)`, [date, 'r' + date, units, usd]);
    }
    await q(`INSERT INTO steam_fin_runs (kind, started_at, finished_at, ok) VALUES ('sync', '2026-03-08T20:00:00Z', '2026-03-08T20:00:00Z', true)`);   // csak 03-07-ig teljes
    expect((await weeklyReportTick(new Date('2026-03-09T07:29:00Z'))).sent).toBe(false);   // 8:29 Budapest
    const r = await weeklyReportTick(MON_0900);
    expect(r.sent).toBe(true);
    expect(r.headline).toContain('Múlt héten 3 levél jött');
    expect((await weeklyReportTick(new Date('2026-03-10T08:00:00Z'))).sent).toBe(false);   // kedden már nem újra
    const notes = await q<{ role: string; url: string }>(`SELECT u.role, n.url FROM notifications n JOIN users u ON u.id = n.user_id WHERE n.title = '📅 Heti játékriport'`);
    expect(notes.length).toBeGreaterThan(0);
    expect(notes.every((x) => ['admin', 'csapattag'].includes(x.role) && x.url === '/ma?heti=1')).toBe(true);   // az Olvasó nem kap
    expect((await recentWeeklyReports(false))[0].secret).toBeUndefined();
    // hétfő 8:30-kor a Steam vasárnapja még nincs letöltve → a mentett eladási rész nem teljes; adminnak megjelenítéskor frissül és elmentődik
    expect((await recentWeeklyReports(true))[0].secret!.sales.complete).toBe(false);
    await q(`UPDATE steam_fin_runs SET finished_at = '2026-03-09T20:00:00Z'`);
    expect((await recentWeeklyReports(false))[0].secret).toBeUndefined();   // nem admin: nem kéri le, nem frissít
    expect((await q1<{ c: boolean }>(`SELECT (secret->'sales'->>'complete')::boolean AS c FROM weekly_reports`))!.c).toBe(false);
    const fresh = (await recentWeeklyReports(true))[0].secret!.sales;
    expect(fresh).toMatchObject({ coverage: '2026-03-08', complete: true });
    expect(fresh.rows[0]).toMatchObject({ units: 5, usd: 50, prevUnits: 1, prevUsd: 10 });
    expect((await q1<{ c: boolean }>(`SELECT (secret->'sales'->>'complete')::boolean AS c FROM weekly_reports`))!.c).toBe(true);
  });

  it('versenytárs-ár: azonos pénznemű pillanatképek között; eltérő pénznem vagy változatlan ár nem kerül be', async () => {
    const price = (day: string, final: number, disc: number | null, cur = 'USD') =>
      q(`UPDATE game_metrics SET final_price = $3, discount_pct = $4, currency = $5 WHERE game_id = $1 AND day = $2`, [rival, day, final, disc, cur]);
    await price('2026-03-01', 19.99, 0); await price('2026-03-08', 14.99, 25);
    const d = (await buildWeeklyReport(MON_0900)).data;
    expect(d.competitorPrices).toEqual([{ gameId: rival, name: 'Rival VR', fromDay: '2026-03-01', toDay: '2026-03-08', currency: 'USD', priceFrom: 19.99, priceTo: 14.99, discountFrom: 0, discountTo: 25 }]);
    expect(weeklyHeadline(d)).toContain('1 versenytárs ára változott');
    await price('2026-03-08', 14.99, 25, 'EUR');   // más pénznem: nem hasonlítjuk össze
    expect((await buildWeeklyReport(MON_0900)).data.competitorPrices).toEqual([]);
    await price('2026-03-08', 19.99, 0);           // nem változott
    expect((await buildWeeklyReport(MON_0900)).data.competitorPrices).toEqual([]);
  });

  it('versenytárs-bejelentés: csak a héten megjelent, csak versenytársé', async () => {
    const ann = (game: string, gid: string, at: string) => q(`INSERT INTO game_announcements (game_id, store, gid, title, url, published_at) VALUES ($1, 'steam', $2, $3, $4, $5)`,
      [game, gid, 'Patch ' + gid, 'https://store.steampowered.com/news/app/1/view/' + gid, at]);
    await ann(rival, 'a1', '2026-03-04T10:00:00Z');
    await ann(rival, 'a0', '2026-03-01T22:00:00Z');   // vasárnap 23:00 Budapest – előző hét
    await ann(pitched, 'p1', '2026-03-04T10:00:00Z'); // nem versenytárs
    const d = (await buildWeeklyReport(MON_0900)).data;
    expect(d.competitorNews!.map((n) => n.title)).toEqual(['Patch a1']);
    expect(d.competitorNewsTotal).toBe(1);
    expect(weeklyHeadline(d)).toContain('1 versenytárs-bejelentés');
  });

  it('marketing: a héten rögzített tételek; visszatérítés levonva; visszavont és jóváhagyásra váró nincs benne', async () => {
    const ent = (status: string, huf: number, at: string, extra = '') =>
      q(`INSERT INTO marketing_entries (game_id, month, status, platform, amount, currency, amount_huf, created_at${extra ? ', ' + extra.split('=')[0] : ''})
         VALUES ($1, '2026-03-01', $2, 'YouTube', $3, 'HUF', $3, $4${extra ? ", '" + extra.split('=')[1] + "'" : ''})`, [ownG, status, huf, at]);
    await ent('elkoltott', 50_000, '2026-03-03T10:00:00Z');
    await ent('tervezett', 20_000, '2026-03-04T10:00:00Z');
    await ent('visszaterites', 5_000, '2026-03-05T10:00:00Z');
    await ent('elkoltott', 99_000, '2026-03-05T10:00:00Z', 'approval=var');
    await ent('elkoltott', 77_000, '2026-03-05T10:00:00Z', 'cancelled_at=2026-03-06T10:00:00Z');
    await ent('elkoltott', 33_000, '2026-02-25T10:00:00Z');   // előző hét
    const m = (await buildWeeklyReport(MON_0900)).data.marketing!;
    expect(m.totalHuf).toBe(65_000);
    expect(m.byStatus).toEqual({ tervezett: 20_000, lekotott: 0, elkoltott: 50_000, visszaterites: 5_000 });
    expect(m.waiting).toBe(1);
    expect(m.games).toEqual([{ gameId: ownG, name: 'Own Rocket VR', netHuf: 65_000, entries: 3 }]);
  });

  it('kívánságlista (BIZALMAS): a hét és az előző hét; teljes-e; adminnak frissül, nem adminnak nincs', async () => {
    await q(`INSERT INTO steam_wl_apps (appid) VALUES (4444), (5555)`);
    const wl = (appid: number, date: string, adds: number, del: number, pur = 0) =>
      q(`INSERT INTO steam_wl_days (appid, date, adds, deletes, purchases, gifts) VALUES ($1, $2, $3, $4, $5, 0)`, [appid, date, adds, del, pur]);
    await wl(4444, '2026-03-02', 10, 2, 1); await wl(5555, '2026-03-07', 5, 1); await wl(4444, '2026-02-24', 7, 0); await wl(4444, '2026-03-08', 1, 0);
    await wl(4444, '2026-03-09', 100, 0);   // a hét után
    let w = (await buildWeeklyReport(MON_0900)).secret.wishlist!;
    expect(w).toMatchObject({ adds: 16, deletes: 3, purchases: 1, gifts: 0, prev: { adds: 7, deletes: 0, purchases: 0, gifts: 0 } });
    expect(w.coverage).toBe('2026-03-07');   // a két alkalmazás közös utolsó napja (5555: 03-07)
    expect(w.complete).toBe(false);
    await weeklyReportTick(MON_0900);
    expect((await recentWeeklyReports(false))[0].secret).toBeUndefined();
    await wl(5555, '2026-03-08', 2, 0);
    w = (await recentWeeklyReports(true))[0].secret!.wishlist!;
    expect(w).toMatchObject({ adds: 18, complete: true, coverage: '2026-03-08' });
    expect((await q1<{ c: boolean }>(`SELECT (secret->'wishlist'->>'complete')::boolean AS c FROM weekly_reports`))!.c).toBe(true);
  });

  it('kimaradt hétfő: a hét későbbi napján pótolja (egyszer)', async () => {
    expect((await weeklyReportTick(new Date('2026-03-11T12:00:00Z'))).sent).toBe(true);   // szerda
    expect((await q1<{ w: string }>(`SELECT week_start::text AS w FROM weekly_reports`))!.w).toBe('2026-03-02');
  });
});
