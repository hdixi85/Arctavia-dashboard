import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { setAiMode, setAIProviderForTests } from '@/lib/ai';
import { createIngestKey, BriefIngest } from '@/lib/ingest';
import { syncInbox } from '@/lib/inbox';
import { acceptSuggestion, listSuggestions, rejectSuggestion, suggestionCount } from '@/lib/task-suggestions';
import { listTasks } from '@/lib/tasks';
import { GET as pendingGET } from '@/app/api/ingest/pending/route';
import { POST as briefPOST } from '@/app/api/ingest/briefing/route';
import { POST as tasksPOST } from '@/app/api/ingest/tasks/route';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/** 16.1 Feladat-javaslatok a levelekből (Dani, 2026-12-14: „Mehet” – jóváhagyásos mód). */
let dani: { id: string }, mark: { id: string };
const prevProvider = process.env.AI_PROVIDER;
beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  dani = (await q1<{ id: string }>(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`))!;
  mark = (await q1<{ id: string }>(`SELECT id FROM users WHERE email = 'mark.ablonczy@arctavia.games'`))!;
  process.env.AI_PROVIDER = 'anthropic'; process.env.ANTHROPIC_API_KEY = 'x';
  setAIProviderForTests(null);
  await setAiMode('kulso');
});
afterEach(async () => { process.env.AI_PROVIDER = prevProvider; delete process.env.ANTHROPIC_API_KEY; await setAiMode('api').catch(() => {}); setAIProviderForTests(null); });
afterAll(closePool);

const req = (url: string, key: string, body?: unknown) => new Request('http://x' + url, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` }, body: body ? JSON.stringify(body) : undefined });
type PT = { subject: string; providerThreadId: string; lastInboundMessageId: string | null; openTasks: string[]; messages: { body: string }[] };
type Pending = { threads: PT[]; taskSuggestions: { assignees: { name: string; role: string }[]; checks: { providerThreadId: string; lastMessageId: string; openTasks: string[] }[] } };
const pending = async (key: string): Promise<Pending> => (await pendingGET(req('/api/ingest/pending', key))).json();
const REPLY = 'Hi Mira,\n\nThank you for Lantern Drift. Could you share a playable build?\n\nBest regards,\nThe Arctavia Team';
const brief = (t: PT, tasks?: unknown[]) => ({ providerThreadId: t.providerThreadId, lastInboundMessageId: t.lastInboundMessageId, priority: 'kozepes', summary: 'Teszt összefoglaló.',
  suggestedAction: 'Válasz.', needsReply: true, waitingFor: '', reply: REPLY, replyLang: 'en', isNewGame: false, metrics: [], warnings: [], ...(tasks ? { tasks } : {}) });
const counts = async () => JSON.stringify(await q(`SELECT (SELECT count(*) FROM demo_mailbox WHERE direction = 'out') o, (SELECT count(*) FROM notifications) n, (SELECT count(*) FROM send_jobs) j`));

