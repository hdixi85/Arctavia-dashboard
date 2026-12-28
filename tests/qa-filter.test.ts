import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrate } from '../scripts/migrate';
import { closePool, pool, q } from '../src/lib/db';
import { bandOf, gamePlatforms, parseQaFilter, qaMatch, taskTags, type GameTags } from '../src/lib/qa-filter';
import { gameTags } from '../src/lib/qa-filter-data';

/** Tesztelés oldal szűrői (Dani 2026-12-28). Kitalált nevek. */
const P = (platforms: string[], group = 'egyeb', x: { quest?: boolean; steam?: { vr: boolean; vrOnly: boolean } | null } = {}) => gamePlatforms({ platforms, group, quest: x.quest ?? false, steam: x.steam ?? null });

describe('platform', () => {
  it('a szövegből: több platform is lehet, a „PC VR” nem számít sima PC-nek, a nem ismert „egyéb”', () => {
    expect(P(['Meta Quest 3'])).toEqual(['quest']);
    expect(P(['PC VR'], 'vr')).toEqual(['pcvr']); expect(P(['PC / VR'], 'vr')).toEqual(['pcvr']);
    expect(P(['Quest', 'PC VR'], 'vr')).toEqual(['quest', 'pcvr']);
    expect(P(['Steam'], 'pc')).toEqual(['pc']); expect(P([], 'pc')).toEqual(['pc']);
    expect(P(['VR'], 'vr')).toEqual(['egyeb']); expect(P(['PS5'])).toEqual(['egyeb']); expect(P([])).toEqual(['egyeb']);
  });
  it('a bolti adat az erősebb', () => {
    expect(P(['PC'], 'vr', { steam: { vr: true, vrOnly: true } })).toEqual(['pcvr']);
    expect(P(['PC'], 'vr', { steam: { vr: true, vrOnly: false } })).toEqual(['pcvr', 'pc']);
    expect(P(['Steam'], 'vr')).toEqual(['pcvr']);
    expect(P([], 'vr', { quest: true })).toEqual(['quest']);
  });
  it('a tesztfeladatnál megadott eszköz számít, ha felismerhető', () => {
    const g: GameTags = { plats: ['quest', 'pcvr'], platLabel: 'Quest + PC VR', ps: 50 };
    expect(taskTags('Meta Quest 3S', g).plats).toEqual(['quest']); expect(taskTags('PC VR (SteamVR)', g).plats).toEqual(['pcvr']); expect(taskTags('PC (monitor)', g).plats).toEqual(['pc']);
    expect(taskTags('PS VR2', g).plats).toEqual(['egyeb']); expect(taskTags('', g)).toBe(g); expect(taskTags('kézi próba', g)).toBe(g);
  });
});

describe('pont', () => {
  it('sávhatárok; a 0 pont nem „nincs pont”', () => {
    expect([null, 0, 59, 60, 79, 80, 100].map(bandOf)).toEqual(['nincs', 'alacsony', 'alacsony', 'kozepes', 'kozepes', 'magas', 'magas']);
  });
  it('a szűrők együtt érvényesek; ismeretlen érték nem szűr', () => {
    const t: GameTags = { plats: ['quest'], platLabel: 'Quest', ps: 65 };
    expect(qaMatch(parseQaFilter({ plat: 'quest', ps: 'kozepes', tp: 'magas' }), t, 85)).toBe(true);
    expect(qaMatch(parseQaFilter({ plat: 'quest', ps: 'kozepes', tp: 'magas' }), t, null)).toBe(false);
    expect(qaMatch(parseQaFilter({ plat: 'pc' }), t, 85)).toBe(false);
    expect(parseQaFilter({ plat: 'x', ps: '1', tp: '' })).toEqual({ plat: null, ps: null, tp: null });
  });
});

describe('adatbázisból', () => {
  beforeAll(async () => { await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;'); await migrate(false); });
  afterAll(closePool);
  it('Quest-link és a SAJÁT Steam-oldal VR-jelölése számít, a másik játéké nem; pont nélkül null', async () => {
    const item = (appId: string, vrOnly: boolean) => JSON.stringify({ items: [{ steam: { appId, vr: true, vrOnly } }] });
    const [a, b] = await q<{ id: string }>(`INSERT INTO games (name, norm_name, platforms, platform_group, store_check) VALUES
      ('Alfa Teszt', 'alfateszt', '{PC}', 'pc', $1), ('Beta Teszt', 'betateszt', '{PC}', 'pc', $2) RETURNING id`, [item('111', true), item('999', true)]);
    await q(`INSERT INTO game_links (game_id, kind, url, norm_url, external_id, source_type) VALUES ($1, 'steam', 'https://store.steampowered.com/app/111', 'https://store.steampowered.com/app/111', '111', 'kezi'), ($1, 'quest', 'https://www.meta.com/experiences/222', 'https://www.meta.com/experiences/222', '222', 'kezi'),
      ($2, 'steam', 'https://store.steampowered.com/app/333', 'https://store.steampowered.com/app/333', '333', 'kezi')`, [a.id, b.id]);
    const m = await gameTags([a.id, b.id]);
    expect(m.get(a.id)).toEqual({ plats: ['quest', 'pcvr'], platLabel: 'Quest + PC VR', ps: null });
    expect(m.get(b.id)).toEqual({ plats: ['pc'], platLabel: 'PC', ps: null });
    expect((await gameTags([])).size).toBe(0);
  });
});
