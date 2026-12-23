import { afterAll, beforeEach, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { assignTasks } from '@/lib/divisions';
import { hasArea, pageArea } from '@/lib/permissions';
import { createTask, taskById, taskEvents } from '@/lib/tasks';
import { teamView } from '@/lib/team';
import { setUserActive } from '@/lib/users';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/** Csapat oldal (Dani, 2026-12-23). */
let dani: string, mark: string;
beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false); await seed(false);
  dani = (await q1<{ id: string }>(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`))!.id;
  mark = (await q1<{ id: string }>(`SELECT id FROM users WHERE email = 'mark.ablonczy@arctavia.games'`))!.id;
  await q(`UPDATE todos SET deleted_at = now()`);
});
afterAll(closePool);

it('kinek mi a feladata: ember, divízió; a kész és a kiosztatlan nem számít', async () => {
  const [a, b, c] = [await createTask({ title: 'Márké', ownerId: mark }, dani), await createTask({ title: 'Marketingé' }, dani), await createTask({ title: 'Senkié' }, dani)];
  await createTask({ title: 'Kész', ownerId: mark }, dani).then((id) => q(`UPDATE todos SET status = 'kesz' WHERE id = $1`, [id]));
  await assignTasks([{ id: b, to: 'marketing' }], dani);
  const v = await teamView();
  expect(v.members.find((m) => m.id === mark)!.tasks.map((t) => t.id)).toEqual([a]);
  expect(v.divisions.find((d) => d.division === 'marketing')!.tasks.map((t) => t.id)).toEqual([b]);
  expect(JSON.stringify(v)).not.toContain(c);
});

it('tesztelőnél jelzi, mi hiányzik; ha megvan, nem', async () => {
  const t = (await q1<{ id: string }>(`INSERT INTO users (email, name, password_hash, role) VALUES ('t@example.com', 'Teszt Elek', 'x', 'tesztelo') RETURNING id`))!.id;
  const miss = async () => (await teamView()).members.find((m) => m.id === t)!.missing;
  expect(await miss()).toEqual(['Slack-azonosító', 'tesztelőprofil']);
  await q(`UPDATE users SET slack_user_id = 'U0TESZT123' WHERE id = $1`, [t]);
  await q(`INSERT INTO qa_tester_profiles (user_id) VALUES ($1)`, [t]);
  expect(await miss()).toEqual([]);
  expect((await teamView()).members.find((m) => m.id === mark)!.missing).toEqual([]);
});

it('eltávolítás: a nyitott (elakadt is) feladat újra kiosztásra vár, a kész marad nála; saját magát nem', async () => {
  const [a, b, k] = [await createTask({ title: 'Nyitott', ownerId: mark }, dani), await createTask({ title: 'Elakadt', ownerId: mark }, dani), await createTask({ title: 'Kész', ownerId: mark }, dani)];
  await q(`UPDATE todos SET status = 'blokkolt', blocked_reason = 'x' WHERE id = $1`, [b]);
  await q(`UPDATE todos SET status = 'kesz' WHERE id = $1`, [k]);
  await setUserActive(mark, false, dani);
  for (const id of [a, b]) expect(await taskById(id)).toMatchObject({ flow: 'kiosztas', owner_id: null, blocked_reason: null });
  expect((await taskById(k))!.owner_id).toBe(mark);
  expect((await taskEvents(a)).at(-1)).toMatchObject({ kind: 'felelos', to_value: 'kiosztásra vár' });
  await expect(setUserActive(dani, false, dani)).rejects.toThrow('Saját');
});

it('csak Admin és Csapattag éri el az oldalt', () => {
  const ok = (role: 'admin' | 'csapattag' | 'kozremukodo' | 'olvaso' | 'tesztelo') => hasArea({ role, tabs: ['projektek', 'jatekok', 'kreatorok'] }, pageArea('/csapat')!);
  expect([ok('admin'), ok('csapattag'), ok('kozremukodo'), ok('olvaso'), ok('tesztelo')]).toEqual([true, true, false, false, false]);
});
