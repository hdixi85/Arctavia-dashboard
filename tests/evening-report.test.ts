import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { setAiMode, setAIProviderForTests } from '@/lib/ai';
import { setPushSenderForTests } from '@/lib/push';
import { kpiList, kpis } from '@/lib/overview';
import { execSummary } from '@/lib/exec-summary';
import { buildEveningReport, eveningReportTick, headlineOf, recentEveningReports, tomorrowWindow } from '@/lib/evening-report';
import { fromBudapest } from '@/lib/tz';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/**
 * Esti napi agent-jelentés (Dani 2026-12-17: „mehet” – H–P 18:30, Ma oldal + értesítés, számok az adatbázisból).
 * A számok ugyanazok, mint a Ma oldalon; naponta egyszer; hétvégén nincs; levelet nem küld.
 */
let pushes: string[] = [];
beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  setAIProviderForTests(null);
  await setAiMode('kulso');
  pushes = [];
  setPushSenderForTests(async (_s, pl) => { pushes.push(pl); });
  // élő háttérfeldolgozó (különben „nem jelentkezett” gond jelenne meg)
  await q(`INSERT INTO app_settings (key, value) VALUES ('worker.heartbeat', to_jsonb(now()::text)) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`);
});
afterEach(async () => { await setAiMode('api').catch(() => {}); setAIProviderForTests(null); setPushSenderForTests(null); });
afterAll(closePool);

/** Csütörtök 2026-12-17, budapesti idő */
const thu = (h: number, mi = 0) => fromBudapest(2026, 12, 17, h, mi);

