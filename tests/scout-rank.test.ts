import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { scoutRank, type RankInput } from '@/lib/scout-rank';
import { decideScout, scoutPending, scoutToScore } from '@/lib/scout-vr';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/** Ingyenes előszűrés (Dani 2026-12-25, „B”): csak a sorrend – a hiányzó adat nem rossz, és minden játék a sorban marad. */
const NOW = new Date('2026-12-25T10:00:00Z');
const base: RankInput = { decision: null, createdAt: '2026-12-20T00:00:00Z', platforms: [], developer: '', publisher: '', store: null, metaStatus: null, pub: null, hasTrailer: false, leadViews: null, last: null, recommend: 45 };
const steam = (o: Record<string, unknown>) => ({ items: [{ store: 'steam', url: 'https://store.steampowered.com/app/1/', steam: { comingSoon: false, releaseDate: null, reviews: null, ...o } }] }) as unknown as RankInput['store'];
const sq = (o: Record<string, unknown>) => ({ items: [{ store: 'sidequest', url: 'x', sq: { comingSoon: true, releaseDate: null, trailer: null, ratingCount: null, ...o } }] }) as unknown as RankInput['store'];
const pub = (o: Record<string, unknown>) => ({ publisher: 'X', flags: [], likelyNone: false, status: 'ok', ...o }) as unknown as RankInput['pub'];
const rank = (o: Partial<RankInput>) => scoutRank({ ...base, ...o }, NOW);
const rev = (total: number, pct: number | null) => steam({ reviews: { total, positive: 0, negative: 0, pct, desc: null, scope: 'all' } });

describe('scoutRank', () => {
  it('hiányzó adat: 0 pont, közepes – nem gyenge', () => {
    expect(rank({})).toEqual({ group: 'kozepes', points: 0, why: [] });
    expect(rank({ pub: pub({ status: 'ismeretlen' }) }).points).toBe(0);
    expect(rank({ store: rev(0, null) }).points).toBe(0);
    expect(rank({ store: rev(3, 20) }).points).toBe(0);           // 3 értékelésből nem ítélünk
    expect(rank({ last: { shown: 20, missingShown: 30 } }).points).toBe(0);  // a hiányzó pontokkal még elérhetné
  });
  it('hátra csak ismert kedvezőtlen tény sorol', () => {
    expect(rank({ pub: pub({}) }).group).toBe('gyenge');
    expect(rank({ store: rev(40, 45) }).group).toBe('gyenge');
    expect(rank({ last: { shown: 20, missingShown: 10 } }).group).toBe('gyenge');
  });
  it('erős: hamarosan + saját kiadás + Quest / trailer; a kiadó-ellenőrzés nélkül is felismeri a saját kiadást', () => {
    const r = rank({ store: steam({ comingSoon: true, releaseDate: 'Feb 12, 2027' }), developer: 'Nova Forge Studio', publisher: 'Nova Forge', platforms: ['Quest'], hasTrailer: true });
    expect(r).toMatchObject({ group: 'eros', points: 7 });
    expect(rank({ store: rev(120, 91) }).points).toBe(3);
  });
  it('dátum: a helykitöltő (12-31), a távoli és a „Coming soon” nem közeli; a Meta szerint már kapható játék nem „hamarosan”', () => {
    expect(rank({ store: sq({ releaseDate: '2027-02-10' }) }).points).toBe(3);
    for (const releaseDate of ['2026-12-31', '2027-01-01', '2027-11-01', '2026-10-01', null]) expect(rank({ store: sq({ releaseDate }) }).points).toBe(2);
    for (const releaseDate of ['Coming soon', '2027', 'Q1 2027']) expect(rank({ store: steam({ comingSoon: true, releaseDate }) }).points).toBe(2);
    expect(rank({ store: sq({ releaseDate: '2027-02-10' }), metaStatus: 'megjelent' }).points).toBe(0);
  });
  it('„Érdekel” mindig legelöl; 60 nap várakozás után a gyenge is előre kerül', () => {
    expect(rank({ decision: 'erdekel', pub: pub({}) }).group).toBe('erdekel');
    expect(rank({ pub: pub({}), createdAt: '2026-10-20T00:00:00Z' }).group).toBe('eros');
    expect(rank({ pub: pub({}), createdAt: '2026-11-20T00:00:00Z' }).group).toBe('gyenge');
  });
});

