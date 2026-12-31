import { afterAll, beforeEach, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { createGame } from '@/lib/games';
import { pathCounts, pathList, pathOf, stagesFor } from '@/lib/game-path';
import { PATH_STAGES, type PathStage } from '@/lib/game-path-shared';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/** A játék útja (Dani 2026-12-30): egy játék = egy szakasz, mindig látszik a következő lépés, és hogy kinél van. */
const admin = { role: 'admin' as const }, koz = { role: 'kozremukodo' as const };
let dani = '', teo = '', g = '';
beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false); await seed(false);
  dani = (await q1<{ id: string }>(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`))!.id;
  teo = (await q1<{ id: string }>(`INSERT INTO users (email, name, password_hash, role, active) VALUES ('teo@pelda.example', 'Teo', 'x', 'tesztelo', true) RETURNING id`))!.id;
  g = await createGame({ name: 'Holdfény Kapitány', origin: 'kezi', platforms: ['Quest'], vr: true });
  await q(`UPDATE games SET stage = 'uj_megkereses', scout_decision = 'erdekel' WHERE id = $1`, [g]);
});
afterAll(closePool);
const at = async (u: Parameters<typeof pathOf>[1] = admin) => { const p = await pathOf(g, u); return p && p !== 'elutasitott' ? `${p.stage}:${p.step.who}` : p; };
const test = (status: string, extra = '') => q1<{ id: string }>(`INSERT INTO qa_assignments (game_id, tester_id, assigned_by, status, due_on) VALUES ($1, $2, $3, $4, current_date + 3 ${extra}) RETURNING id`, [g, teo, dani, status]).then((r) => r!.id);
const report = (a: string) => q(`INSERT INTO qa_reports (assignment_id, game_id, tester_id, device, playtime_min, build, tested_on, confirmed, s_gameplay, s_visual, s_technical, s_vr, s_unique, s_replay, s_commercial, overall) VALUES ($1, $2, $3, 'Quest 3', 30, 'v1', current_date, true, 8, 8, 8, 8, 8, 8, 8, 'Jó')`, [a, g, teo]);

it('Érdekel → Teszt → Döntés → javítás → Projekt: mindig egy szakasz, és a lépés gazdája is követi', async () => {
  expect(await at()).toMatch(/^erdekel:/);
  const a = await test('assigned');
  expect(await at()).toBe('teszt:tesztelo');
  await q(`UPDATE qa_assignments SET due_on = current_date - 2 WHERE id = $1`, [a]);
  expect(await at()).toBe('teszt:te');                                                    // késik → rád vár
  await q(`UPDATE qa_assignments SET status = 'submitted' WHERE id = $1`, [a]); await report(a);
  expect(await at()).toBe('dontes:te');
  expect(((await pathOf(g, admin)) as { step: { text: string } }).step.text).toContain('80 / 100');
  await q(`UPDATE qa_assignments SET status = 'reviewed' WHERE id = $1`, [a]);
  await q(`INSERT INTO qa_decisions (assignment_id, choice, user_id) VALUES ($1, 'javitas', $2)`, [a, dani]);
  expect(await at()).toBe('teszt:fejleszto');
  await q(`INSERT INTO projects (name, kind, game_id, status) VALUES ('Holdfény', 'asztalon', $1, 'aktiv')`, [g]);
  expect(await at()).toMatch(/^projekt:/);
});

it('a szám = a lista minden szakaszban, és egy játék csak egy listában van', async () => {
  await test('assigned');
  const c = await pathCounts(admin), seen: string[] = [];
  for (const s of PATH_STAGES) { const l = await pathList(s, admin, 300); expect(l.length, s).toBe(c[s]); seen.push(...l.map((x) => x.id)); }
  expect(new Set(seen).size).toBe(seen.length);
  expect(seen).toContain(g);
});

it('elutasított játék egyik szakaszban sincs', async () => {
  await q(`UPDATE games SET stage = 'elutasitott' WHERE id = $1`, [g]);
  expect(await at()).toBe('elutasitott');
  for (const s of PATH_STAGES) expect((await pathList(s, admin, 300)).some((x) => x.id === g), s).toBe(false);
});

it('Közreműködő: teszt, döntés, projekt és levél nem látszik, a játék az Érdekelben marad', async () => {
  expect(stagesFor(koz)).toEqual(['uj', 'erdekel']);
  await test('assigned');
  const p = await pathOf(g, koz) as { stage: PathStage; step: { text: string; href?: string }; threadId: string | null };
  expect(p.stage).toBe('erdekel');
  expect(p.step.text).not.toMatch(/Teo|teszt/i);
  expect(p.threadId).toBeNull();
  for (const s of ['uj', 'erdekel'] as const) for (const x of await pathList(s, koz, 300)) { expect(x.threadId).toBeNull(); expect(x.step.href ?? '').not.toMatch(/levelek|teszteles|projektek|asztalon/); }
});