describe('Feladat-javaslatok a levelekből', () => {
  it('a chat javasol (felelős név szerint, határidő csak idézettel); hibás javaslat kimarad indokkal; levél és értesítés nem megy ki', async () => {
    const before = await counts();
    const { key } = await createIngestKey(dani.id, 'teszt');
    const p = await pending(key);
    expect(p.taskSuggestions.assignees.map((a) => a.name)).toEqual(['Dani', 'Márk']);
    const t = p.threads.find((x) => x.subject.startsWith('Publishing pitch: Lantern'))!;
    expect(t.openTasks).toEqual([]);
    const r = await (await briefPOST(req('/api/ingest/briefing', key, { items: [brief(t, [
      { title: 'Döntés a Lantern Drift kiadásáról', reason: 'A fejlesztő a döntésünkre vár.', kind: 'dontes_elokeszites', priority: 'magas', owner: 'Dani', due: null },
      { title: 'Build kipróbálása', reason: 'A demót meg kell nézni.', kind: 'qa', owner: 'Ismeretlen Ember' },
      { title: 'Válasz határidőre', reason: 'Kitalált határidő.', due: '2026-12-31', dueQuote: 'by December 31st please' },
    ])] }))).json();
    expect(r.results[0].ok).toBe(true);
    expect(r.results[0].tasks.added).toBe(1);
    expect(r.results[0].tasks.skipped.map((s: { reason: string }) => s.reason).join(' | ')).toMatch(/Ismeretlen felelős.*\|.*idézet/);
    const list = await listSuggestions();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ title: 'Döntés a Lantern Drift kiadásáról', owner_id: dani.id, priority: 'magas', due_on: null });
    const t2 = (await pending(key)).taskSuggestions.checks.find((c) => c.providerThreadId === t.providerThreadId);
    expect(t2).toBeUndefined();   // a briefinggel együtt átnézett → nem kell visszamenőleg
    expect(await counts()).toBe(before);
    expect(await q1(`SELECT 1 FROM todos WHERE source = 'level'`)).toBeNull();   // javaslatból magától nem lesz feladat
  });

  it('határidő szó szerinti idézettel; kitöltetlen rész tilos; legfeljebb 3 / levelezés', async () => {
    const { key } = await createIngestKey(dani.id, 'teszt');
    const t = (await pending(key)).threads.find((x) => x.subject.startsWith('Publishing pitch: Lantern'))!;
    const quote = t.messages[t.messages.length - 1].body.replace(/\s+/g, ' ').trim().slice(0, 30);
    const r = await (await briefPOST(req('/api/ingest/briefing', key, { items: [brief(t, [
      { title: 'Build átnézése', reason: 'A levél alapján.', kind: 'qa', owner: 'márk', due: '2027-01-10', dueQuote: quote },
      { title: 'Ajánlat a [partner neve] részére', reason: 'x' },
    ])] }))).json();
    expect(r.results[0].tasks.added).toBe(1);
    expect(r.results[0].tasks.skipped[0].reason).toContain('Kitöltetlen');
    expect((await listSuggestions())[0]).toMatchObject({ owner_id: mark.id, due_on: '2027-01-10' });
    const four = Array.from({ length: 4 }, (_, i) => ({ title: `Teendő ${i}` }));
    expect(BriefIngest.safeParse({ items: [brief(t, four)] }).success).toBe(false);
  });

  it('nincs ismétlés: ugyanaz nem jön újra, az elvetett sem; a meglévőt a chat látja (openTasks)', async () => {
    const { key } = await createIngestKey(dani.id, 'teszt');
    const t = (await pending(key)).threads.find((x) => x.subject.startsWith('Publishing pitch: Lantern'))!;
    const task = { title: 'Döntés a Lantern Drift kiadásáról', reason: 'Vár ránk.', kind: 'dontes_elokeszites' };
    await briefPOST(req('/api/ingest/briefing', key, { items: [brief(t, [task])] }));
    const th = (await q1<{ id: string }>(`SELECT id FROM mail_threads WHERE provider_thread_id = $1`, [t.providerThreadId]))!;
    // új levél jön → újra a chathez kerül, a meglévő javaslatot látja
    await q(`INSERT INTO demo_mailbox (provider_message_id, provider_thread_id, direction, from_addr, from_name, to_addrs, cc_addrs, subject, body_text, headers, sent_at, unread)
      VALUES ('in-new-1', $1, 'in', 'mira@brightmoth.example', 'Mira', '{info@arctavia.games}', '{}', 'Re: Publishing pitch', 'Any news on the decision?', '{}', now(), true)`, [t.providerThreadId]);
    await syncInbox();
    await q(`UPDATE mail_threads SET state = 'valaszra_var' WHERE id = $1`, [th.id]);
    const again = (await pending(key)).threads.find((x) => x.providerThreadId === t.providerThreadId)!;
    expect(again.openTasks).toEqual(['Döntés a Lantern Drift kiadásáról']);
    const r = await (await briefPOST(req('/api/ingest/briefing', key, { items: [brief(again, [{ ...task, title: 'döntés a lantern drift kiadásáról!' }])] }))).json();
    expect(r.results[0].tasks.added).toBe(0);
    expect(await suggestionCount()).toBe(1);
    await rejectSuggestion((await listSuggestions())[0].id, dani.id);
    expect(await suggestionCount()).toBe(0);
    expect((await pending(key)).threads.find((x) => x.providerThreadId === t.providerThreadId)).toBeUndefined();
    const r2 = await (await tasksPOST(req('/api/ingest/tasks', key, { checks: [{ providerThreadId: t.providerThreadId, tasks: [task] }] }))).json();
    expect(r2.results[0]).toMatchObject({ ok: true, added: 0 });   // elvetett nem jön vissza
    // újabb levélnél a chat az elvetettet is látja (hogy ne javasolja újra)
    await q(`INSERT INTO demo_mailbox (provider_message_id, provider_thread_id, direction, from_addr, from_name, to_addrs, cc_addrs, subject, body_text, headers, sent_at, unread)
      VALUES ('in-new-2', $1, 'in', 'mira@brightmoth.example', 'Mira', '{info@arctavia.games}', '{}', 'Re: Publishing pitch', 'Hello again?', '{}', now(), true)`, [t.providerThreadId]);
    await syncInbox();
    await q(`UPDATE mail_threads SET state = 'valaszra_var' WHERE id = $1`, [th.id]);
    expect((await pending(key)).threads.find((x) => x.providerThreadId === t.providerThreadId)!.openTasks).toEqual(['Döntés a Lantern Drift kiadásáról']);
  });

  it('elfogadás: feladat lesz belőle (a felelős átírható), a levelezésre mutat; kétszer nem fogadható el', async () => {
    const { key } = await createIngestKey(dani.id, 'teszt');
    const t = (await pending(key)).threads.find((x) => x.subject.startsWith('Publishing pitch: Lantern'))!;
    await briefPOST(req('/api/ingest/briefing', key, { items: [brief(t, [{ title: 'Build kipróbálása', reason: 'Megjött a demó.', kind: 'qa', owner: 'Dani' }])] }));
    const s = (await listSuggestions())[0];
    const todoId = await acceptSuggestion(s.id, dani.id, mark.id);
    const mine = await listTasks('nekem', mark.id);
    expect(mine.find((x) => x.id === todoId)).toMatchObject({ title: 'Build kipróbálása', source: 'level', kind: 'qa', owner_id: mark.id });
    const th = (await q1<{ id: string }>(`SELECT id FROM mail_threads WHERE provider_thread_id = $1`, [t.providerThreadId]))!;
    expect(mine.find((x) => x.id === todoId)!.source_ref).toBe(th.id);
    await expect(acceptSuggestion(s.id, dani.id)).rejects.toThrow();
    await expect(rejectSuggestion(s.id, dani.id)).rejects.toThrow();
    // hibás felelősnél nem lesz félkész állapot: a javaslat megmarad
    await briefPOST(req('/api/ingest/briefing', key, { items: [brief(t, [{ title: 'Másik teendő', reason: 'x' }])] }));
    const s2 = (await listSuggestions())[0];
    const olvaso = (await q1<{ id: string }>(`INSERT INTO users (email, name, password_hash, role) VALUES ('o@example.com', 'Olvasó', 'x', 'olvaso') RETURNING id`))!;
    await expect(acceptSuggestion(s2.id, dani.id, olvaso.id)).rejects.toThrow();
    expect(await suggestionCount()).toBe(1);
  });

  it('régi levelezések visszamenőleg: listán vannak, üres válasz után átnézettek; új levélnél újra', async () => {
    const { key } = await createIngestKey(dani.id, 'teszt');
    const p = await pending(key);
    // feldolgozzuk az összes szálat teendő nélkül (tasks nélkül → még nincs átnézve)
    await briefPOST(req('/api/ingest/briefing', key, { items: p.threads.slice(0, 5).map((t) => brief(t)) }));
    const checks = (await pending(key)).taskSuggestions.checks;
    expect(checks.length).toBeGreaterThan(0);
    const c = checks[0];
    const stale = await (await tasksPOST(req('/api/ingest/tasks', key, { checks: [{ providerThreadId: c.providerThreadId, lastMessageId: 'nem-ez', tasks: [] }] }))).json();
    expect(stale.results[0].ok).toBe(false);
    const ok = await (await tasksPOST(req('/api/ingest/tasks', key, { checks: [{ providerThreadId: c.providerThreadId, lastMessageId: c.lastMessageId, tasks: [] }] }))).json();
    expect(ok.results[0]).toMatchObject({ ok: true, added: 0 });
    expect((await pending(key)).taskSuggestions.checks.some((x) => x.providerThreadId === c.providerThreadId)).toBe(false);
  });

  it('a lista annyit mutat, amennyit a Ma oldal számol (50 felett is); elöl a még válaszra váró levelezésekből jövők', async () => {
    const ths = await q<{ id: string }>(`SELECT id FROM mail_threads WHERE hidden_at IS NULL ORDER BY id LIMIT 2`);
    await q(`UPDATE mail_threads SET state = 'megvalaszolva' WHERE id = $1`, [ths[0].id]);
    await q(`UPDATE mail_threads SET state = 'valaszra_var' WHERE id = $1`, [ths[1].id]);
    await q(`INSERT INTO task_suggestions (thread_id, title, norm_title, reason, kind, priority) SELECT $1, 'kész ' || i, 'kész ' || i, '', 'feladat', 'magas' FROM generate_series(1, 60) i`, [ths[0].id]);
    await q(`INSERT INTO task_suggestions (thread_id, title, norm_title, reason, kind, priority) SELECT $1, 'nyitott ' || i, 'nyitott ' || i, '', 'feladat', 'alacsony' FROM generate_series(1, 4) i`, [ths[1].id]);
    const l = await listSuggestions();
    expect(l.length).toBe(64);
    expect(l.length).toBe(await suggestionCount());
    expect(l.slice(0, 4).every((x) => x.open && x.thread_id === ths[1].id)).toBe(true);
    expect(l.slice(4).some((x) => x.open)).toBe(false);
  });
});
