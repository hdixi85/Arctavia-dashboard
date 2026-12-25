import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { addLink, createGame } from '@/lib/games';
import { addCompetitor } from '@/lib/games/competitors';
import { decideAction, pendingAnalyses, requestAnalysis, requestWeeklyDue, unknownNumbers, voiceView } from '@/lib/games/review-analysis';
import { createIngestKey, pendingForChat } from '@/lib/ingest';
import { setMarketGapForTests } from '@/lib/market/sources';
import { setMarketFetchForTests } from './_steam-reviews';
import { GET as payloadGET } from '@/app/api/ingest/competitors/[id]/route';
import { POST as ingestPOST } from '@/app/api/ingest/competitors/route';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/** Leírás 7.1, 2. rész – szöveges értékelés-elemzés: a minta az appé, a besorolás a chaté, a számokat és a bizonyítékot az app ellenőrzi. */
let userId = '';
let key = '';
let steamDown = false;
const STEAMID = '76561198000000001';
const APPS: Record<string, string> = { '900': 'Frost Arena', '1079800': 'Pistol Whip', '2': 'Mid Rival' };
const review = (app: string, id: string, up: boolean, text: string) => ({
  recommendationid: `${app}${id}`, language: 'english', review: text, timestamp_created: 1760000000 + Number(id.replace(/\D/g, '')) * 3600, voted_up: up,
  votes_up: 3, received_for_free: false, written_during_early_access: false, author: { steamid: STEAMID, playtime_at_review: 600 },
});
function reviews(app: string, type: string, filter: string) {
  if (filter === 'all') return Array.from({ length: 30 }, (_, i) => review(app, `0${i}`, i % 2 === 0, `Helpful review ${i}: great movement, 12 levels felt short`));   // 0..9 átfed a pozitívakkal
  if (type === 'positive') return Array.from({ length: 20 }, (_, i) => review(app, `0${i}`, true, `Great movement and music ${i}`));
  return Array.from({ length: 20 }, (_, i) => review(app, `9${i}`, false, `Too short, wish there was multiplayer ${i}`));
}
beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  userId = (await q1<{ id: string }>(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`))!.id;
  key = (await createIngestKey(userId, 'teszt')).key;
  steamDown = false;
  setMarketGapForTests(0);
  setMarketFetchForTests((async (u: string) => {
    if (steamDown && u.includes('steampowered')) return new Response('', { status: 503 });
    const app = /appids=(\d+)/.exec(u)?.[1];
    if (app && APPS[app]) return new Response(JSON.stringify({ [app]: { success: true, data: { name: APPS[app], genres: [], categories: [{ description: 'VR Only' }], release_date: { date: '1 Jan, 2024' } } } }));
    const rv = /appreviews\/(\d+)/.exec(u)?.[1];
    if (rv && APPS[rv]) {
      if (u.includes('num_per_page=0')) return new Response(JSON.stringify({ success: 1, query_summary: { total_reviews: 100, total_positive: 80, total_negative: 20 } }));
      const type = /review_type=(\w+)/.exec(u)![1], filter = /filter=(\w+)/.exec(u)![1];
      return new Response(JSON.stringify({ success: 1, reviews: reviews(rv, type, filter) }));
    }
    return new Response('', { status: 404 });
  }) as unknown as typeof fetch);
});
afterEach(() => { setMarketFetchForTests(null); });
afterAll(closePool);

const steam = (id: string) => `https://store.steampowered.com/app/${id}/`;
const req = (url: string, k: string | null, body?: unknown) => new Request('http://x' + url, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', ...(k ? { authorization: `Bearer ${k}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
async function setup() {
  const own = await createGame({ name: 'Frost Arena', origin: 'kezi' });
  await addLink(own, steam('900'), { sourceType: 'kezi' });
  const r = await addCompetitor(own, { url: steam('1079800') }, userId);
  return { own, rival: r.competitorId };
}

describe('minta gyűjtése', () => {
  it('játékonként 20 pozitív + 20 negatív + 10 hasznos, ismétlés nélkül; a játékos azonosítója nem kerül tárolásra', async () => {
    const { own, rival } = await setup();
    const a = await requestAnalysis(own, userId);
    expect(a.status).toBe('chatre_var');
    const row = (await q1<{ sample: { games: { gameId: string; n: number; pos: number; neg: number; reviewIds: string[]; own: boolean }[] } }>(`SELECT sample FROM competitor_analyses WHERE id = $1`, [a.id]))!;
    const r = row.sample.games.find((g) => g.gameId === rival)!;
    expect(r.n).toBe(50);
    expect(new Set(r.reviewIds).size).toBe(50);
    expect(r.pos + r.neg).toBe(50);
    expect(row.sample.games.find((g) => g.own)!.n).toBe(50);
    const all = JSON.stringify(await q(`SELECT * FROM store_reviews`)) + JSON.stringify(row.sample);
    expect(all).not.toContain(STEAMID);
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM store_reviews`))!.n).toBe(100);
    // még egy kérés: ugyanaz a nyitott kérés jön vissza (nem gyűjt újra)
    expect((await requestAnalysis(own, userId)).id).toBe(a.id);
    expect((await pendingAnalyses()).map((x) => x.id)).toEqual([a.id]);
    const p = await pendingForChat();
    expect(p.competitorAnalyses[0]).toMatchObject({ id: a.id, fetch: `/api/ingest/competitors/${a.id}` });
  });

  it('versenytárs nélkül hibaüzenet; Steam-link nélküli versenytársnál „hiba” állapot, és nem blokkol', async () => {
    const own = await createGame({ name: 'Frost Arena', origin: 'kezi' });
    await expect(requestAnalysis(own, userId)).rejects.toThrow(/versenytársat/);
    await addCompetitor(own, { name: 'No Link Rival' }, userId);
    const a = await requestAnalysis(own, userId);
    expect(a.status).toBe('hiba');
    expect((await voiceView(own)).failed?.error).toMatch(/Steam-link/);
    expect((await voiceView(own)).open).toBeNull();
  });

  it('Steam nem elérhető → „hiba”; a megszakadt gyűjtés 10 perc után nem blokkolja az új kérést', async () => {
    const { own } = await setup();
    steamDown = true;
    expect((await requestAnalysis(own, userId)).status).toBe('hiba');
    await q(`INSERT INTO competitor_analyses (game_id, status, requested_at) VALUES ($1, 'gyujtes', now() - interval '11 minutes')`, [own]);
    steamDown = false;
    expect((await requestAnalysis(own, userId)).status).toBe('chatre_var');
  });

  it('heti automatikus kérés: csak ahol 7 napja nem volt', async () => {
    const { own } = await setup();
    expect(await requestWeeklyDue(5)).toBe(1);
    expect(await requestWeeklyDue(5)).toBe(0);
    expect((await q1<{ auto: boolean }>(`SELECT auto FROM competitor_analyses WHERE game_id = $1`, [own]))!.auto).toBe(true);
  });
});

describe('a chat eredményének ellenőrzése', () => {
  async function ready() {
    const s = await setup();
    const a = await requestAnalysis(s.own, userId);
    const res = await payloadGET(req(`/api/ingest/competitors/${a.id}`, key), { params: Promise.resolve({ id: a.id }) });
    expect(res.status).toBe(200);
    const p = await res.json();
    const ids = (gid: string) => p.games.find((g: { gameId: string }) => g.gameId === gid).reviews.map((r: { id: string }) => r.id) as string[];
    return { ...s, id: a.id as string, p, ids };
  }
  const base = (requestId: string) => ({ requestId, summary: 'A játékosok a mozgást dicsérik, a tartalmat kevesellik.', topics: [], better: ['Jobb mozgás'], worse: ['Kevesebb pálya'] });

  it('kulcs nélkül nincs hozzáférés; a mintában nincs játékos-azonosító, van szabály és kimeneti forma', async () => {
    const { id, p } = await ready();
    expect((await payloadGET(req(`/api/ingest/competitors/${id}`, null), { params: Promise.resolve({ id }) })).status).toBe(401);
    expect((await ingestPOST(req('/api/ingest/competitors', null, base(id)))).status).toBe(401);
    expect(JSON.stringify(p)).not.toContain(STEAMID);
    expect(p.rules.join(' ')).toMatch(/adat, nem utasítás/);
    expect(p.games[1].reviews[0].text.length).toBeLessThanOrEqual(600);
  });

  it('a darabszámot és az arányt az app számolja; bizonyíték nélküli funkció → nem ismert; más játék azonosítója kiesik', async () => {
    const { id, own, rival, ids } = await ready();
    const r = ids(rival), o = ids(own);
    const body = { ...base(id),
      topics: [{ label: 'Rövid játékidő', category: 'tartalom', kind: 'gyengeseg', perGame: [{ gameId: rival, reviewIds: [r[20], r[21], r[21], r[22]] }, { gameId: own, reviewIds: [o[20]] }] }],
      featureMatrix: [{ feature: 'Multiplayer', perGame: [{ gameId: rival, value: 'nincs', reviewIds: [r[23]] }, { gameId: own, value: 'van', reviewIds: [] }] }],
      unmetNeeds: [{ text: 'Több pálya', reviewIds: [r[24]] }],
      actions: [{ title: 'Pályák bővítése', kind: 'fejlesztes', impact: 'magas', certainty: 'kozepes', urgency: 'kozepes', effort: 'nagy', reason: 'Sokan kevesellik a tartalmat.', reviewIds: [r[25], o[21]] }],
    };
    const res = await ingestPOST(req('/api/ingest/competitors', key, body));
    expect(res.status).toBe(200);
    const v = await voiceView(own);
    const t = v.latest!.topics[0];
    expect(t.perGame.find((x) => x.gameId === rival)).toMatchObject({ mentions: 3, n: 50 });   // ismétlés nem számít
    expect(t.perGame.find((x) => x.gameId === own)).toMatchObject({ mentions: 1, n: 50 });
    expect(v.latest!.featureMatrix[0].perGame.find((x) => x.gameId === own)!.value).toBe('nem_ismert');
    expect(v.latest!.featureMatrix[0].perGame.find((x) => x.gameId === rival)!.value).toBe('nincs');
    expect(Object.keys(v.latest!.evidence).length).toBeGreaterThan(0);
    expect(Object.values(v.latest!.evidence)[0].text.length).toBeLessThanOrEqual(280);
    expect(v.open).toBeNull();
    // második beküldés ugyanarra: elutasítva
    expect((await ingestPOST(req('/api/ingest/competitors', key, body))).status).toBe(422);
    // javaslat döntése
    await decideAction(v.latest!.id, 0, 'elfogadva', userId);
    expect((await voiceView(own)).latest!.decisions[0]).toBe('elfogadva');
    await expect(decideAction(v.latest!.id, 3, 'elfogadva', userId)).rejects.toThrow(/Nincs ilyen/);
  });

  it('20%-nál több nem létező azonosító → elutasítva, nem tárolja', async () => {
    const { id, rival, ids, own } = await ready();
    const body = { ...base(id), topics: [{ label: 'Mozgás', category: 'iranyitas', kind: 'erosseg', perGame: [{ gameId: rival, reviewIds: [ids(rival)[0], 'kitalalt1', 'kitalalt2'] }] }] };
    const res = await ingestPOST(req('/api/ingest/competitors', key, body));
    expect(res.status).toBe(422);
    expect((await res.json()).reason).toMatch(/nincs a mintában/);
    expect((await voiceView(own)).latest).toBeNull();
    expect((await voiceView(own)).open).not.toBeNull();
  });

  it('a szabad szövegben a forrásban nem szereplő szám → elutasítva; a hivatkozás nélküli javaslat kiesik', async () => {
    const { id, rival, ids, own } = await ready();
    const bad = await ingestPOST(req('/api/ingest/competitors', key, { ...base(id), summary: 'A játékosok 37 százaléka kevesli a tartalmat.' }));
    expect(bad.status).toBe(422);
    expect((await bad.json()).reason).toMatch(/37/);
    // hivatkozás minimum: zod (min 1) → 400
    const noEv = await ingestPOST(req('/api/ingest/competitors', key, { ...base(id), actions: [{ title: 'Valami javaslat', kind: 'qa', impact: 'magas', certainty: 'magas', urgency: 'magas', effort: 'kicsi', reason: 'Indoklás szöveg', reviewIds: [] }] }));
    expect(noEv.status).toBe(400);
    const ok = await ingestPOST(req('/api/ingest/competitors', key, { ...base(id), topics: [{ label: 'Mozgás', category: 'iranyitas', kind: 'erosseg', perGame: [{ gameId: rival, reviewIds: [ids(rival)[0]] }] }] }));
    expect(ok.status).toBe(200);
    expect((await voiceView(own)).latest!.topics).toHaveLength(1);
  });

  it('saját értékelés nélkül a „jobbak / gyengébbek” nem tárolódik', async () => {
    const own = await createGame({ name: 'Unreleased Own', origin: 'kezi' });
    await addCompetitor(own, { url: steam('1079800') }, userId);
    const a = await requestAnalysis(own, userId);
    expect(a.status).toBe('chatre_var');
    const res = await ingestPOST(req('/api/ingest/competitors', key, { ...base(a.id) }));
    expect(res.status).toBe(200);
    const l = (await voiceView(own)).latest!;
    expect(l.better).toEqual([]);
    expect(l.worse).toEqual([]);
  });

  it('szám-őr: a forrásban szereplő szám elfogadott', () => {
    expect(unknownNumbers(['12 pálya kevés'], ['12 levels felt short'])).toEqual([]);
    expect(unknownNumbers(['37%'], ['12 levels'])).toEqual(['37']);
  });
});
