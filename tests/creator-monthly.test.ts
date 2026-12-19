import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { createGame } from '@/lib/games';
import { creatorMonthlyTick, followerChange, recentCreatorMonthly, reportMonth } from '@/lib/creator-monthly';
import { fromBudapest } from '@/lib/tz';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/** V1.8 16.: havi creator discovery/refresh digest – az előző naptári hónapról, minden szám az adatbázisból, levelet nem küld. */
describe('reportMonth / followerChange (tiszta függvények)', () => {
  it('a hónap 2-án 9:00 (Budapest) után az előző hónapról; évváltásnál is', () => {
    const m = reportMonth(fromBudapest(2027, 1, 2, 9, 30));
    expect(m.month).toBe('2026-12-01');
    expect(m.monthEnd).toBe('2026-12-31');
    expect(m.from.toISOString()).toBe('2026-11-30T23:00:00.000Z');
    expect(m.to.toISOString()).toBe('2026-12-31T23:00:00.000Z');
    expect(m.dueAt.toISOString()).toBe('2027-01-02T08:00:00.000Z');
    expect(reportMonth(fromBudapest(2027, 3, 15, 12, 0)).monthEnd).toBe('2027-02-28');
  });
  it('csak a mindkét pillanatképben szereplő csatornát veti össze; növekedés / csökkenés sorrendben', () => {
    const s = (followers: number, name = 'X') => ({ creatorId: 'c-' + name, name, platform: 'youtube', followers });
    expect(followerChange(null, { a: s(10) })).toEqual({ compared: 0, totalDelta: 0, up: [], down: [] });
    const r = followerChange({ a: s(100, 'A'), b: s(50, 'B'), c: s(10, 'C'), gone: s(5, 'G') }, { a: s(130, 'A'), b: s(40, 'B'), c: s(70, 'C'), uj: s(9, 'U') });
    expect(r.compared).toBe(3);
    expect(r.totalDelta).toBe(30 - 10 + 60);
    expect(r.up.map((x) => x.name)).toEqual(['C', 'A']);
    expect(r.down).toEqual([{ creatorId: 'c-B', name: 'B', platform: 'youtube', from: 50, to: 40, delta: -10 }]);
  });
});

