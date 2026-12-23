import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { CRITERIA } from '@/lib/ai/types';
import { syncInbox } from '@/lib/inbox';
import { addFact, createGame, gameDetail, linkThreadsPending, mergeGames, rebuildGame, setStageManual } from '@/lib/games';
import { addGameByLink, importCsv, parseCsv, scoutSteamLists } from '@/lib/games/scout';
import { classifyLink, fiveParts, normUrl, platformGroup } from '@/lib/games/util';
import { setMarketGapForTests } from '@/lib/market/sources';
import { setMarketFetchForTests } from './_steam-reviews';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

let userId = '';
beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  userId = (await q1<{ id: string }>(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`))!.id;
  setMarketGapForTests(0);
  setMarketFetchForTests((async (u: string) => {
    if (u.includes('featuredcategories')) return new Response(JSON.stringify({ coming_soon: { items: [{ id: 1079800, name: 'Pistol Whip' }, { id: 555, name: 'Nova Run' }] }, new_releases: { items: [{ id: 555, name: 'Nova Run' }] } }));
    const app = /appids=(\d+)/.exec(u)?.[1];
    if (app === '1079800') return new Response(JSON.stringify({ 1079800: { success: true, data: { name: 'Pistol Whip', price_overview: { final_formatted: '$24.99' }, release_date: { date: '7 Nov, 2019' }, genres: [{ description: 'Action' }], categories: [{ description: 'VR Only' }], developers: ['Cloudhead Games'] } } }));
    if (app === '555') return new Response(JSON.stringify({ 555: { success: true, data: { name: 'Nova Run', release_date: { date: 'Q2 2027', coming_soon: true }, genres: [{ description: 'Racing' }], categories: [] } } }));
    if (u.includes('/appreviews/1079800')) return new Response(JSON.stringify({ success: 1, query_summary: { total_reviews: 10000, total_positive: 9400 } }));
    if (u.includes('/appreviews/')) return new Response(JSON.stringify({ success: 1, query_summary: { total_reviews: 0, total_positive: 0 } }));
    return new Response('', { status: 404 });
  }) as unknown as typeof fetch);
});
afterEach(() => { setMarketFetchForTests(null); });
afterAll(closePool);

async function mail(id: string, th: string, dir: 'in' | 'out', from: string, subject: string, body: string, hoursAgo: number) {
  await q(`INSERT INTO demo_mailbox (provider_message_id, provider_thread_id, direction, from_addr, from_name, to_addrs, cc_addrs, subject, body_text, headers, sent_at)
           VALUES ($1,$2,$3,$4,'X','{info@arctavia.games}','{}',$5,$6,'{}', now() - ($7 || ' hours')::interval)`, [id, th, dir, from, subject, body, String(hoursAgo)]);
}
const game = (name: string) => q1<{ id: string; stage: string; ball: string; aliases: string[]; merged_into: string | null }>(`SELECT * FROM games WHERE name = $1 AND merged_into IS NULL`, [name]);

describe('segédfüggvények', () => {
  it('link-besorolás, normalizálás, platformcsoport', () => {
    expect(classifyLink('https://store.steampowered.com/app/1079800/Pistol_Whip/')).toEqual({ kind: 'steam', externalId: '1079800' });
    expect(classifyLink('https://www.meta.com/experiences/pistol-whip/2104963472963790/').kind).toBe('quest');
    expect(classifyLink('https://studio.example/build.zip').kind).toBe('demo');
    expect(normUrl('http://www.Example.com/game/?utm_source=x#top')).toBe('https://example.com/game');
    expect(platformGroup(['Meta Quest 3'])).toBe('vr');
    expect(platformGroup(['Android'])).toBe('mobil');
    expect(platformGroup(['PC'])).toBe('pc');
  });
  it('ötrészes pontszám: hiányzó adat nem nulla, lefedettség és verdikt', () => {
    const crit = (o: Partial<Record<string, [number, 'teny' | 'allitas' | 'becsles']>>) => CRITERIA.map((k) => ({ key: k, score: o[k]?.[0] ?? null, basis: o[k]?.[1] ?? 'nincs_adat' as const, note: k }));
    const thin = fiveParts(crit({ jatekelmeny: [9, 'becsles'] }), null);
    expect(thin.score).toBe(90);
    expect(thin.coverage).toBe(15);
    expect(thin.verdict).toBe('kerj_adatot');                                       // kevés adat: nem „teszteld”
    expect(thin.parts.find((p) => p.key === 'kereslet')!.score).toBeNull();          // nem nulla
    const full = fiveParts(crit({ piac: [8, 'teny'], keszultseg: [8, 'teny'], jatekosadatok: [8, 'teny'], jatekelmeny: [7, 'allitas'], illeszkedes: [8, 'becsles'], bevetel: [7, 'allitas'], kockazat: [7, 'allitas'] }), null);
    expect(full.coverage).toBe(100);
    expect(full.verdict).toBe('teszteld');
    expect(fiveParts(null, { reviews: 40, pct: 95 }).parts.find((p) => p.key === 'build')!.basis).toBe('TÉNY');
  });
  it('CSV: pontosvessző, idézőjel', () => {
    expect(parseCsv('name;store_url\n"Game; One";https://x.example\n')).toEqual([{ name: 'Game; One', store_url: 'https://x.example' }]);
  });
});

describe('szálak → játékadatlap', () => {
  it('pitch: adatlap linkkel, adattal (idézettel, forrással), kapcsolattartóval; állapot és idővonal', async () => {
    await linkThreadsPending(50);
    const g = (await game('Lantern Drift'))!;
    expect(g).toBeTruthy();
    const d = (await gameDetail(g.id))!;
    expect(d.links.map((l) => l.kind)).toEqual(expect.arrayContaining(['demo', 'trailer']));
    const w = d.facts.find((f) => f.field === 'wishlist')!;
    expect(w).toMatchObject({ value: '4,100', kind: 'allitas', source_type: 'email' });
    expect(w.quote).toContain('Wishlists: 4,100');
    expect(d.contacts.map((c) => c.email)).toContain('mira@brightmoth.example');
    await rebuildGame(g.id);
    const d2 = (await gameDetail(g.id))!;
    expect(d2.game.stage).toBe('uj_megkereses');
    expect(d2.game.stage_quote.length).toBeGreaterThan(5);
    expect(d2.events.some((e) => e.kind === 'elso')).toBe(true);
    expect(d2.score).toBeTruthy();
    // ismételt futás nem duplikál
    await q(`UPDATE mail_threads SET game_checked_message_id = NULL`);
    await linkThreadsPending(50);
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM games WHERE norm_name = 'lantern drift'`))!.n).toBe(1);
  });

  it('ugyanaz a név más feladótól: nincs automatikus összevonás, csak javaslat; összevonás után egy adatlap', async () => {
    await linkThreadsPending(50);
    await mail('sc1', 'th-scout', 'in', 'scout@talentscout.example', 'Lantern Drift – game scout intro', 'Hi! I scout games. Lantern Drift is a co-op VR game I represent, the team has a demo build: https://brightmoth.example/build', 2);
    await syncInbox();
    await linkThreadsPending(50);
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM games WHERE norm_name = 'lantern drift' AND merged_into IS NULL`))!.n).toBe(2);
    const s = (await q1<{ game_a: string; game_b: string }>(`SELECT game_a, game_b FROM game_merge_suggestions WHERE status = 'nyitott'`))!;
    expect(s).toBeTruthy();
    await mergeGames(s.game_a, s.game_b, userId);
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM games WHERE norm_name = 'lantern drift' AND merged_into IS NULL`))!.n).toBe(1);
    const keep = (await q1<{ id: string }>(`SELECT id FROM games WHERE norm_name = 'lantern drift' AND merged_into IS NULL`))!.id;
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM mail_threads WHERE game_id = $1`, [keep]))!.n).toBe(2);
  });

  it('ugyanaz a játék két forrásból (pitch Steam-linkkel + Steam-felderítés): egy adatlap', async () => {
    await mail('pw1', 'th-pw', 'in', 'dev@cloudhead.example', 'Pitch: Pistol Whip', 'Hi, our VR game is live: https://store.steampowered.com/app/1079800/ – interested in publishing support?', 3);
    await syncInbox();
    await linkThreadsPending(50);
    const r = await scoutSteamLists(10);
    expect(r.seen).toBe(2);
    expect(r.added).toBe(1);                                                         // csak a Nova Run új
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM game_links WHERE kind = 'steam' AND external_id = '1079800'`))!.n).toBe(1);
    const nova = (await game('Nova Run'))!;
    expect(nova.stage).toBe('felderitve');
    const again = await addGameByLink('https://store.steampowered.com/app/555/Nova_Run/?snr=1', '', userId);
    expect(again).toMatchObject({ id: nova.id, existed: true });
  });

  it('Márk belső levele a játékhoz kerül (csak egyértelmű névegyezésnél)', async () => {
    await linkThreadsPending(50);
    await mail('mk1', 'th-mark', 'in', 'mark.ablonczy@arctavia.games', 'Teszt', 'Kipróbáltam a Lantern Drift buildet: a co-op jó, a menü lassú.', 1);
    await syncInbox();
    await linkThreadsPending(50);
    const g = (await game('Lantern Drift'))!;
    const d = (await gameDetail(g.id))!;
    expect(d.events.some((e) => e.kind === 'belso' && e.text.includes('menü lassú'))).toBe(true);
  });
});

