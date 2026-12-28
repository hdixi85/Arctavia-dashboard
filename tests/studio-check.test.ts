import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { GET, POST } from '@/app/api/ingest/studio-checks/route';
import { closePool, pool, q, q1 } from '@/lib/db';
import { gameCards } from '@/lib/game-cards';
import { createGame, listGames, type ScoutFilter } from '@/lib/games';
import { createIngestKey, pendingForChat } from '@/lib/ingest';
import { setMarketGapForTests } from '@/lib/market/sources';
import { decideScout } from '@/lib/scout-vr';
import { ingestStudioChecks, studioChecksForChat, StudioChecksIn, studioChecksOpen } from '@/lib/studio-check';
import { amountInQuote, currencyInQuote, officialCounts } from '@/lib/studio-check-util';
import { isBigStudio } from '@/lib/studio-size';
import { clearWebVerifyCache, setWebVerifyForTests } from '@/lib/web-verify';
import { setMarketFetchForTests } from './_steam-reviews';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

const YEAR = new Date().getFullYear() - 1;
const REG = 'https://register.example/oak-lantern', SITE = 'https://oaklantern.example/about';
let userId = '', keyId = '', token = '', pages: Record<string, string> = {}, ecb = true;
async function game(name: string, studio: string, mid: number | null) {
  const id = await createGame({ name, origin: 'scout', platforms: ['Quest'], vr: true, developer: studio, stage: 'felderitve' });
  const key = studio.toLowerCase();
  await q(`UPDATE games SET studio_size = $2, studio_size_at = now() WHERE id = $1`, [id, JSON.stringify({ key, name: studio, status: mid ? 'ismert' : 'ismeretlen', games: [], counted: mid ? 1 : 0, min: mid ?? 0, mid: mid ?? 0, max: mid ?? 0, more: false, sources: [], at: new Date().toISOString() })]);
  return id;
}
const revenue = (o: object = {}) => ({ amount: 3_200_000, currency: 'EUR', year: YEAR, kind: 'beszamolo', url: REG, quote: `Turnover ${YEAR}: EUR 3.2 million`, ...o });
const oak = (o: object = {}) => ({ key: 'oak lantern', legalName: 'Oak Lantern Ltd', company: { text: 'Oak Lantern Ltd', url: REG, quote: 'Oak Lantern Ltd, reg. no. 555' }, headcount: { text: '12 fő', url: SITE, quote: 'a team of 12 people' }, ...o });
const send = (s: object) => ingestStudioChecks(StudioChecksIn.parse({ studios: [s] }), keyId);
const inList = async (f: ScoutFilter, id: string) => (await listGames({ scout: f, stage: '', limit: 300 })).some((g) => g.id === id);
const card = async (id: string) => (await gameCards((await listGames({ scout: 'osszes', stage: '', limit: 300 })).filter((g) => g.id === id), true))[0].scout!.studio!;

beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false); await seed();
  userId = (await q1<{ id: string }>(`SELECT id FROM users WHERE role = 'admin' LIMIT 1`))!.id;
  const k = await createIngestKey(userId, 't'); keyId = k.id; token = k.key;
  setMarketGapForTests(0); ecb = true;
  setMarketFetchForTests((async (u: string) => (ecb && /ecb\.europa\.eu/.test(String(u)) ? new Response(`<Cube time='2026-12-28'><Cube currency='USD' rate='1.10'/><Cube currency='HUF' rate='360'/></Cube>`) : new Response('', { status: 503 }))) as unknown as typeof fetch);
  pages = { [REG]: `<h1>Oak Lantern Ltd, reg. no. 555</h1><p>Turnover ${YEAR}: EUR 3.2 million</p><p>Turnover 2019: EUR 9 million</p>`, [SITE]: '<p>Oak Lantern is a team of 12 people.</p>' };
  clearWebVerifyCache();
  setWebVerifyForTests(async (u) => (pages[u] ? new Response(pages[u], { headers: { 'content-type': 'text/html' } }) : new Response('', { status: 404 })), async () => ['93.184.216.34']);
});
afterEach(() => { setWebVerifyForTests(null); setMarketFetchForTests(null); });
afterAll(async () => { await closePool(); });

