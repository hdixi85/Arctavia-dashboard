import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { threadAction } from '@/lib/inbox';
import { addTodo, convertToRunning, createProject, deskList, dueToday, getProject, listProjects, moveRank, restoreProject, saveFinance, setTodo, trashProject, updateProject } from '@/lib/projects';
import { createReminder, fireDueReminders, notificationsFor, updateReminder } from '@/lib/reminders';
import { setPushSenderForTests } from '@/lib/push';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

let userId = '';
const pid = async (name: string) => (await q1<{ id: string }>('SELECT id FROM projects WHERE name = $1', [name]))!.id;

beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  userId = (await q1<{ id: string }>(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`))!.id;
});
afterAll(closePool);

describe('futó projektek', () => {
  it('döntéshozó, határidő, labda látszik; lejárt szűrő', async () => {
    const list = await listProjects('futo', 'aktiv');
    const h = list.find((p) => p.name === 'Hollow Keep VR')!;
    expect(h.external_decider).toContain('Sam Ortiz');
    expect(h.ball).toBe('naluk');
    expect(h.next_decision_title).toBe('Megjelenési dátum jóváhagyása');
    expect(h.overdue_decisions).toBe(1);
    expect((await listProjects('futo', 'lejart')).map((p) => p.name)).toContain('Hollow Keep VR');
    expect((await listProjects('futo', 'nalunk')).map((p) => p.name)).toEqual(['Nordlight Racers']);
    const due = await dueToday();
    expect(due.decisions.map((d) => d.title)).toContain('Megjelenési dátum jóváhagyása');
    expect(due.overdueTodos).toBe(1);
  });

  it('módosítás idővonal-eseményt ír', async () => {
    const id = await pid('Nordlight Racers');
    await updateProject(id, { ball: 'naluk', external_decider: 'Lena Varga' }, userId);
    const d = (await getProject(id))!;
    expect(d.project.ball).toBe('naluk');
    expect(d.events.some((e) => e.kind === 'allapot' && e.text.includes('Partnernél'))).toBe(true);
  });

  it('kukába tett projekt visszaállítható, levélkapcsolat megmarad, emlékeztető leáll', async () => {
    const id = await pid('Hollow Keep VR');
    const linked = await q('SELECT id FROM mail_threads WHERE project_id = $1', [id]);
    expect(linked.length).toBeGreaterThan(0);
    await trashProject(id, userId);
    expect((await listProjects('futo', 'aktiv')).some((p) => p.id === id)).toBe(false);
    expect((await listProjects('futo', 'kuka')).some((p) => p.id === id)).toBe(true);
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM reminders WHERE target_id = $1 AND status = 'aktiv'`, [id]))!.n).toBe(0);
    await restoreProject(id, userId);
    expect((await listProjects('futo', 'aktiv')).some((p) => p.id === id)).toBe(true);
    expect((await q('SELECT id FROM mail_threads WHERE project_id = $1', [id])).length).toBe(linked.length);
    const ev = (await getProject(id))!.events.map((e) => e.kind);
    expect(ev).toEqual(expect.arrayContaining(['torolve', 'visszaallitva']));
  });

  it('új projekt levélből: a szál hozzákapcsolódik, az idővonalon látszik', async () => {
    const t = (await q1<{ id: string }>(`SELECT id FROM mail_threads WHERE project_id IS NULL AND subject ILIKE '%Lantern Drift%'`))!;
    const id = await createProject('futo', { name: 'Lantern Drift kiadás', ball: 'nalunk' }, userId, { fromThreadId: t.id });
    expect((await q1<{ project_id: string }>('SELECT project_id FROM mail_threads WHERE id = $1', [t.id]))!.project_id).toBe(id);
    expect((await getProject(id))!.events.some((e) => e.kind === 'level')).toBe(true);
  });

  it('kézi levélkapcsolás projekt-eseményt ír', async () => {
    const id = await pid('Nordlight Racers');
    const t = (await q1<{ id: string }>(`SELECT id FROM mail_threads WHERE project_id IS NULL LIMIT 1`))!;
    await threadAction(t.id, { type: 'link', projectId: id }, userId);
    expect((await getProject(id))!.events.some((e) => e.kind === 'level')).toBe(true);
  });
});

