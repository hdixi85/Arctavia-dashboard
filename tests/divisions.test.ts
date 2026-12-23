import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { assignTasks, divisionTasksOpen, divisionTasksPending, ingestDivisionTasks, promoteSuggestions } from '@/lib/divisions';
import { suggestDivision } from '@/lib/division-util';
import { createIngestKey } from '@/lib/ingest';
import { setStop } from '@/lib/stops';
import { storeTaskSuggestions } from '@/lib/task-suggestions';
import { createTask, flowCounts, listFlow, maskMailTask, taskById, taskEvents, updateTask } from '@/lib/tasks';
import { clearWebVerifyCache, setWebVerifyForTests } from '@/lib/web-verify';
import { GET, POST } from '@/app/api/ingest/division-tasks/route';
import { GET as pendingGET } from '@/app/api/ingest/pending/route';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/** Feladatok kiosztása a divízióknak (Dani, 2026-12-22). */
let dani: string, mark: string, key: string, keyId: string, th: string;
beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false); await seed(false);
  dani = (await q1<{ id: string }>(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`))!.id;
  mark = (await q1<{ id: string }>(`SELECT id FROM users WHERE email = 'mark.ablonczy@arctavia.games'`))!.id;
  key = (await createIngestKey(dani, 'teszt')).key;
  keyId = (await q1<{ id: string }>(`SELECT id FROM ingest_keys LIMIT 1`))!.id;
  th = (await q1<{ id: string }>(`SELECT id FROM mail_threads WHERE hidden_at IS NULL AND NOT internal ORDER BY last_message_at DESC LIMIT 1`))!.id;
  await q(`UPDATE mail_threads SET state = 'valaszra_var' WHERE id = $1`, [th]);
  await q(`UPDATE todos SET deleted_at = now()`);   // a mintaadat teendői nem zavarnak a számlálásban
});
afterAll(async () => { setWebVerifyForTests(null); await closePool(); });

const RESULT = 'Összefoglaló: a fejlesztő buildet küldött, hiányzik a megjelenési terv.';
const mk = (o: Partial<Parameters<typeof createTask>[0]> = {}) => createTask({ title: 'Adatok összegyűjtése', kind: 'feladat', ...o }, dani);
const run = async (id: string) => (await q1<{ r: string }>(`SELECT division_run AS r FROM todos WHERE id = $1`, [id]))!.r;
const send = async (id: string, o: Record<string, unknown> = {}, r?: string) =>
  (await ingestDivisionTasks({ items: [{ taskId: id, run: r ?? await run(id), outcome: 'kesz', result: RESULT, sources: [], ...o }] } as never, keyId)).results[0];
const out = async () => JSON.stringify(await q(`SELECT (SELECT count(*) FROM demo_mailbox WHERE direction = 'out') o, (SELECT count(*) FROM send_jobs) j, (SELECT count(*) FROM drafts) d`));

describe('1. Bekerül', () => {
  it('megválaszolatlan levél javaslatából magától feladat lesz (kiosztásra vár, divízió-javaslattal); a megválaszoltból és az elrejtettből nem; kétszer sem', async () => {
    const other = (await q1<{ id: string }>(`SELECT id FROM mail_threads WHERE id <> $1 AND hidden_at IS NULL LIMIT 1`, [th]))!.id;
    await q(`UPDATE mail_threads SET state = 'megvalaszolva' WHERE id = $1`, [other]);
    await storeTaskSuggestions(th, [{ title: 'Creatorok keresése', reason: 'A partner kérte.', kind: 'feladat', priority: 'magas', division: 'marketing', divisionWhy: 'Creatorokról szól.' }]);
    await storeTaskSuggestions(other, [{ title: 'Régi teendő', reason: '', kind: 'feladat', priority: 'kozepes' }]);
    expect(await promoteSuggestions()).toBe(1);
    expect(await promoteSuggestions()).toBe(0);
    const [t, ...rest] = await listFlow('kiosztas', dani);
    expect(rest).toEqual([]);
    expect(t).toMatchObject({ title: 'Creatorok keresése', flow: 'kiosztas', source: 'level', source_ref: th, division_hint: 'marketing', division_why: 'Creatorokról szól.', owner_id: null, mail_open: true });
    expect(await q1(`SELECT status, todo_id FROM task_suggestions WHERE title = 'Creatorok keresése'`)).toMatchObject({ status: 'elfogadva', todo_id: t.id });
    expect((await q1<{ s: string }>(`SELECT status AS s FROM task_suggestions WHERE title = 'Régi teendő'`))!.s).toBe('javaslat');
  });
  it('a háttérfolyamatok vészleállítása alatt nem lesz új feladat', async () => {
    await storeTaskSuggestions(th, [{ title: 'Teendő', reason: '', kind: 'feladat', priority: 'kozepes' }]);
    await setStop('workers', true, { id: dani, role: 'admin' }, 'teszt');
    expect(await promoteSuggestions()).toBe(0);
    await setStop('workers', false, { id: dani, role: 'admin' }, '');
    expect(await promoteSuggestions()).toBe(1);
  });
  it('divízió-javaslat a Claude nélkül is van', () => {
    const s = (title: string, kind = 'feladat', source = 'level') => suggestDivision({ title, kind, source }).division;
    expect(s('Creator-lista összeállítása')).toBe('marketing');
    expect(s('Hiányzó adatok bekérése', 'adatbekeres')).toBe('levelezes');
    expect(s('Build kipróbálása', 'qa')).toBe('projektek');
    expect(s('Üzleti kérdés', 'dontes_elokeszites')).toBe('projektek');
    expect(s('Valami más')).toBe('levelezes');
  });
});

describe('2. Kiosztás', () => {
  it('divíziónak, embernek, vissza; a számlálók és a nézetek egyeznek', async () => {
    const [a, b, c] = [await mk(), await mk({ title: 'Második' }), await mk({ title: 'Harmadik' })];
    expect(await flowCounts()).toMatchObject({ kiosztas: 3, divizio: 0, ember: 0 });
    expect((await assignTasks([{ id: a, to: 'levelezes' }, { id: b, to: mark }, { id: c, to: 'marketing' }], dani)).every((r) => r.ok)).toBe(true);
    expect(await flowCounts()).toMatchObject({ kiosztas: 0, divizio: 2, ember: 1 });
    for (const f of ['kiosztas', 'divizio', 'ember', 'kesz'] as const) expect((await listFlow(f, dani)).length).toBe((await flowCounts())[f]);
    expect((await assignTasks([{ id: a, to: 'levelezes' }], dani))[0].ok).toBe(false);
    expect((await assignTasks([{ id: c, to: 'vissza' }], dani))[0].ok).toBe(true);
    expect((await assignTasks([{ id: c, to: 'vissza' }], dani))[0].ok).toBe(false);
    expect((await taskById(c))!).toMatchObject({ flow: 'kiosztas', division: null });
  });
  it('ha közben ember kapja, a divízió már nem írhatja felül', async () => {
    const a = await mk(); await assignTasks([{ id: a, to: 'projektek' }], dani);
    const r = await run(a);
    await updateTask(a, { ownerId: dani }, dani);
    expect(await divisionTasksOpen()).toBe(0);
    expect((await send(a, {}, r)).ok).toBe(false);
    expect((await taskById(a))!.flow).toBe('ember');
  });
  it('másik nyitott feladatra váró feladatot a divízió még nem kap meg', async () => {
    const [a, b] = [await mk(), await mk({ title: 'Előfeltétel' })];
    await assignTasks([{ id: a, to: 'projektek' }], dani);
    await updateTask(a, { dependsOn: b }, dani);
    expect(await divisionTasksOpen()).toBe(0);
    await updateTask(b, { status: 'kesz' }, dani);
    expect(await divisionTasksOpen()).toBe(1);
  });
});

describe('3. Eredmény → rögtön kész', () => {
  it('kész, az eredménnyel; levél, tervezet, küldés nem keletkezik; a pending jelzi; végpont csak kulccsal', async () => {
    const a = await mk({ source: 'level', sourceRef: th }); await assignTasks([{ id: a, to: 'levelezes', note: 'Csak a lényeget.' }], dani);
    const before = await out();
    const h = { authorization: `Bearer ${key}`, 'content-type': 'application/json' };
    expect((await GET(new Request('http://x/api/ingest/division-tasks'))).status).toBe(401);
    const p = await (await pendingGET(new Request('http://x/api/ingest/pending', { headers: h }))).json();
    expect(p.divisionTasks).toMatchObject({ open: 1, submit: '/api/ingest/division-tasks' });
    const g = await (await GET(new Request('http://x/api/ingest/division-tasks', { headers: h }))).json();
    expect(g.tasks[0]).toMatchObject({ taskId: a, division: 'levelezes', notes: ['Csak a lényeget.'] });
    expect(g.tasks[0].thread.messages.length).toBeGreaterThan(0);
    const res = await (await POST(new Request('http://x/api/ingest/division-tasks', { method: 'POST', headers: h, body: JSON.stringify({ items: [{ taskId: a, run: g.tasks[0].run, outcome: 'kesz', result: RESULT }] }) }))).json();
    expect(res.results[0]).toMatchObject({ ok: true });
    expect((await taskById(a))!).toMatchObject({ flow: 'kesz', status: 'kesz', result: RESULT, division: 'levelezes' });
    expect((await taskById(a))!.done_at).not.toBeNull();
    expect(await out()).toBe(before);
    expect((await send(a)).ok).toBe(false);   // kétszer nem
  });
  it('kitalált szám, kitöltetlen rész, „elküldtem” állítás nem megy át; három visszautasítás után emberhez kerül', async () => {
    const a = await mk(); await assignTasks([{ id: a, to: 'projektek' }], dani);
    expect((await send(a, { result: 'A játékból eddig 48213 darab fogyott el a piacon.' })).reason).toContain('48213');
    expect((await send(a, { result: 'Elküldtem a levelet a partnernek, minden rendben.' })).reason).toContain('nem küld');
    expect((await taskById(a))!.flow).toBe('divizio');
    const r3 = await send(a, { result: 'Ajánlat a [partner neve] részére elkészítve.' });
    expect(r3).toMatchObject({ ok: false, toHuman: true });
    expect((await taskById(a))!).toMatchObject({ flow: 'ember', status: 'blokkolt', owner_id: dani });
  });
  it('webes szám csak a lekért oldalon megtalált idézettel; a nem igazolt forrás kimarad', async () => {
    clearWebVerifyCache();
    setWebVerifyForTests(async () => new Response('<p>The market grew to 48213 units last year.</p>', { headers: { 'content-type': 'text/html' } }), async () => ['93.184.216.34']);
    const a = await mk(); await assignTasks([{ id: a, to: 'projektek' }], dani);
    const good = { url: 'https://example.com/a', quote: 'grew to 48213 units' }, bad = { url: 'https://example.com/a', quote: 'grew to 999999 units' };
    expect((await send(a, { result: 'A piac mérete elérte a 999999 darabot.', sources: [bad] })).ok).toBe(false);
    expect(await send(a, { result: 'A piac mérete 48213 darab volt tavaly.', sources: [good, bad] })).toMatchObject({ ok: true, droppedSources: 1 });
    expect((await taskById(a))!.result_sources).toEqual([good]);
  });
});

describe('4. Elakadás → ember', () => {
  it('a kiosztóhoz kerül okkal, teendővel és az előkészített résszel; betöltésenként egy értesítés', async () => {
    const [a, b] = [await mk({ title: 'Szerződés átnézése' }), await mk({ title: 'Poszt kitétele' })];
    await assignTasks([{ id: a, to: 'levelezes' }, { id: b, to: 'marketing' }], mark);
    const it1 = async (id: string) => ({ taskId: id, run: await run(id), outcome: 'elakadt' as const, result: 'Előkészítve: a nyitott pontok listája.', stuckReason: 'Aláírás kell hozzá.', todo: 'Nézd át, és döntsd el.', sources: [] });
    expect((await send(a, { outcome: 'elakadt', result: '' })).reason).toContain('stuckReason');
    const n0 = (await q(`SELECT 1 FROM notifications`)).length;
    const r = await ingestDivisionTasks({ items: [await it1(a), await it1(b)] }, keyId);
    expect(r.results.every((x) => x.ok)).toBe(true);
    const t = (await taskById(a))!;
    expect(t).toMatchObject({ flow: 'ember', owner_id: mark, division: 'levelezes', result: 'Előkészítve: a nyitott pontok listája.' });
    expect(t.blocked_reason).toBe('Aláírás kell hozzá. Teendő: Nézd át, és döntsd el.');
    expect((await q(`SELECT 1 FROM notifications`)).length).toBe(n0 + 1);
    // újra kiosztható, a korábbi eredményt és a megjegyzést a divízió megkapja
    await assignTasks([{ id: a, to: 'projektek', note: 'Az árakat hagyd ki.' }], dani);
    const p = (await divisionTasksPending()).tasks.find((x) => x.taskId === a)!;
    expect(p).toMatchObject({ division: 'projektek', previousResult: 'Előkészítve: a nyitott pontok listája.', notes: ['Az árakat hagyd ki.'] });
  });
  it('ha a kiosztó már nem aktív, az adminhoz kerül', async () => {
    const a = await mk(); await assignTasks([{ id: a, to: 'levelezes' }], mark);
    await q(`UPDATE users SET active = false WHERE id = $1`, [mark]);
    await send(a, { outcome: 'elakadt', stuckReason: 'Hiányzik egy adat.', todo: 'Kérd be az adatot.' });
    expect((await taskById(a))!.owner_id).toBe(dani);
  });
  it('játék kipróbálását és végső döntést a divízió nem zárhat le', async () => {
    const a = await mk({ title: 'Build kipróbálása', kind: 'qa' }), b = await mk({ title: 'Pénzügyi kérdés – te döntesz', kind: 'dontes_elokeszites' });
    await assignTasks([{ id: a, to: 'projektek' }, { id: b, to: 'projektek' }], dani);
    expect((await send(a)).reason).toContain('csak ember');
    expect((await send(b)).reason).toContain('csak ember');
  });
});

describe('Adatvédelem', () => {
  it('levélből jött feladatnál levél-jog nélkül az eredmény és az elakadás oka sem látszik, a naplóban sincs', async () => {
    const a = await mk({ source: 'level', sourceRef: th }); await assignTasks([{ id: a, to: 'levelezes' }], dani);
    await send(a, { outcome: 'elakadt', result: 'Titkos részlet a levélből.', stuckReason: 'Bizalmas ok a levélből.', todo: 'Döntsd el.' });
    const m = maskMailTask((await taskById(a))!, false);
    expect(JSON.stringify(m)).not.toMatch(/Titkos részlet|Bizalmas ok/);
    expect(JSON.stringify(await taskEvents(a))).not.toMatch(/Titkos részlet|Bizalmas ok/);
  });
  it('a Social Inbox szövege nem megy át a Claude-nak, csak a cím', async () => {
    const a = await mk({ title: 'Kommentek átnézése', reason: 'Egy felhasználó kommentje', source: 'social' }); await assignTasks([{ id: a, to: 'marketing' }], dani);
    const p = (await divisionTasksPending()).tasks.find((x) => x.taskId === a)!;
    expect(p).toMatchObject({ title: 'Kommentek átnézése', reason: '' });
  });
});
