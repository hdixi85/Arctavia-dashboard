import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { assignTasks } from '@/lib/divisions';
import { apiDenied, pageArea, hasArea } from '@/lib/permissions';
import { assignees, createTask, deleteTask, taskById, taskPeople, updateTask } from '@/lib/tasks';
import { testerAct, testerTasks } from '@/lib/tester-tasks';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/** Dani 2026-12-28: a Tesztelő is kaphat sima feladatot, a saját Tesztelés oldalán látja, a levelek tartalma nélkül. Kitalált nevek és szövegek. */
let dani = '', teo = '', masik = '', olvaso = '';
const user = async (email: string, name: string, role: string) => (await q1<{ id: string }>(`INSERT INTO users (email, name, password_hash, role) VALUES ($1, $2, 'x', $3) RETURNING id`, [email, name, role]))!.id;
const notes = (id: string) => q<{ title: string; body: string; url: string }>(`SELECT title, body, url FROM notifications WHERE user_id = $1 ORDER BY created_at, id`, [id]);
const one = async (id: string, who = teo) => (await testerTasks(who)).find((t) => t.id === id);
const act = async (id: string, action: 'kesz' | 'elakadt' | 'megjegyzes', note = '', who = { id: teo, name: 'Teo Tesztelő' }) =>
  testerAct(id, { action, note, version: new Date((await taskById(id))!.updated_at).toISOString() }, who);
const TITOK = 'A partner 40 ezres előleget kér';

beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  dani = (await q1<{ id: string }>(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`))!.id;
  teo = await user('teo@test.example', 'Teo Tesztelő', 'tesztelo');
  masik = await user('masik@test.example', 'Másik Tesztelő', 'tesztelo');
  olvaso = await user('olvaso@test.example', 'Olvasó Teszt', 'olvaso');
});
afterAll(closePool);

describe('A Tesztelő sima feladatai', () => {
  it('választható a kiosztásnál; levélhez, divízióhoz tartozó felelős továbbra sem lehet; Olvasó és kikapcsolt Tesztelő nem kaphat', async () => {
    expect((await taskPeople()).filter((p) => p.role === 'tesztelo').map((p) => p.id).sort()).toEqual([teo, masik].sort());
    expect((await assignees()).some((p) => p.role === 'tesztelo')).toBe(false);
    await expect(createTask({ title: 'X', ownerId: olvaso }, dani)).rejects.toThrow(/Tesztelő kaphat/);
    await q(`UPDATE users SET active = false WHERE id = $1`, [masik]);
    await expect(createTask({ title: 'X', ownerId: masik }, dani)).rejects.toThrow(/Tesztelő kaphat/);
  });

  it('kézzel írt feladat: a részletek is látszanak, értesítést kap; más tesztelőét nem látja', async () => {
    const id = await createTask({ title: 'Quest feltöltése', reason: 'Legyen kész a holnapi tesztre.', ownerId: teo, due: '2099-01-10', priority: 'magas' }, dani);
    const other = await createTask({ title: 'Másé', ownerId: masik }, dani);
    expect(await one(id)).toMatchObject({ title: 'Quest feltöltése', details: 'Legyen kész a holnapi tesztre.', priority: 'magas', done: false, overdue: false, stuck: null, notes: [] });
    expect(await one(other)).toBeUndefined();
    expect(await notes(teo)).toEqual([{ title: 'Új feladatod van', body: 'Quest feltöltése', url: '/teszteles#feladataim' }]);
    await createTask({ title: 'Danié', ownerId: dani }, dani);
    expect(await notes(dani)).toEqual([]);                        // Admin / Csapattag kiosztásról továbbra sem kap értesítést
  });

  it('félretett feladat a Tesztelőnél sem teendő; visszavéve újra látja, a félretétel naplósora nélkül; félretétel után neki adott feladatot lát', async () => {
    const id = await createTask({ title: 'Új build kipróbálása', source: 'level', sourceRef: '11111111-1111-4111-8111-111111111111', ownerId: teo }, dani);
    expect(await one(id)).toBeDefined();
    await updateTask(id, { parked: true }, dani);
    expect(await one(id)).toBeUndefined();
    await updateTask(id, { parked: false }, dani);
    expect((await one(id))!.notes).toEqual([]);
    await updateTask(id, { ownerId: null, parked: true }, dani);
    await updateTask(id, { ownerId: teo }, dani);
    expect(await one(id)).toBeDefined();
    expect((await notes(teo)).map((n) => n.title)).toEqual(['Új feladatod van', 'Új feladatod van']);
  });

  it('levélből jött, elakadt feladat: az indoklás, a divízió eredménye, az elakadás oka és a korábbi megjegyzés nem látszik – csak a kiosztó neki írt üzenete', async () => {
    const id = await createTask({ title: 'Kapott kód kipróbálása: ABCD1-EFGH2-JKLM3', reason: TITOK, source: 'level', sourceRef: '11111111-1111-4111-8111-111111111111' }, dani);
    await updateTask(id, { note: `Belső: ${TITOK}` }, dani);
    await q(`UPDATE todos SET status = 'blokkolt', blocked_reason = $2, result = $2, division = 'levelezes', result_at = now() WHERE id = $1`, [id, TITOK]);
    expect((await assignTasks([{ id, to: teo, note: 'Indítsd el, és írd meg, működik-e.' }], dani))[0].ok).toBe(true);
    const t = (await one(id))!;
    expect(JSON.stringify(t)).not.toContain('előleget');
    expect(JSON.stringify(t)).not.toContain('EFGH2');
    expect(t).toMatchObject({ details: '', stuck: null });
    expect(t.notes.map((n) => [n.text, n.mine])).toEqual([['Indítsd el, és írd meg, működik-e.', false]]);
    const n = await notes(teo);
    expect(n).toHaveLength(1);
    expect(JSON.stringify(n)).not.toMatch(/előleget|EFGH2/);
  });

  it('nem levélből, de nem is kézzel készült feladat (pl. projekt) indoklása sem látszik', async () => {
    const id = await createTask({ title: 'Projektfeladat', reason: TITOK, source: 'hang', ownerId: teo }, dani);
    expect((await one(id))!.details).toBe('');
  });

  it('több feladat egyszerre: egyetlen értesítés', async () => {
    const a = await createTask({ title: 'Első' }, dani), b = await createTask({ title: 'Második' }, dani);
    await assignTasks([{ id: a, to: teo }, { id: b, to: teo }], dani);
    expect((await notes(teo)).map((n) => [n.title, n.body])).toEqual([['2 új feladatod van', 'Első · Második']]);
  });

  it('Kész: a feladat lezárul, a kiosztó értesítést kap; 7 napig még látszik', async () => {
    const id = await createTask({ title: 'Kész lesz', ownerId: teo }, dani);
    await act(id, 'kesz', 'Rendben működik.');
    expect((await taskById(id))!.status).toBe('kesz');
    expect((await one(id))!.done).toBe(true);
    expect(await notes(dani)).toEqual([{ title: 'Teo Tesztelő kész a feladattal', body: 'Kész lesz – Rendben működik.', url: '/feladatok?n=kesz' }]);
    await expect(act(id, 'elakadt', 'mégsem')).rejects.toThrow(/lezárták/);
    // újra kiosztva: újra nála van, és szólunk neki
    await assignTasks([{ id, to: teo, note: 'Próbáld ki újra.' }], dani);
    expect((await one(id))!.done).toBe(false);
    expect((await notes(teo)).map((n) => n.title)).toEqual(['Új feladatod van', 'Új feladatod van']);
    await q(`UPDATE todos SET status = 'kesz', done_at = now() - interval '8 days' WHERE id = $1`, [id]);
    expect(await one(id)).toBeUndefined();
  });

  it('Elakadtam: csak okkal; a saját oka látszik nála, másnál feltett ok nem; a válaszról értesítést kap', async () => {
    const id = await createTask({ title: 'Elakad', ownerId: teo }, dani);
    await expect(act(id, 'elakadt', '  ')).rejects.toThrow(/min akadtál el/);
    await act(id, 'elakadt', 'Nincs hozzá kábel.');
    expect((await one(id))!.stuck).toBe('Nincs hozzá kábel.');
    expect((await notes(dani))[0]).toMatchObject({ title: 'Teo Tesztelő elakadt egy feladattal', url: '/feladatok?n=ember' });
    await updateTask(id, { note: 'Holnap hozok.' }, dani);
    expect((await notes(teo)).at(-1)).toMatchObject({ title: 'Új megjegyzés egy feladatodnál' });
    expect((await one(id))!.notes.map((n) => n.text)).toEqual(['Holnap hozok.']);
    // közben Danihoz kerül, ő is elakad vele, majd visszaadja: az ő oka nem látszik
    await updateTask(id, { ownerId: dani }, dani);
    await updateTask(id, { blockedReason: TITOK }, dani);
    await updateTask(id, { ownerId: teo }, dani);
    expect(await one(id)).toMatchObject({ stuck: null, notes: [] });
  });

  it('más feladatához, törölthöz, elavult nézetből nem nyúlhat', async () => {
    const id = await createTask({ title: 'Teóé', ownerId: teo }, dani);
    await expect(act(id, 'kesz', '', { id: masik, name: 'Másik' })).rejects.toThrow(/nincs nálad/);
    const old = new Date((await taskById(id))!.updated_at).toISOString();
    await q(`UPDATE todos SET updated_at = now() + interval '1 second' WHERE id = $1`, [id]);
    await expect(testerAct(id, { action: 'kesz', note: '', version: old }, { id: teo, name: 'Teo' })).rejects.toThrow(/Közben valaki módosította/);
    await deleteTask(id, dani);
    expect(await one(id)).toBeUndefined();
    await expect(testerAct(id, { action: 'kesz', note: '', version: old }, { id: teo, name: 'Teo' })).rejects.toThrow(/nincs nálad/);
  });

  it('jogosultság: a Feladatok oldal és a /api/tasks a Tesztelőnek továbbra is zárva, csak a saját végpontja nyitott', () => {
    const t = { role: 'tesztelo' as const };
    expect(apiDenied(t, 'GET', '/api/tasks')).not.toBeNull();
    expect(apiDenied(t, 'PUT', '/api/tasks/x')).not.toBeNull();
    expect(apiDenied(t, 'POST', '/api/tasks/assign')).not.toBeNull();
    expect(hasArea(t, pageArea('/feladatok')!)).toBe(false);
    expect(apiDenied(t, 'POST', '/api/qa/tasks/x')).toBeNull();
    expect(apiDenied({ role: 'olvaso', tabs: ['projektek'] }, 'POST', '/api/qa/tasks/x')).not.toBeNull();
  });
});