describe('emlékeztetők', () => {
  it('esedékes emlékeztető értesítést ad, ismétlődő továbblép, párhuzamos futás nem duplikál', async () => {
    const pushed: unknown[] = [];
    setPushSenderForTests(async (_s, payload) => { pushed.push(payload); });
    await q(`DELETE FROM reminders`);   // a demó-adat 23:00-s emlékeztetője 23 óra után esedékes lenne – a teszt csak a saját emlékeztetőit nézi
    const id = await pid('Nordlight Racers');
    const past = new Date(Date.now() - 60_000).toISOString();
    const r1 = await createReminder({ targetType: 'project', targetId: id, title: 'Teszt egyszeri', nextAt: past, recurrence: 'egyszeri' }, userId);
    const r2 = await createReminder({ targetType: 'project', targetId: id, title: 'Teszt napi', nextAt: past, recurrence: 'naponta' }, userId);
    const [a, b] = await Promise.all([fireDueReminders(), fireDueReminders()]);
    expect(a.fired + b.fired).toBe(2);                                         // SKIP LOCKED: egyszer lő
    const n = await notificationsFor(userId);
    expect(n.filter((x) => x.title.startsWith('Teszt')).length).toBe(2);
    expect((await q1<{ status: string }>('SELECT status FROM reminders WHERE id = $1', [r1]))!.status).toBe('lefutott');
    const nx = await q1<{ status: string; next_at: string }>('SELECT status, next_at FROM reminders WHERE id = $1', [r2]);
    expect(nx!.status).toBe('aktiv');
    expect(new Date(nx!.next_at).getTime()).toBeGreaterThan(Date.now());
    expect((await fireDueReminders()).fired).toBe(0);
    setPushSenderForTests(null);
  });

  it('halasztás és törlés; törölt teendő emlékeztetője leáll', async () => {
    await q(`DELETE FROM reminders`);   // lásd fent: a demó-emlékeztető időfüggő
    const id = await pid('Nordlight Racers');
    const t = await addTodo({ projectId: id, title: 'X', owner: '', dueAt: null }, userId);
    const r = await createReminder({ targetType: 'todo', targetId: t, title: 'Teendő emlékeztető', nextAt: new Date(Date.now() - 1000).toISOString(), recurrence: 'egyszeri' }, userId);
    await updateReminder(r, { nextAt: new Date(Date.now() + 864e5).toISOString() }, userId);
    expect((await fireDueReminders()).fired).toBe(0);
    await setTodo(t, { deleted: true }, userId);
    expect((await q1<{ status: string }>('SELECT status FROM reminders WHERE id = $1', [r]))!.status).toBe('torolve');
    await expect(createReminder({ targetType: 'project', targetId: id, title: '', nextAt: 'nem dátum', recurrence: 'egyszeri' }, userId)).rejects.toThrow();
  });
});

describe('Asztalon', () => {
  it('rangsor, pénzügyi verzió, ütközés, kézi sorrend, átalakítás', async () => {
    const list = await deskList('aktiv');
    expect(list.map((x) => x.name)[0]).toBe('Skyline Couriers');
    const sky = list[0];
    expect(sky.finance!.risk.level).toBe('rendben');
    expect(Math.round(sky.finance!.scenarios.alap!.marginHuf)).toBe(10_862_286);
    expect(list.find((x) => x.name === 'Lantern Drift')!.stale).toBe(true);

    // pénzügyi mentés: optimista zár
    const v = sky.financeVersion!;
    const inputs = { ...(await getProject(sky.id))!.finance!.inputs, guaranteedFeeHuf: 1_000_000 };
    expect(await saveFinance(sky.id, inputs, userId, v)).toBe(v + 1);
    await expect(saveFinance(sky.id, inputs, userId, v)).rejects.toThrow();
    const after = (await deskList('aktiv')).find((x) => x.id === sky.id)!;
    expect(after.finance!.risk.level).toBe('kockazatos');                       // garantált díj a minimum alatt
    expect(after.finance!.risk.reasons.join(' ')).toContain('minimum ügynöki díj');

    // kézi sorrend a látott listából
    const order = (await deskList('aktiv')).map((x) => x.id);
    await moveRank(order[1], 'fel', userId, order);
    expect((await deskList('aktiv'))[0].id).toBe(order[1]);
    await expect(moveRank(order[1], 'fel', userId, order.slice(1))).rejects.toThrow();

    await convertToRunning(sky.id, userId);
    expect((await listProjects('futo', 'aktiv')).some((p) => p.id === sky.id)).toBe(true);
    expect((await getProject(sky.id))!.finance).not.toBeNull();                // elemzés megmarad
  });
});
