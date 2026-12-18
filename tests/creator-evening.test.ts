import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { setAiMode, setAIProviderForTests } from '@/lib/ai';
import { createIngestKey } from '@/lib/ingest';
import { requestSearch } from '@/lib/influencers';
import { GET as infGET, POST as infPOST } from '@/app/api/ingest/influencers/route';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/** Creator-keresések az esti ütemezett futásban (Dani 2026-12-18: „Este fussanak”): GET szabályokkal, követőszám csak egyező idézettel. */
let uid = '';
const prevProvider = process.env.AI_PROVIDER;
beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  uid = (await q1<{ id: string }>(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`))!.id;
  process.env.AI_PROVIDER = 'anthropic'; process.env.ANTHROPIC_API_KEY = 'x';
  setAIProviderForTests(null);
  await setAiMode('kulso');
});
afterEach(async () => { process.env.AI_PROVIDER = prevProvider; delete process.env.ANTHROPIC_API_KEY; await setAiMode('api').catch(() => {}); setAIProviderForTests(null); });
afterAll(closePool);

const req = (url: string, key: string | null, body?: unknown) => new Request('http://x' + url, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
const FS = { FS: { cim: 'Feedspot – VR YouTube', url: 'https://videos.feedspot.com/vr_youtube_channels/' } };

describe('Creator-keresés esti futása', () => {
  it('GET: kulcs nélkül 401; kulccsal a váró kérések (futásonként max. 2), a teljes darabszám, szabályok, tiltott oldalak', async () => {
    expect((await infGET(req('/api/ingest/influencers', null))).status).toBe(401);
    const ids = [];
    for (const hw of ['vr', 'psvr', 'pc'] as const) ids.push(await requestSearch({ hardware: hw, channels: ['youtube'], language: 'en', perChannel: 20 }, uid));
    const { key } = await createIngestKey(uid, 'teszt');
    const g = await (await infGET(req('/api/ingest/influencers', key))).json();
    expect(g.remaining).toBe(3);
    expect(g.requests.map((r: { id: string }) => r.id)).toEqual(ids.slice(0, 2));
    expect(g.requests[0]).toMatchObject({ hardware: 'vr', channels: ['youtube'], perChannel: 20, alreadyKnown: [] });
    expect(g.blockedHosts).toEqual(expect.arrayContaining(['tiktok.com', 'instagram.com', 'reddit.com', 'steamdb.info', 'youtube.com']));
    expect(g.submit).toBe('/api/ingest/influencers');
    const how = g.howTo.join('\n');
    expect(how).toMatch(/SENKIT NEM KERESEL MEG/);
    expect(how).toMatch(/szó szerint/);
    expect(how).toMatch(/requestId/);
  });

  it('követőszám csak akkor marad, ha a szó szerinti idézetből ugyanaz a szám jön ki, és van forrása', async () => {
    const id = await requestSearch({ hardware: 'vr', channels: ['youtube'], language: 'en', perChannel: 20 }, uid);
    const { key } = await createIngestKey(uid, 'teszt');
    const sorok = [
      { nev: 'Egyezik', handle: 'egyezik', kovetok: 1200000, szoveg: '1.2M subscribers', forras: 'FS', rel: ['FS'] },
      { nev: 'Eltér', handle: 'elter', kovetok: 2000000, szoveg: '1.2M subscribers', forras: 'FS', rel: ['FS'] },
      { nev: 'Idézet nélkül', handle: 'nincsidezet', kovetok: 50000, forras: 'FS', rel: ['FS'] },
      { nev: 'Forrás nélküli szám', handle: 'nincsforras', kovetok: 30000, szoveg: '30K subscribers', rel: ['FS'] },
    ];
    const r = await (await infPOST(req('/api/ingest/influencers', key, { requestId: id, csomag: [{ hardware: 'vr', channel: 'youtube', label: 'esti', data: { lekeres: '2026-12-18', forrasok: FS, sorok } }] }))).json();
    expect(r).toMatchObject({ ok: true, rows: 4, skipped: 0 });
    const rows = await q<{ name: string; followers: string | null; followers_quote: string | null; followers_source: string | null }>(
      `SELECT name, followers, followers_quote, followers_source FROM influencer_results WHERE search_id = $1 ORDER BY name`, [id]);
    const by = Object.fromEntries(rows.map((x) => [x.name, x]));
    expect(Number(by['Egyezik'].followers)).toBe(1200000);
    expect(by['Egyezik'].followers_quote).toBe('1.2M subscribers');
    expect(by['Egyezik'].followers_source).toBe(FS.FS.url);
    for (const n of ['Eltér', 'Idézet nélkül', 'Forrás nélküli szám']) expect(by[n]).toMatchObject({ followers: null, followers_quote: null, followers_source: null });
    expect((await q1<{ status: string }>(`SELECT status FROM influencer_searches WHERE id = $1`, [id]))!.status).toBe('kesz');
    // a kész kérés többé nem vár
    const g = await (await infGET(req('/api/ingest/influencers', key))).json();
    expect(g.remaining).toBe(0);
  });
});
