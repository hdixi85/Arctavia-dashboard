import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { weekCounts, weekList } from '@/lib/week-tiles';
import { listGames } from '@/lib/games';
import { overview } from '@/lib/overview';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/** Ma oldal, második csemposor (Dani 2026-12-18): utolsó 7 nap – új talált játék, új talált creator, kiment tartalom. A szám = a lista hossza. */
beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
});
afterAll(closePool);

const titles = async (k: Parameters<typeof weekList>[0]) => (await weekList(k)).map((r) => r.title).filter((t) => t.startsWith('WT ')).sort();

async function game(name: string, o: { origin?: string; platforms?: string[]; daysAgo?: number; decision?: string | null; merged?: boolean; /** hány napja ment át a szűrőn; null = nincs pontja */ passed?: number | null; screen?: string; rubric?: number } = {}) {
  const id = (await q1<{ id: string }>(`INSERT INTO games (name, norm_name, platforms, platform_group, origin, stage, developer, scout_decision, created_at)
    VALUES ($1, lower($1), $2, 'vr', $3, 'felderitve', 'Stúdió', $4, now() - make_interval(days => $5)) RETURNING id`,
    [name, o.platforms ?? ['Quest'], o.origin ?? 'scout', o.decision ?? null, o.daysAgo ?? 1]))!.id;
  if (o.merged) await q(`UPDATE games SET merged_into = (SELECT id FROM games WHERE id <> $1 LIMIT 1) WHERE id = $1`, [id]);
  if (o.passed !== null) await q(`INSERT INTO publisher_scores (game_id, basis_key, game_name, dims, score_min, score_max, trust, prescreen, source, rubric_version, created_at, facts)
    VALUES ($1, 'wt', $2, '{}', 40, 70, 60, $3, 'chat', $4, now() - make_interval(days => $5), '{"stage":{"proof":"video"}}')`, [id, name, o.screen ?? 'atment', o.rubric ?? 7, o.passed ?? o.daysAgo ?? 1]);
  return id;
}
async function search(o: { kind?: string; demo?: boolean } = {}) {
  return (await q1<{ id: string }>(`INSERT INTO influencer_searches (hardware, kind, channels, demo, status) VALUES ('vr', $1, '{youtube}', $2, 'kesz') RETURNING id`,
    [o.kind ?? 'kereses', o.demo ?? false]))!.id;
}
async function result(searchId: string, name: string, o: { known?: boolean; daysAgo?: number; followers?: number | null; channel?: string; key?: string } = {}) {
  await q(`INSERT INTO influencer_results (search_id, channel, name, norm_key, followers, known, created_at) VALUES ($1, $2, $3, $4, $5, $6, now() - make_interval(days => $7))`,
    [searchId, o.channel ?? 'youtube', name, o.key ?? name.toLowerCase(), o.followers ?? null, o.known ?? false, o.daysAgo ?? 1]);
}
async function post(title: string, publishedSql: string | null, o: { gameId?: string | null; deleted?: boolean } = {}) {
  await q(`INSERT INTO content_posts (platform, url, game_id, title, published_at, deleted_at) VALUES ('youtube', $1, $2, $3, ${publishedSql ?? 'NULL'}, ${o.deleted ? 'now()' : 'NULL'})`,
    [`https://example.com/${encodeURIComponent(title)}`, o.gameId ?? null, title]);
}

