import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { gameCards } from '@/lib/game-cards';
import { listGames, scoutWhere } from '@/lib/games';
import { orderByProject, orderScout } from '@/lib/scout-order';
import { weekList } from '@/lib/week-tiles';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/** Dani 2026-12-29: „a legjobbak/leg potencialisabbak legyenek legelol es most mar csak VR cimek vannak benne?” – a Kereső és az „új talált játék” lista sorrendje. */
beforeAll(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
});
afterAll(closePool);

/** known: a 79 most megszerezhető pontból ennyiről van adat; earned: ebből ennyit szerzett. */
async function game(name: string, known: number, earned: number, o: { screen?: string; group?: string; decision?: string; quest?: boolean } = {}) {
  const id = (await q1<{ id: string }>(`INSERT INTO games (name, norm_name, platforms, platform_group, origin, stage, scout_decision) VALUES ($1, lower($1), $2, $3, 'scout', 'felderitve', $4) RETURNING id`,
    [name, o.group === 'pc' ? ['PC'] : ['Quest'], o.group ?? 'vr', o.decision ?? null]))!.id;
  if (o.quest) await q(`INSERT INTO game_links (game_id, kind, url, norm_url, source_type) VALUES ($1, 'quest', $2, $2, 'kezi')`, [id, `https://www.meta.com/experiences/${name.length}00${known}/`]);
  const max = earned + 79 - known, prop = known >= 39.5 ? Math.round((earned / known) * 790) / 10 : null;
  await q(`INSERT INTO publisher_scores (game_id, basis_key, game_name, dims, score_min, score_max, trust, prescreen, source, rubric_version, facts) VALUES ($1, 'so', $2, '{}', $3, $4, 60, $5, 'chat', 7, $6)`,
    [id, name, earned, max + 21, o.screen ?? 'atment', JSON.stringify({ stage: { stage: 1, stageMin: earned, stageMax: max, available: 79, threshold: 45, prop, limit: 'vr', proof: 'video' } })]);
  return id;
}
const mine = (xs: { name?: string; title?: string }[]) => xs.map((x) => (x.name ?? x.title)!).filter((n) => n.startsWith('SO ')).map((n) => n.slice(3));

describe('Kereső: a legígéretesebbek elöl', () => {
  it('a jól alátámasztott pont megelőzi a kevés adatból jöttet; azonos pontnál a több adat; a még át nem ment utánuk', async () => {
    await game('SO Kevés adat', 40, 34);          // arányosan 67,2 – várható: 34 + 19,5 + 10,5 = 64
    await game('SO Sok adat', 60, 45);            // arányosan 59,3 – várható: 45 + 9,5 + 10,5 = 65
    await game('SO Döntetlen kevés', 40, 30);     // 30 + 30 = 60
    await game('SO Döntetlen sok', 50, 35);       // 35 + 25 = 60
    await game('SO Elemzés', 20, 19, { screen: 'adat_kell', quest: true });   // 19 + 40 = 59, de nem ment át
    await game('SO Gyenge', 45, 26, { quest: true });       // 26 + 27,5 = 53,5
    await game('SO Csak PC', 60, 50, { group: 'pc' });
    await game('SO Eldöntött', 60, 52, { decision: 'erdekel' });

    const cards = orderScout(await gameCards(await listGames({ scout: 'nyitott', stage: '', limit: 300 }), true));
    expect(mine(cards)).toEqual(['Sok adat', 'Kevés adat', 'Döntetlen sok', 'Döntetlen kevés', 'Gyenge', 'Elemzés']);   // csak VR, eldöntött nélkül
    const by = (n: string) => cards.find((c) => c.name === `SO ${n}`)!;
    expect(by('Sok adat')).toMatchObject({ score: 65, scoreOf: 100 });
    expect(by('Sok adat').scout!.rank).toEqual({ expected: 65, shown: 65, known: 76 });
    expect(by('Sok adat').scoreTitle).toBeUndefined();                       // a szokásos „Publisher Score (várható pont …)” felirat
    expect(by('Elemzés').scout!.rank).toBeNull();
    expect(by('Elemzés').score).toBe(by('Elemzés').scout!.project.total);    // ott marad a Projekt-pont
    expect(by('Elemzés').scoreTitle).toMatch(/^Projekt-pont/);
  });
  it('a Projekt-pont választható rendezés: a kártya fő száma is az, így a sorrend és a szám egyezik', async () => {
    const cards = orderByProject(await gameCards(await listGames({ scout: 'atment', stage: '', limit: 300 }), true)).filter((c) => c.name.startsWith('SO '));
    expect(cards[0].name).toBe('SO Gyenge');   // csak ennek van Meta-boltja
    expect(cards.every((c) => c.score === c.scout!.project.total && /^Projekt-pont/.test(c.scoreTitle!) && !c.scout!.rank)).toBe(true);
  });
  it('a szűrőn átmentek között csak VR-játék lehet', async () => {
    expect(await q(`SELECT 1 FROM games g WHERE g.name = 'SO Csak PC' AND (${scoutWhere('atment')} OR ${scoutWhere('osszes')})`)).toHaveLength(0);
  });
  it('Ma → új talált játék: ugyanaz a sorrend, a már eldöntött a végén', async () => {
    expect(mine(await weekList('ujjatek'))).toEqual(['Sok adat', 'Kevés adat', 'Döntetlen sok', 'Döntetlen kevés', 'Gyenge', 'Eldöntött']);
  });
});