describe('a jelentés számai = a Ma oldal számai', () => {
  it('„rád vár” = a „Döntésre vár” csempe = a lista hossza; a Claude még ír / hamarosan kimegy = vezetői összefoglaló; legfeljebb 3 kiemelt döntés', async () => {
    const d = await buildEveningReport();
    const k = await kpis();
    const ex = await execSummary({ negatives: k.negatives });
    expect(d.decisions).toBe(k.decisions);
    expect(d.decisions).toBe((await kpiList('dontes')).length);
    expect(d.decisions).toBeGreaterThan(0);
    expect(d.topDecisions.length).toBe(Math.min(3, d.decisions));
    for (const t of d.topDecisions) expect(t.note.length).toBeGreaterThan(0);     // „Miért te?” mindig ott
    expect(d.writing).toBe(ex.waiting.writing);
    expect(d.soon).toBe(ex.waiting.soon);
    expect(d.inbound).toBe(ex.today.inbound);
    expect(d.sent).toBe(ex.today.sent);
    // levél-rész = a vezetői összefoglaló „N levél vár a döntésedre”, a többi projekt-döntés
    const human = ex.waiting.lines.filter((l) => l.kind === 'human').length;
    expect(d.decisionsMail).toBe(human);
    expect(d.decisionsMail + d.decisionsProject).toBe(d.decisions);
    expect(ex.text).toContain(`Most ${human} levél vár a döntésedre`);
    expect(headlineOf(d)).toContain(`${d.decisions} döntés vár rád (`);
  });

  it('magától kiment vs. tőletek: az önálló küldés a küldési sor Gmail-azonosítója szerint különül el (nem kivonással)', async () => {
    const before = await buildEveningReport();
    const t = (await q1<{ id: string; draft_id: string; last: string }>(`SELECT t.id, d.id AS draft_id, t.last_inbound_id AS last FROM mail_threads t
       JOIN drafts d ON d.thread_id = t.id AND d.status = 'aktiv' WHERE t.last_inbound_id IS NOT NULL AND NOT t.internal LIMIT 1`))!;
    const uid = (await q1<{ id: string }>(`SELECT id FROM users WHERE role = 'admin' LIMIT 1`))!.id;
    const ap = (await q1<{ id: string }>(`INSERT INTO send_approvals (draft_id, draft_version, thread_id, thread_last_message_id, from_addr, to_addrs, cc_addrs, bcc_addrs, subject, body_sha256, approved_by, idempotency_key, draft_edited, queue_seconds)
       VALUES ($1, 1, $2, $3, 'info@arctavia.games', '{dev@example.com}', '{}', '{}', 'Re: teszt', 'x', $4, 'esti-teszt', false, 0) RETURNING id`, [t.draft_id, t.id, t.last, uid]))!.id;
    const job = (await q1<{ id: string }>(`INSERT INTO send_jobs (approval_id, marker, status, provider_message_id) VALUES ($1, 'esti-m', 'elkuldve', 'esti-auto-1') RETURNING id`, [ap]))!.id;
    await q(`INSERT INTO auto_sends (category, draft_id, draft_version, thread_id, dry_run, status, job_id, body, to_addrs)
       VALUES ((SELECT key FROM autonomy_categories LIMIT 1), $1, 99, $2, false, 'elkuldve', $3, 'b', '{dev@example.com}')`, [t.draft_id, t.id, job]);
    await q(`INSERT INTO mail_messages (thread_id, provider_message_id, direction, from_addr, subject, sent_at) VALUES ($1, 'esti-auto-1', 'out', 'info@arctavia.games', 'Re: teszt', now())`, [t.id]);
    await q(`INSERT INTO mail_messages (thread_id, provider_message_id, direction, from_addr, subject, sent_at) VALUES ($1, 'esti-kezi-1', 'out', 'info@arctavia.games', 'Re: kézi', now())`, [t.id]);
    // próbaüzemes (dry_run) bejegyzés nem számít kiment levélnek
    await q(`INSERT INTO auto_sends (category, draft_id, draft_version, thread_id, dry_run, status, body, to_addrs)
       VALUES ((SELECT key FROM autonomy_categories LIMIT 1), $1, 98, $2, true, 'proba', 'b', '{dev@example.com}')`, [t.draft_id, t.id]);
    const d = await buildEveningReport();
    expect(d.auto).toBe(before.auto + 1);
    expect(d.autoSent[0].href).toBe(`/levelek/${t.id}`);
    expect(d.autoSent[0].note).toContain('dev@example.com');
    expect(d.manual).toBe(before.manual + 1);           // a kézi igen, az önálló nem
    expect(d.sent).toBe(before.sent + 2);
  });

  it('új játék = ma ELŐSZÖR pontozott; a legjobb a várható pont szerint', async () => {
    await q(`DELETE FROM publisher_scores`);
    const th = await q<{ id: string }>(`SELECT id FROM mail_threads WHERE hidden_at IS NULL ORDER BY subject LIMIT 3`);
    const ins = (id: string, min: number, max: number, at = 'now()') => q(`INSERT INTO publisher_scores (thread_id, basis_key, game_name, dims, score_min, score_max, trust, prescreen, created_at)
       VALUES ($1, md5(random()::text), 'J', '{}', $2, $3, 50, 'atment', ${at})`, [id, min, max]);
    await ins(th[0].id, 30, 50);
    await ins(th[1].id, 60, 80);
    await ins(th[2].id, 70, 90, `now() - interval '3 days'`);   // régebben is volt pontja → nem új
    await ins(th[2].id, 70, 90);
    const d = await buildEveningReport();
    expect(d.scored.n).toBe(2);
    expect(d.scored.best?.threadId).toBe(th[1].id);
  });

  it('gond: sikertelen önálló küldés, most is hibás háttérfolyamat, vészleállítás, néma háttérfeldolgozó', async () => {
    expect((await buildEveningReport()).problems).toEqual([]);
    await q(`INSERT INTO worker_jobs (name, last_run_at, last_error, last_error_at, runs, failures) VALUES ('Piacelemzés', now(), 'x', now(), 1, 1)`);
    await q(`INSERT INTO worker_jobs (name, last_run_at, last_ok_at, last_error, last_error_at, runs, failures) VALUES ('Előzmény-import', now(), now(), 'x', now() - interval '5 minutes', 2, 1)`);  // azóta rendben
    await q(`UPDATE app_settings SET value = to_jsonb((now() - interval '1 hour')::text) WHERE key = 'worker.heartbeat'`);
    const d = await buildEveningReport();
    expect(d.problems.some((p) => p.includes('Piacelemzés'))).toBe(true);
    expect(d.problems.some((p) => p.includes('Előzmény-import'))).toBe(false);
    expect(d.problems.some((p) => p.includes('nem jelentkezett'))).toBe(true);
    expect(headlineOf(d)).toContain('2 gond – lásd a jelentést.');
  });

  it('holnap: a következő munkanap esedékes feladatai és emlékeztetői; a lejárt feladat külön; a kész nem számít', async () => {
    const now = new Date();
    const w = tomorrowWindow(now);
    const mid = new Date((w.from.getTime() + w.to.getTime()) / 2);
    const base = await buildEveningReport(now);
    await q(`INSERT INTO todos (title, due_at) VALUES ('Build kipróbálása', $1), ('Kész dolog', $1)`, [mid]);
    await q(`UPDATE todos SET status = 'kesz', done_at = now() WHERE title = 'Kész dolog'`);
    await q(`INSERT INTO todos (title, due_at) VALUES ('Lejárt', now() - interval '2 days')`);
    await q(`INSERT INTO reminders (target_type, target_id, title, next_at) VALUES ('todo', gen_random_uuid(), 'Emlékeztető X', $1)`, [mid]);
    const d = await buildEveningReport(now);
    expect(d.tomorrow.tasksTotal).toBe(base.tomorrow.tasksTotal + 1);
    expect(d.tomorrow.tasks.some((t) => t.title === 'Build kipróbálása')).toBe(true);
    expect(d.tomorrow.tasks.some((t) => t.title === 'Kész dolog')).toBe(false);
    expect(d.tomorrow.overdueTasks).toBe(base.tomorrow.overdueTasks + 1);
    expect(d.tomorrow.remindersTotal).toBe(base.tomorrow.remindersTotal + 1);
  });
});