describe('creatorMonthlyTick', () => {
  beforeEach(async () => {
    await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await migrate(false);
    await seed(false);
  });
  afterAll(closePool);

  const DEC = '2026-12-10T10:00:00Z', NOV = '2026-11-20T10:00:00Z', JAN = '2027-01-01T10:00:00Z';
  async function creator(name: string, at: string, origin = 'kezi', followers: number | null = null) {
    const c = (await q1<{ id: string }>(`INSERT INTO creators (name, norm_name, origin, created_at) VALUES ($1, lower($1), $2, $3) RETURNING id`, [name, origin, at]))!.id;
    const ch = (await q1<{ id: string }>(`INSERT INTO creator_channels (creator_id, platform, url, norm_url, followers, source, measured_at) VALUES ($1, 'youtube', $2, $2, $3, 'youtube_api', $4) RETURNING id`,
      [c, `https://youtube.com/@${name.replace(/\s/g, '')}`, followers, at]))!.id;
    return { c, ch };
  }

  it('előtte nem készül; utána egyszer, az előző hónap adataival, értesítéssel Admin / Csapattagnak', async () => {
    const dani = (await q1<{ id: string }>(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`))!.id;
    await q(`INSERT INTO users (email, name, password_hash, role) VALUES ('olvaso@example.com', 'Olvasó', 'x', 'olvaso')`);   // ő nem kap értesítést
    const game = await createGame({ name: 'Frost Arena', origin: 'kezi' });
    const a = await creator('Alpha VR', DEC, 'youtube', 1000);
    await creator('Beta Plays', DEC, 'csv');
    await creator('Old Timer', NOV, 'kezi', 500);           // korábbi hónap: nem „új”
    await creator('Next Month', JAN, 'kezi');                // következő hónap: nem számít (de aktív)
    const blocked = await creator('Blocked One', NOV);
    await q(`UPDATE creators SET blocked = true WHERE id = $1`, [blocked.c]);
    await q(`INSERT INTO audit_log (at, user_id, action, entity_type, entity_id) VALUES ($1, $2, 'creator_blocked', 'creator', $3)`, [DEC, dani, blocked.c]);
    // felkutatás: valódi keresés 2 új + 1 korábban ismert találattal; demó keresés nem számít
    const s1 = (await q1<{ id: string }>(`INSERT INTO influencer_searches (hardware, channels, created_at) VALUES ('vr', '{youtube}', $1) RETURNING id`, [DEC]))!.id;
    const s2 = (await q1<{ id: string }>(`INSERT INTO influencer_searches (hardware, channels, created_at, demo) VALUES ('vr', '{youtube}', $1, true) RETURNING id`, [DEC]))!.id;
    for (const [sid, name, known, ch] of [[s1, 'R1', false, 'youtube'], [s1, 'R2', false, 'twitch'], [s1, 'R3', true, 'youtube'], [s2, 'D1', false, 'youtube']] as const)
      await q(`INSERT INTO influencer_results (search_id, channel, name, norm_key, known) VALUES ($1, $2, $3, $3, $4)`, [sid, ch, name, known]);
    // megkeresések: 2 elküldve a hónapban (1 válasszal), 1 sikertelen, 1 novemberi küldés
    const draft = async (status: string, sent: string | null, replied: string | null, updated = DEC) =>
      q(`INSERT INTO outreach_drafts (creator_id, game_id, goal, status, sent_at, replied_at, updated_at) VALUES ($1, $2, 'bemutatkozas', $3, $4, $5, $6)`, [a.c, game, status, sent, replied, updated]);
    await draft('valaszolt', DEC, '2026-12-12T10:00:00Z');
    await draft('elkuldve', DEC, null);
    await draft('sikertelen', null, null);
    await draft('elkuldve', NOV, null, NOV);
    await q(`INSERT INTO outreach_requests (creator_id, game_id, goal, brand, created_at) VALUES ($1, $2, 'bemutatkozas', 'arctavia', $3)`, [a.c, game, DEC]);

    expect((await creatorMonthlyTick(fromBudapest(2027, 1, 2, 8, 59))).sent).toBe(false);
    const t = await creatorMonthlyTick(fromBudapest(2027, 1, 2, 9, 1));
    expect(t.sent).toBe(true);
    expect(t.headline).toBe('Múlt hónapban 2 új creator került a listára, 2 új creator-találat, 2 megkeresés ment ki, 1 válasz jött, 1 tiltás / leiratkozás, a listán 4 aktív creator.');
    const [r] = await recentCreatorMonthly();
    expect(r.month).toBe('2026-12-01');
    expect(r.data.list).toMatchObject({ active: 4, blocked: 1, newTotal: 2, newByOrigin: { youtube: 1, csv: 1 }, blockedInMonth: 1 });
    expect(r.data.list.newCreators.map((c) => c.name)).toEqual(['Alpha VR', 'Beta Plays']);
    expect(r.data.discovery).toEqual({ results: 2, byChannel: { twitch: 1, youtube: 1 }, searches: 1 });
    expect(r.data.outreach).toEqual({ requested: 1, sent: 2, replied: 1, failed: 1 });
    expect(r.data.refresh.measuredInMonth).toBe(2);   // Alpha, Beta (dec.) – az Old Timer és a Blocked One novemberi, a Next Month januári
    expect(r.data.followers).toMatchObject({ prevMonth: null, compared: 0 });
    expect((r as unknown as Record<string, unknown>).snapshot).toBeUndefined();   // a pillanatkép nem megy a felületre
    const notes = await q<{ email: string; url: string }>(`SELECT u.email, n.url FROM notifications n JOIN users u ON u.id = n.user_id WHERE n.title LIKE '%creator-összefoglaló%' ORDER BY u.email`);
    expect(notes).toEqual([{ email: 'dani@arctavia.games', url: '/kreatorok?havi=1' }, { email: 'mark.ablonczy@arctavia.games', url: '/kreatorok?havi=1' }]);
    expect((await creatorMonthlyTick(fromBudapest(2027, 1, 20, 9, 1))).sent).toBe(false);   // egyszer
  });

  it('a következő hónap az előző összefoglaló pillanatképéhez méri a követőszámot', async () => {
    const a = await creator('Alpha VR', NOV, 'kezi', 1000);
    const b = await creator('Beta Plays', NOV, 'kezi', 800);
    await creatorMonthlyTick(fromBudapest(2027, 1, 2, 9, 1));
    await q(`UPDATE creator_channels SET followers = 1250 WHERE id = $1`, [a.ch]);
    await q(`UPDATE creator_channels SET followers = 790 WHERE id = $1`, [b.ch]);
    await creator('Gamma New', '2027-01-15T10:00:00Z', 'kezi', 300);   // új csatorna: nincs mihez mérni
    expect((await creatorMonthlyTick(fromBudapest(2027, 2, 2, 9, 1))).sent).toBe(true);
    const [r, prev] = await recentCreatorMonthly();
    expect(r.month).toBe('2027-01-01');
    expect(prev.month).toBe('2026-12-01');
    expect(r.data.followers).toMatchObject({ prevMonth: '2026-12-01', compared: 2, totalDelta: 240 });
    expect(r.data.followers.up).toEqual([{ creatorId: a.c, name: 'Alpha VR', platform: 'youtube', from: 1000, to: 1250, delta: 250 }]);
    expect(r.data.followers.down.map((x) => x.delta)).toEqual([-10]);
  });
});
