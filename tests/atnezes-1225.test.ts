import { readdirSync, readFileSync } from 'node:fs';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { AUTO_BLOCK_LABEL, CAT_HELP, CAT_HELP_UI } from '@/lib/autonomy';
import { closePool, pool, q, q1 } from '@/lib/db';
import { BLOCK_SHORT, humanDecisions } from '@/lib/decisions';
import { FOLLOWUP_DAYS } from '@/lib/outreach-goals';
import { kpis } from '@/lib/overview';
import { apiArea, apiDenied, ROLE_DESC } from '@/lib/permissions';
import { dailySummary } from '@/lib/summary';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/** Teljes átnézés (Dani 2026-12-25: „Van-e ellentmondás, valami 2x van-e beépítve”) – az 1. lépés javításai. */
beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
});
afterAll(closePool);

describe('jogosultság: amit az oldal mutat, azt az API is engedi', () => {
  it('„Nem hasonló”: Admin és Csapattag igen, más nem', () => {
    const u = (role: 'admin' | 'csapattag' | 'kozremukodo' | 'olvaso') => ({ role, tabs: ['jatekok'] }) as never;
    expect(apiDenied(u('admin'), 'POST', '/api/similar-games')).toBeNull();
    expect(apiDenied(u('csapattag'), 'POST', '/api/similar-games')).toBeNull();
    expect(apiDenied(u('kozremukodo'), 'POST', '/api/similar-games')).toMatch(/Csapattag/);
    expect(apiDenied(u('olvaso'), 'POST', '/api/similar-games')).toBeTruthy();
  });
  it('új API-végpont nem maradhat ki a jogosultsági listából (különben magától csak admin éri el)', () => {
    const adminOnly = ['gmail', 'import', 'own-data', 'settings', 'users'];
    const own = ['ingest', 'mcp', 'slack', 'setup'];   // saját kulccsal / belépés közben hitelesített végpontok
    const unknown = readdirSync('src/app/api', { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name)
      .filter((d) => !adminOnly.includes(d) && !own.includes(d) && apiArea(`/api/${d}`) === 'admin');
    expect(unknown).toEqual([]);
  });
  it('a szerep leírása megfelel a valóságnak (a Csapattag kezel tesztkulcsot)', () => {
    expect(ROLE_DESC.csapattag).toContain('tesztkulcsot kezel');
  });
});

describe('egy szám mindenhol', () => {
  it('a napi összefoglaló „vár rád” száma = a Ma oldal „Rád vár” levelei; a magas prioritású ezek része', async () => {
    const human = [...(await humanDecisions()).keys()];
    const k = await kpis();
    expect(k.decisions - k.projectDecisions).toBe(human.length);
    const high = (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM mail_threads WHERE id = ANY($1::uuid[]) AND priority = 'surgos'`, [human]))!.n;
    await q(`DELETE FROM daily_summaries`);
    const r = await dailySummary(new Date('2026-12-22T11:00:00Z'));
    expect(r.body).toContain(`${human.length} levél vár rád${high ? ` (${high} magas prioritású)` : ''}`);
  });
  it('minden „miért nem ment ki” okhoz van rövid magyar szöveg', () => {
    expect(Object.keys(BLOCK_SHORT).sort()).toEqual(Object.keys(AUTO_BLOCK_LABEL).sort());
  });
  it('a creator-emlékeztető napja egy helyen van megadva', () => { expect(FOLLOWUP_DAYS).toEqual([12]); });
});

describe('szolgáltatói ajánlat: nem válaszolunk (Dani 2026-12-19, megerősítve 2026-12-25)', () => {
  it('az „udvarias nemleges” téma nem kéri a szolgáltatói ajánlat megválaszolását', () => {
    expect(CAT_HELP.nemleges).toContain('NEM ide tartozik a szolgáltatói');
    expect(CAT_HELP_UI.nemleges).toContain('Szolgáltatói ajánlatra nem válaszolunk');
  });
  it('migráció 119: a régi, ellentmondó szabály inaktív lesz, a története megmarad; más szabály nem változik', async () => {
    const add = async (text: string) => (await q1<{ id: string }>(`INSERT INTO reply_rules (text, kind, status) VALUES ($1, 'vallalati', 'aktiv') RETURNING id`, [text]))!.id;
    const old = await add('Szolgáltatási ajánlatra (pl. hang, fejlesztés, marketingügynökség) röviden, udvariasan válaszolj nemlegesen.');
    const other = await add('Más szabály.');
    await pool().query(readFileSync('db/migrations/119_service_offers.sql', 'utf8'));
    const st = async (id: string) => (await q1<{ status: string; version: number }>(`SELECT status, version FROM reply_rules WHERE id = $1`, [id]))!;
    expect(await st(old)).toEqual({ status: 'inaktiv', version: 2 });
    expect(await st(other)).toEqual({ status: 'aktiv', version: 1 });
    expect(await q(`SELECT 1 FROM reply_rule_versions WHERE rule_id = $1 AND status = 'inaktiv'`, [old])).toHaveLength(1);
  });
});