describe('ütemezés: H–P 18:30 után egyszer, értesítéssel', () => {
  it('pénteken „Hétfőig”, csütörtökön „Holnap”', () => {
    const fri = tomorrowWindow(fromBudapest(2026, 12, 18, 19, 0));
    expect(fri.label).toBe('Hétfőig');
    expect(fri.from.getTime()).toBe(fromBudapest(2026, 12, 19, 0, 0).getTime());
    expect(fri.to.getTime()).toBe(fromBudapest(2026, 12, 22, 0, 0).getTime());
    const t = tomorrowWindow(thu(19));
    expect(t.label).toBe('Holnap');
    expect(t.to.getTime()).toBe(fromBudapest(2026, 12, 19, 0, 0).getTime());
  });

  it('18:30 előtt és hétvégén nincs; utána egyszer: mentve, értesítés minden aktív Admin / Csapattagnak + push; másodszor nem', async () => {
    expect((await eveningReportTick(thu(18, 29))).sent).toBe(false);
    expect((await eveningReportTick(fromBudapest(2026, 12, 19, 20, 0))).sent).toBe(false);   // szombat
    expect(await recentEveningReports()).toEqual([]);
    const staff = (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM users WHERE active AND role IN ('admin', 'csapattag')`))!.n;
    const n0 = (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM notifications`))!.n;
    await q(`INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth) SELECT id, 'https://push.example/1', 'p', 'a' FROM users WHERE role = 'admin' AND active LIMIT 1`);
    const r = await eveningReportTick(thu(18, 30));
    expect(r.sent).toBe(true);
    const rep = await recentEveningReports();
    expect(rep.length).toBe(1);
    expect(rep[0].day).toBe('2026-12-17');
    expect(rep[0].headline).toBe(r.headline);
    expect(rep[0].data.decisions).toBe((await kpis()).decisions);
    const notes = await q<{ title: string; url: string; body: string }>(`SELECT title, url, body FROM notifications ORDER BY created_at DESC LIMIT $1`, [staff]);
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM notifications`))!.n).toBe(n0 + staff);
    expect(notes.every((x) => x.title === '🌙 Esti jelentés' && x.url === '/ma?esti=1' && x.body === r.headline)).toBe(true);
    expect(pushes.length).toBe(1);                              // az egy feliratkozott eszközre
    expect(JSON.parse(pushes[0])).toEqual({ title: '🌙 Esti jelentés', body: r.headline, url: '/ma?esti=1' });
    expect((await eveningReportTick(thu(21))).sent).toBe(false);
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM notifications`))!.n).toBe(n0 + staff);
  });

  it('levelet nem küld, és semmit nem változtat a levelezéseken', async () => {
    const snap = async () => q1<{ jobs: number; drafts: string; threads: string }>(`SELECT (SELECT count(*)::int FROM send_jobs) AS jobs,
       (SELECT string_agg(id::text || status || version::text, ',' ORDER BY id) FROM drafts) AS drafts,
       (SELECT string_agg(id::text || state || unread::text, ',' ORDER BY id) FROM mail_threads) AS threads`);
    const a = await snap();
    await eveningReportTick(thu(19));
    expect(await snap()).toEqual(a);
  });
});