describe('Ma – utolsó 7 nap csemposor', () => {
  it('Dani 2026-12-25: csak a szűrőn átment játék számít, és az átmenetel napja dönt, nem a találaté', async () => {
    await game('WT Pont nélkül', { passed: null });
    await game('WT Adat kell', { screen: 'adat_kell' });
    await game('WT Nem ment át', { screen: 'nem_ment_at' });
    await game('WT Régi szabály', { rubric: 6 });
    await game('WT Rég talált, most ment át', { daysAgo: 40, passed: 1 });
    const back = await game('WT Rég átment, újraszámolva', { daysAgo: 40, passed: 20 });
    await q(`INSERT INTO publisher_scores (game_id, basis_key, game_name, dims, score_min, score_max, trust, prescreen, source, rubric_version, facts) VALUES ($1, 'wt2', 'x', '{}', 41, 71, 60, 'atment', 'app', 7, '{"stage":{"proof":"video"}}')`, [back]);
    const lost = await game('WT Már nem megy át', { passed: 2 });
    await q(`INSERT INTO publisher_scores (game_id, basis_key, game_name, dims, score_min, score_max, trust, prescreen, source, rubric_version) VALUES ($1, 'wt2', 'x', '{}', 10, 71, 60, 'adat_kell', 'app', 7)`, [lost]);
    expect(await titles('ujjatek')).toEqual(['WT Rég talált, most ment át']);
    const scout = async (f: 'atment' | 'elemzes' | 'nyitott') => (await listGames({ scout: f, stage: '', limit: 300 })).map((g) => g.name).filter((n) => n.startsWith('WT ')).sort();
    expect(await scout('atment')).toEqual(['WT Rég talált, most ment át', 'WT Rég átment, újraszámolva'].sort());
    expect([...await scout('atment'), ...await scout('elemzes')].sort()).toEqual(await scout('nyitott'));   // semmi nem tűnik el
  });
  it('új talált játék: csak a felderítés / projektkereső friss, szűrőn átment, nem elutasított játéka', async () => {
    const base = (await weekCounts()).ujjatek;
    await game('WT Friss Quest');
    await game('WT Érdekel', { decision: 'erdekel' });
    await game('WT Régi', { daysAgo: 8 });
    await game('WT Nem érdekel', { decision: 'nem_erdekel' });
    await game('WT Kézi', { origin: 'kezi' });
    await game('WT CSV', { origin: 'csv' });
    await game('WT PC VR lead nélkül', { platforms: ['PC VR'] });
    await game('WT Összevont', { merged: true });
    const withMail = await game('WT Levelezéses');
    await q(`INSERT INTO mail_threads (provider, provider_thread_id, subject, game_id) VALUES ('demo', 'wt-1', 'x', $1)`, [withMail]);
    // a projektkereső Quest nélküli VR-játéka (Dani 2026-12-18: „Jelenjenek”) – projektkereső-találathoz kötve
    const pcvr = await game('WT PC VR leaddel', { platforms: ['PC VR'] });
    await q(`INSERT INTO project_leads (source, ext_id, url, title, status, game_id) VALUES ('youtube', 'wt', 'https://youtu.be/wt', 'WT', 'jatek', $1)`, [pcvr]);

    expect(await titles('ujjatek')).toEqual(['WT Friss Quest', 'WT PC VR leaddel', 'WT Érdekel'].sort());
    expect((await weekCounts()).ujjatek).toBe(base + 3);
    expect((await weekList('ujjatek')).length).toBe((await weekCounts()).ujjatek);
    const r = (await weekList('ujjatek')).find((x) => x.title === 'WT PC VR leaddel')!;
    expect(r.sub).toBe('PC VR · Stúdió · projektkereső');
    expect(r.href).toBe(`/jatekok/${pcvr}`);
    expect((await weekList('ujjatek')).find((x) => x.title === 'WT Friss Quest')!.sub).toBe('Quest · Stúdió · bolti felderítés');
  });

  it('új talált creator: csak először megtalált, csatornánként egyszer; CSV-import, próbaadat és régi nem', async () => {
    const base = (await weekCounts()).ujcreator;
    const s1 = await search();
    const s2 = await search({ kind: 'api' });
    await result(s1, 'WT Új', { followers: 1234567 });
    await result(s1, 'WT Ismert', { known: true });
    await result(s1, 'WT Régi', { daysAgo: 8 });
    await result(s1, 'WT Kettős', { key: 'kettos' });
    await result(s2, 'WT Kettős másik', { key: 'kettos' });          // ugyanaz a csatorna két keresésben → egyszer
    await result(s2, 'WT Kettős TikTok', { key: 'kettos', channel: 'tiktok' });   // más platform → külön
    await result(await search({ kind: 'import' }), 'WT Import');
    await result(await search({ demo: true }), 'WT Demó');

    const t = await titles('ujcreator');
    expect(t).toHaveLength(3);
    expect(t).toContain('WT Új');
    expect(t).toContain('WT Kettős TikTok');
    expect(t.filter((x) => x.startsWith('WT Kettős') && x !== 'WT Kettős TikTok')).toHaveLength(1);
    expect((await weekCounts()).ujcreator).toBe(base + 3);
    expect((await weekList('ujcreator')).length).toBe((await weekCounts()).ujcreator);
    const u = (await weekList('ujcreator')).find((x) => x.title === 'WT Új')!;
    expect(u.sub).toBe(`YouTube · ${new Intl.NumberFormat('hu-HU').format(1234567)} követő`);
    expect(u.href).toBe(`/kreatorok/kereses/${s1}`);
    expect((await weekList('ujcreator')).find((x) => x.title === 'WT Kettős TikTok')!.sub).toBe('TikTok');
  });

  it('kiment tartalom: megjelenés az utolsó 7 napban; jövőbeli, régi, törölt, időpont nélküli nem', async () => {
    const base = (await weekCounts()).tartalom;
    const g = await game('WT Saját játék', { origin: 'kezi' });
    await post('WT Tegnapi', `now() - interval '1 day'`, { gameId: g });
    await post('WT Játék nélkül', `now() - interval '6 days'`);
    await post('WT Régi', `now() - interval '8 days'`);
    await post('WT Jövőbeli', `now() + interval '1 day'`);
    await post('WT Törölt', `now() - interval '1 day'`, { deleted: true });
    await post('WT Időpont nélkül', null);

    expect(await titles('tartalom')).toEqual(['WT Játék nélkül', 'WT Tegnapi'].sort());
    expect((await weekCounts()).tartalom).toBe(base + 2);
    expect((await weekList('tartalom')).length).toBe((await weekCounts()).tartalom);
    const rows = await weekList('tartalom');
    expect(rows.find((x) => x.title === 'WT Tegnapi')!.sub).toBe('YouTube · WT Saját játék');
    expect(rows.find((x) => x.title === 'WT Tegnapi')!.href).toBe(`/tartalmak?game=${g}`);
    expect(rows.find((x) => x.title === 'WT Játék nélkül')!.sub).toBe('YouTube · nincs játékhoz kötve');
  });

  it('az overview() átadja a második sor számait', async () => {
    await game('WT Ov');
    const o = await overview({ admin: true });
    expect(o.week).toEqual(await weekCounts());
    expect(o.week!.ujjatek).toBeGreaterThanOrEqual(1);
  });
});
