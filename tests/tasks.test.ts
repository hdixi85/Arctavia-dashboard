import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { createTask, deleteTask, listTasks, recentlyClosed, taskById, taskCounts, taskEvents, updateTask } from '@/lib/tasks';
import { addTodo, setTodo } from '@/lib/projects';
import { apiArea, apiDenied, pageArea } from '@/lib/permissions';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

let dani = '', mark = '', reader = '';
beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  dani = (await q1<{ id: string }>(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`))!.id;
  mark = (await q1<{ id: string }>(`INSERT INTO users (email, name, password_hash, role) VALUES ('mark@test.example', 'Márk Teszt', 'x', 'csapattag') RETURNING id`))!.id;
  reader = (await q1<{ id: string }>(`INSERT INTO users (email, name, password_hash, role) VALUES ('olvaso@test.example', 'Olvasó Teszt', 'x', 'olvaso') RETURNING id`))!.id;
});
afterAll(closePool);
const ids = (l: { id: string }[]) => l.map((x) => x.id);

describe('Közös feladatkezelő (16.1)', () => {
  it('új feladat: Nekem a felelősnél, Csapat mindenkinél; naplózva', async () => {
    const id = await createTask({ title: 'Store link bekérése', reason: 'A pitchből hiányzik', ownerId: mark, priority: 'magas', kind: 'adatbekeres', due: '2099-01-10' }, dani);
    expect(ids(await listTasks('nekem', mark))).toContain(id);
    expect(ids(await listTasks('nekem', dani))).not.toContain(id);
    expect(ids(await listTasks('csapat', dani))).toContain(id);
    const t = (await taskById(id))!;
    expect(t).toMatchObject({ status: 'uj', priority: 'magas', kind: 'adatbekeres', owner_name: 'Márk Teszt', source: 'kezi', overdue: false });
    expect((await taskEvents(id)).map((e) => e.kind)).toEqual(['letrehozva']);
    expect((await taskCounts(mark)).nekem).toBe(1);
  });

  it('Elakadt: blokkolt (indokkal), lejárt, vagy nyitott feladatra vár; kész után eltűnik a listákból', async () => {
    const a = await createTask({ title: 'A', ownerId: dani }, dani);
    const b = await createTask({ title: 'B', ownerId: dani }, dani);
    const c = await createTask({ title: 'C', ownerId: dani, due: '2020-01-01' }, dani);
    await expect(updateTask(a, { status: 'blokkolt' }, dani)).rejects.toThrow(/min akadt el/);
    await updateTask(a, { status: 'blokkolt', blockedReason: 'Nincs build' }, dani);
    await updateTask(b, { dependsOn: a }, dani);
    const stuck = ids(await listTasks('elakadt', dani));
    expect(stuck).toEqual(expect.arrayContaining([a, b, c]));
    expect((await taskById(c))!.overdue).toBe(true);
    expect((await taskById(b))!.depends_open).toBe(true);
    await updateTask(a, { status: 'kesz' }, dani);
    expect((await taskById(a))!.done_at).not.toBeNull();
    expect((await taskById(a))!.blocked_reason).toBeNull();
    expect(ids(await listTasks('elakadt', dani))).not.toContain(b);      // az A kész → B már nem vár
    expect(ids(await listTasks('csapat', dani))).not.toContain(a);
    expect(ids(await recentlyClosed())).toContain(a);
    await updateTask(a, { status: 'folyamatban' }, dani);               // visszanyitás
    expect((await taskById(a))!.done_at).toBeNull();
  });

  it('minden változás a naplóba kerül; ütközés, ha közben más módosította', async () => {
    const id = await createTask({ title: 'Napló', ownerId: dani }, dani);
    const v1 = (await taskById(id))!.updated_at;
    await updateTask(id, { ownerId: mark, priority: 'alacsony', due: '2099-02-01', actualHours: 1.5, note: 'Átadva Márknak', version: v1 }, dani);
    const ev = await taskEvents(id);
    expect(ev.map((e) => e.kind)).toEqual(['letrehozva', 'prioritas', 'felelos', 'hatarido', 'ora', 'megjegyzes']);
    expect(ev.find((e) => e.kind === 'felelos')).toMatchObject({ from_value: 'Dani', to_value: 'Márk Teszt' });
    expect(ev.find((e) => e.kind === 'megjegyzes')!.note).toBe('Átadva Márknak');
    await expect(updateTask(id, { priority: 'magas', version: v1 }, mark)).rejects.toThrow(/Közben valaki módosította/);
    expect((await taskById(id))!.priority).toBe('alacsony');
    await updateTask(id, { due: '2099-02-01' }, dani);                  // ugyanaz a nap: nincs új esemény
    expect((await taskEvents(id)).length).toBe(6);
  });

  it('felelős csak aktív Admin, Csapattag vagy Tesztelő (Olvasó nem); függés saját magától és körbe tiltva', async () => {
    await expect(createTask({ title: 'X', ownerId: reader }, dani)).rejects.toThrow(/aktív Admin, Csapattag vagy Tesztelő/);
    await expect(createTask({ title: '  ' }, dani)).rejects.toThrow(/címét/);
    const a = await createTask({ title: 'A' }, dani);
    const b = await createTask({ title: 'B' }, dani);
    await expect(updateTask(a, { dependsOn: a }, dani)).rejects.toThrow(/saját magától/);
    await updateTask(b, { dependsOn: a }, dani);
    await expect(updateTask(a, { dependsOn: b }, dani)).rejects.toThrow(/Körkörös/);
  });

  it('törlés: eltűnik, naplózva', async () => {
    const id = await createTask({ title: 'Törlendő' }, dani);
    await deleteTask(id, dani);
    expect(await taskById(id)).toBeNull();
    expect((await q<{ kind: string }>(`SELECT kind FROM todo_events WHERE todo_id = $1 ORDER BY id`, [id])).map((e) => e.kind)).toEqual(['letrehozva', 'torolve']);
  });

  it('a projekt-teendők ugyanebben a listában vannak: pipa ↔ kész, a felelős neve a felhasználóhoz kötve', async () => {
    const p = (await q1<{ id: string }>(`SELECT id FROM projects WHERE deleted_at IS NULL LIMIT 1`))!.id;
    const id = await addTodo({ projectId: p, title: 'Projekt-teendő', owner: 'márk teszt', dueAt: null }, dani);
    const t = (await taskById(id))!;
    expect(t).toMatchObject({ source: 'projekt', owner_id: mark, status: 'uj' });
    expect(ids(await listTasks('nekem', mark))).toContain(id);
    await setTodo(id, { done: true }, dani);
    expect((await taskById(id))!.status).toBe('kesz');
    await setTodo(id, { done: false }, dani);
    expect((await taskById(id))!.status).toBe('uj');
    expect((await taskEvents(id)).map((e) => e.kind)).toEqual(['letrehozva', 'statusz', 'statusz']);
  });

  it('jogosultság: Admin, Csapattag ír; Olvasó csak néz; Közreműködő nem fér hozzá', () => {
    expect(apiArea('/api/tasks')).toBe('projektek');
    expect(pageArea('/feladatok')).toBe('projektek');
    expect(apiDenied({ role: 'csapattag' } as never, 'POST', '/api/tasks')).toBeNull();
    expect(apiDenied({ role: 'olvaso', tabs: ['projektek'] } as never, 'GET', '/api/tasks')).toBeNull();        // ha a Projektek fület megkapta
    expect(apiDenied({ role: 'olvaso', tabs: ['projektek'] } as never, 'POST', '/api/tasks')).not.toBeNull();
    expect(apiDenied({ role: 'olvaso', tabs: [] } as never, 'GET', '/api/tasks')).not.toBeNull();
    expect(apiDenied({ role: 'kozremukodo' } as never, 'GET', '/api/tasks')).not.toBeNull();
  });
});
