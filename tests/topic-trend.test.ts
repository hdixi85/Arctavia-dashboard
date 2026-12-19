import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q1 } from '@/lib/db';
import { createGame } from '@/lib/games';
import { topicTrend, trendKey, voiceView, type StoredResult } from '@/lib/games/review-analysis';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/** Leírás 7.1: „Különítsd el az új és visszatérő témákat” – a legutóbbi és az előző kész elemzés összevetése. */
type T = StoredResult['topics'][number];
const topic = (label: string, category: string, kind: T['kind'], per: [string, number, number][]): T =>
  ({ label, category, kind, perGame: per.map(([gameId, mentions, n]) => ({ gameId, mentions, n, reviewIds: [] })) });

describe('topicTrend (tiszta függvény)', () => {
  const prev = { topics: [
    topic('Rövid kampány', 'tartalom', 'gyengeseg', [['A', 6, 40], ['B', 2, 40]]),
    topic('Kevés pálya', 'tartalom', 'gyengeseg', [['A', 3, 40]]),          // ugyanaz a témakör + fajta → összeadódik
    topic('Összeomlás', 'stabilitas', 'hiba', [['A', 5, 40]]),
    topic('Régi téma', 'ar', 'igeny', [['C', 4, 40]]),                  // C most nincs a mintában → nem „eltűnt”
    topic('Nulla', 'zene', 'dicseret', [['A', 0, 40]]),                  // 0 említés nem számít előfordulásnak
  ] };
  const cur = { topics: [
    topic('Túl rövid', 'tartalom', 'gyengeseg', [['A', 4, 50], ['B', 0, 50]]),
    topic('Zene', 'zene', 'dicseret', [['A', 7, 50]]),
  ] };
  const t = topicTrend(cur, prev, '2026-12-01T10:00:00.000Z', ['A', 'B'])!;

  it('visszatérő: ugyanaz a témakör + fajta játékonként, az előző említések összegével; más cím is egyezik', () => {
    expect(t.marks[trendKey('A', 'tartalom', 'gyengeseg')]).toEqual({ status: 'visszatero', prevMentions: 9, prevN: 40 });
  });
  it('új: előzőleg nem (vagy 0 említéssel) szerepelt', () => {
    expect(t.marks[trendKey('A', 'zene', 'dicseret')]).toEqual({ status: 'uj', prevMentions: null, prevN: null });
  });
  it('0 említésnél nincs jelölés; eltűnt téma csak a mostani mintában is szereplő játéknál', () => {
    expect(t.marks[trendKey('B', 'tartalom', 'gyengeseg')]).toBeUndefined();
    expect(t.gone.map((g) => `${g.gameId}|${g.category}|${g.kind}`).sort()).toEqual(['A|stabilitas|hiba', 'B|tartalom|gyengeseg']);
    expect(t.gone.find((g) => g.gameId === 'A')).toMatchObject({ label: 'Összeomlás', mentions: 5, n: 40 });
  });
  it('előző elemzés nélkül nincs jelölés (nem minden téma „új”)', () => {
    expect(topicTrend(cur, null, null, ['A'])).toBeNull();
  });
});

describe('voiceView: az előző kész elemzéshez hasonlít', () => {
  beforeEach(async () => {
    await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await migrate(false);
    await seed(false);
  });
  afterAll(closePool);

  const result = (topics: T[]): StoredResult => ({ summary: 'x', topics, featureMatrix: [], better: [], worse: [], unmetNeeds: [], actions: [], droppedIds: 0 } as unknown as StoredResult);
  async function add(game: string, status: string, finished: string | null, topics: T[], sampleIds: string[]) {
    await q1(`INSERT INTO competitor_analyses (game_id, status, finished_at, sample, result) VALUES ($1, $2, $3, $4, $5)`,
      [game, status, finished, JSON.stringify({ games: sampleIds.map((gameId) => ({ gameId, name: gameId === game ? 'Saját' : 'Rivális', own: gameId === game, appId: null, reviewIds: [], n: 40, pos: 20, neg: 20, from: null, to: null, langs: {}, freeShare: null, note: null })) }),
        status === 'kesz' ? JSON.stringify(result(topics)) : null]);
  }

  it('egy elemzésnél nincs trend; kettőnél a legutóbbit a közvetlen előzőhöz méri (a hibás / régebbi nem számít)', async () => {
    const g = await createGame({ name: 'Frost Arena', origin: 'kezi' });
    await add(g, 'kesz', '2026-11-01T10:00:00Z', [topic('Régebbi', 'ar', 'igeny', [[g, 9, 40]])], [g]);
    expect((await voiceView(g)).latest!.trend).toBeNull();
    await add(g, 'kesz', '2026-11-20T10:00:00Z', [topic('Rövid', 'tartalom', 'gyengeseg', [[g, 6, 40]])], [g]);
    await add(g, 'hiba', null, [], [g]);
    await add(g, 'kesz', '2026-12-05T10:00:00Z', [topic('Túl rövid', 'tartalom', 'gyengeseg', [[g, 4, 50]]), topic('Lag', 'stabilitas', 'hiba', [[g, 3, 50]])], [g]);
    const tr = (await voiceView(g)).latest!.trend!;
    expect(tr.prevAt).toBe('2026-11-20T10:00:00.000Z');
    expect(tr.marks[trendKey(g, 'tartalom', 'gyengeseg')].status).toBe('visszatero');
    expect(tr.marks[trendKey(g, 'stabilitas', 'hiba')].status).toBe('uj');
    expect(tr.gone).toEqual([]);   // az „ar” téma a 11-01-es elemzésben volt, nem a közvetlen előzőben
  });
});