describe('összeg az idézetben', () => {
  it('a szokásos írásmódokat felismeri, mást nem fogad el', () => {
    for (const s of ['€3.2 million', 'EUR 3,200,000', '3 200 000 EUR', '3.200.000 €', '3,2 millió euró', '€3.2m in 2025']) expect(amountInQuote(3_200_000, s), s).toBe(true);
    for (const s of ['€3.2 billion', '€32 million', 'EUR 3,200', 'no number', '3.2']) expect(amountInQuote(3_200_000, s), s).toBe(false);
    expect(amountInQuote(3_245_000, '3.245 million')).toBe(true);
    expect(currencyInQuote('EUR', '€3m')).toBe(true); expect(currencyInQuote('USD', '€3m')).toBe(false);
  });
  it('csak a legfeljebb két éves hivatalos bevétel dönt', () => {
    const now = new Date('2026-12-28');
    expect(officialCounts({ official_revenue_usd: 5, official_year: 2024 }, now)).toBe(true);
    expect(officialCounts({ official_revenue_usd: 5, official_year: 2023 }, now)).toBe(false);
    expect(officialCounts({ official_revenue_usd: null, official_year: 2026 }, now)).toBe(false);
  });
});

describe('cégadatok – működés', () => {
  it('ki kerül sorra: „Érdekel” mindig, más csak 300 ezer USD-tól; „Nem érdekel” soha; stúdiónként egyszer', async () => {
    const small = await game('Tiny', 'Small Fern', 50_000); await game('Mid A', 'Mid Birch', 400_000); await game('Mid B', 'Mid Birch', 400_000);
    const no = await game('No', 'Big Alder', 9_000_000); await decideScout(no, 'nem_erdekel', userId);
    expect((await studioChecksForChat()).items.map((i) => i.key)).toEqual(['mid birch']);
    await decideScout(small, 'erdekel', userId);
    const r = await studioChecksForChat();
    expect(r.items.map((i) => i.key)).toEqual(['small fern', 'mid birch']);
    expect(r.items[1].games.sort()).toEqual(['Mid A', 'Mid B']);
    expect((await pendingForChat() as { studioChecks: { open: number } }).studioChecks.open).toBe(2);
    expect((await card(small)).companyWaiting).toBe(true); expect((await card(no)).companyWaiting).toBe(false);
  });
  it('naponta legfeljebb 10 (Claude-keret), az „Érdekel” ezen felül is', async () => {
    for (let i = 0; i < 12; i++) await q(`INSERT INTO studio_checks (key, name) VALUES ($1, 'x')`, [`done ${i}`]);
    await game('Mid', 'Mid Birch', 400_000); const hot = await game('Hot', 'Hot Maple', null); await decideScout(hot, 'erdekel', userId);
    expect(await studioChecksOpen()).toEqual({ open: 1, waiting: 2 });
  });
  it('hivatalos bevétel dönt a becslés helyett – felfelé és lefelé is; forrás a kártyán', async () => {
    const up = await game('Up', 'Oak Lantern', 400_000);
    expect(await isBigStudio(up)).toBe(false);
    expect((await send(oak({ revenue: revenue() }))).results).toEqual([{ key: 'oak lantern', ok: true, dropped: [] }]);
    expect(await isBigStudio(up)).toBe(true); expect(await inList('nagy', up)).toBe(true); expect(await inList('elemzes', up)).toBe(false);
    const c = await card(up);
    expect(c.big).toBe(true); expect(c.text).toContain('hivatalos éves bevétel'); expect(c.text).toContain('3,5 millió USD');
    expect(c.company!.map((l) => [l.label, l.url !== null])).toEqual([['Cég', true], ['Ország', false], ['Alapítás', false], ['Létszám', true], ['Bevétel', true]]);
    expect(c.company![1].text).toBe('nem található');
    // lefelé: a becslés nagy, a hivatalos kicsi
    await q(`UPDATE games SET studio_size = jsonb_set(studio_size, '{mid}', '9000000') WHERE id = $1`, [up]);
    pages[REG] = `<h1>Oak Lantern Ltd, reg. no. 555</h1>Turnover ${YEAR}: EUR 200,000`; clearWebVerifyCache();
    await send(oak({ revenue: revenue({ amount: 200_000, quote: `Turnover ${YEAR}: EUR 200,000` }) }));
    expect(await isBigStudio(up)).toBe(false); expect(await inList('nagy', up)).toBe(false);
    const d = await card(up); expect(d.big).toBe(false); expect(d.text).toContain('nagyon eltér');
  });
  it('régi beszámoló és a cég saját közlése csak látszik, nem dönt', async () => {
    const id = await game('Old', 'Oak Lantern', 400_000);
    await send(oak({ revenue: revenue({ amount: 9_000_000, year: 2019, quote: 'Turnover 2019: EUR 9 million' }) }));
    expect(await isBigStudio(id)).toBe(false); expect((await card(id)).company!.at(-1)!.text).toContain('2019');
    await send(oak({ revenue: revenue({ kind: 'ceg' }) }));
    expect(await isBigStudio(id)).toBe(false); expect((await card(id)).company!.at(-1)!.text).toContain('saját közlése');
  });
  it('nem kerül be: kitalált idézet, másik cég oldala, becslés, hibás összeg; a „nem találtam” is lezárja', async () => {
    await game('Bad', 'Oak Lantern', 400_000);
    pages['https://other.example/x'] = `Pine Lantern Ltd. Turnover ${YEAR}: EUR 3.2 million`;
    pages['https://www.growjo.com/oak'] = pages[REG];
    pages[SITE] = `Oak Lantern: estimated turnover ${YEAR}: EUR 3.2 million`;
    for (const bad of [revenue({ url: 'https://other.example/x' }), revenue({ url: 'https://www.growjo.com/oak' }), revenue({ amount: 5_000_000 }), revenue({ year: YEAR - 1 }), revenue({ quote: `Turnover ${YEAR}: EUR 3.2 million net` }), revenue({ url: SITE, quote: `estimated turnover ${YEAR}: EUR 3.2 million` })]) {
      const r = (await send(oak({ headcount: null, revenue: bad }))).results[0];
      expect(r.dropped.length, JSON.stringify(bad)).toBe(1);
    }
    expect((await send({ key: 'oak lantern', revenue: revenue() })).results[0].dropped[0]).toContain('igazolt cégnév');
    expect(await q1(`SELECT official_revenue_usd AS r, facts->'revenue' AS f FROM studio_checks WHERE key = 'oak lantern'`)).toEqual({ r: null, f: null });
    expect(await studioChecksOpen()).toEqual({ open: 0, waiting: 0 });
    expect((await send({ key: 'unknown studio' })).results[0].ok).toBe(false);
  });
  it('árfolyam nélkül a stúdió nyitva marad', async () => {
    ecb = false; await game('Fx', 'Oak Lantern', 400_000);
    expect((await send(oak({ revenue: revenue() }))).results[0].ok).toBe(false);
    expect((await studioChecksOpen()).open).toBe(1);
  });
  it('a végpont kulcs nélkül 401, hibás adatra 400', async () => {
    const u = 'http://x/api/ingest/studio-checks', h = { authorization: `Bearer ${token}` };
    expect((await GET(new Request(u))).status).toBe(401);
    expect((await POST(new Request(u, { method: 'POST', body: '{}' }))).status).toBe(401);
    expect((await GET(new Request(u, { headers: h }))).status).toBe(200);
    expect((await POST(new Request(u, { method: 'POST', headers: h, body: '{"studios":[]}' }))).status).toBe(400);
  });
});