describe('adat-előzmény és állapot', () => {
  it('a változott ajánlat: az új érték az aktuális, a régi visszakereshető (sorrendtől függetlenül)', async () => {
    const id = await createGame({ name: 'Test Game', origin: 'kezi' });
    await addFact(id, { field: 'finanszirozasi_igeny', value: '50,000 USD', kind: 'allitas', sourceType: 'email', sourceRef: 'm1', sourceAt: '2026-10-01T10:00:00Z' });
    await addFact(id, { field: 'finanszirozasi_igeny', value: '20,000 USD', kind: 'allitas', sourceType: 'email', sourceRef: 'm2', sourceAt: '2026-11-01T10:00:00Z' });
    await addFact(id, { field: 'finanszirozasi_igeny', value: '80,000 USD', kind: 'allitas', sourceType: 'email', sourceRef: 'm0', sourceAt: '2026-09-01T10:00:00Z' });  // régebbi, később talált
    const d = (await gameDetail(id))!;
    const cur = d.facts.filter((f) => f.field === 'finanszirozasi_igeny' && !f.superseded_at);
    expect(cur.map((f) => f.value)).toEqual(['20,000 USD']);
    expect(d.facts.filter((f) => f.superseded_at).map((f) => f.value).sort()).toEqual(['50,000 USD', '80,000 USD']);
    expect(d.events.some((e) => e.text.includes('50,000 USD → 20,000 USD'))).toBe(true);
  });

  it('kézi / lezárt állapotot régi levél nem írja felül; új bejövő levél után az AI újra dönthet', async () => {
    await linkThreadsPending(50);
    const g = (await game('Lantern Drift'))!;
    await setStageManual(g.id, 'elutasitott', '', '', userId);
    await rebuildGame(g.id);
    expect((await game('Lantern Drift'))!.stage).toBe('elutasitott');
    await q(`UPDATE games SET rebuilt_key = NULL WHERE id = $1`, [g.id]);
    await rebuildGame(g.id);
    expect((await game('Lantern Drift'))!.stage).toBe('elutasitott');
  });

  it('CSV: új és meglévő sorok, nincs duplikáció', async () => {
    await linkThreadsPending(50);
    const r = await importCsv('name,store_url,platform\nLantern Drift,,VR\nNova Run,https://store.steampowered.com/app/555/,PC\nBrand New,,Mobile\n,,\n', userId);
    expect(r).toMatchObject({ created: 2, existing: 1 });
    expect(r.errors).toHaveLength(1);
  });
});