describe('a várakozók sorrendje az adatbázisból', () => {
  let uid = '';
  const id: Record<string, string> = {};
  beforeAll(async () => {
    await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await migrate(false); await seed(false);
    uid = (await q1<{ id: string }>(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`))!.id;
    const add = async (name: string, o: { store?: unknown; pub?: unknown; platforms?: string[]; ageDays?: number }) => {
      id[name] = (await q1<{ id: string }>(`INSERT INTO games (name, norm_name, platform_group, origin, stage, platforms, scout_vr, store_check, publisher_check, created_at)
        VALUES ($1, lower($1), 'vr', 'scout', 'felderitve', $2, 'vr_only', $3, $4, now() - make_interval(days => $5)) RETURNING id`,
      [name, o.platforms ?? ['Quest'], JSON.stringify({ key: name, at: '2026-12-20', verdict: 'bizonytalan', reason: '', similar: [], ...(o.store as object ?? { items: [] }) }), o.pub ? JSON.stringify(o.pub) : null, o.ageDays ?? 1]))!.id;
    };
    // videó nélkül félretéve (Dani 2026-12-28) – a sorrend próbájához mindegyiknek van videólinkje, a „Videotlan”-nak nincs
    await add('Gyenge', { pub: pub({}), ageDays: 0 });
    await add('Hianyos', { ageDays: 1 });
    await add('Eros', { store: steam({ comingSoon: true }), pub: pub({ flags: ['sajat'], likelyNone: true }), ageDays: 5 });
    await add('Jelolt', { pub: pub({}), ageDays: 9 });
    await decideScout(id.Jelolt, 'erdekel', uid);
    for (const g of ['Gyenge', 'Hianyos', 'Eros']) await q(`INSERT INTO game_links (game_id, kind, url, norm_url, source_type) VALUES ($1, 'trailer', $2, $2, 'kezi')`, [id[g], `https://www.youtube.com/watch?v=${g.toLowerCase().padEnd(11, 'x')}`]);
    await add('Videotlan', { store: steam({ comingSoon: true }), ageDays: 2 });
  }, 30000);
  afterAll(closePool);

  it('Érdekel → erős → hiányos → gyenge; senki nem esik ki, és a darabszámok egyeznek', async () => {
    const all = await scoutToScore(500);
    const ours = all.map((g) => g.name).filter((n) => n in id);
    expect(ours).toEqual(['Jelolt', 'Eros', 'Hianyos', 'Gyenge']);
    const p = await scoutPending();
    expect(p.open).toBe(all.length);
    expect(Object.values(p.queue).reduce((a, b) => a + b, 0)).toBe(p.open);
    expect(p.queue).toMatchObject({ erdekel: 1, gyenge: 1 });
    expect(p.aside).toBe(1);
  });
  it('videó nélkül félretéve; az „Érdekel” videó nélkül is marad; ha lesz trailer, magától visszakerül a sorba', async () => {
    const inQueue = async () => (await scoutToScore(500)).some((g) => g.name === 'Videotlan');
    expect(await inQueue()).toBe(false);
    await decideScout(id.Videotlan, 'erdekel', uid);
    expect(await inQueue()).toBe(true);
    await decideScout(id.Videotlan, null, uid);
    expect(await inQueue()).toBe(false);
    await q(`UPDATE games SET trailer = $2, trailer_at = now() WHERE id = $1`, [id.Videotlan, JSON.stringify({ store: 'steam', mp4: 'https://video.example/minta.mp4', hls: null, poster: null, page: 'https://store.steampowered.com/app/1/' })]);
    expect(await inQueue()).toBe(true);
    expect((await scoutPending()).aside).toBe(0);
    await q(`UPDATE games SET deleted_at = now() WHERE id = $1`, [id.Videotlan]);
  });
  it('a pontot, a küszöböt és a döntést nem érinti', async () => {
    const before = await q(`SELECT id, scout_decision, stage FROM games ORDER BY id`);
    await scoutToScore(500); await scoutPending();
    expect(await q(`SELECT id, scout_decision, stage FROM games ORDER BY id`)).toEqual(before);
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM publisher_scores WHERE game_id = ANY($1)`, [Object.values(id)]))!.n).toBe(0);
  });
});
