import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { syncInbox } from '@/lib/inbox';
import { createIngestKey, pendingForChat } from '@/lib/ingest';
import { activeCompanyRules, cancelCoach, coachForThread, createRule, decideSuggestion, draftHistory, listRules, openCoachForChat, requestCoach, requestCommand, restoreRuleVersion, ruleVersions, setRuleStatus, updateRule } from '@/lib/coach';
import { companyRuleLines } from '@/lib/reply-rules';
import { apiDenied } from '@/lib/permissions';
import { GET as coachGET, POST as coachPOST } from '@/app/api/ingest/coach/route';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/**
 * 5.2 „Mit változtassak?” + közös utasítássor + szabálytár.
 * A chat új tervezet-verziót tölthet be, de az app ellenőriz: a kéréshez tartozó levél, nincs új bejövő levél, teljes szöveg,
 * nincs kitalált szám, a verzió stimmel, a címzett nem változik. Levél NEM megy ki.
 */
type U = { id: string; role: 'admin' | 'csapattag' | 'kozremukodo' | 'olvaso' };
let dani: U, mark: U, key = '';
const req = (key: string | null, body?: unknown) => new Request('http://x/api/ingest/coach', { method: body ? 'POST' : 'GET',
  headers: { 'content-type': 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
const outCount = async () => (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM demo_mailbox WHERE direction = 'out'`))!.n;
const GOOD = 'Hi Mira,\n\nThanks for the pitch. Could you share the Steam store link and a short gameplay video?\n\nBest regards,\nThe Arctavia Team';

/** Egy nyitott, válaszra váró szál aktív tervezettel. */
async function openThread() {
  return (await q1<{ id: string; draft_id: string; version: number; to_addrs: string[]; cc_addrs: string[]; last_inbound: string }>(
    `SELECT t.id, d.id AS draft_id, d.version, d.to_addrs, d.cc_addrs, (SELECT provider_message_id FROM mail_messages WHERE id = t.last_inbound_id) AS last_inbound
       FROM mail_threads t JOIN drafts d ON d.thread_id = t.id AND d.status = 'aktiv'
      WHERE t.subject LIKE 'Publishing pitch: Lantern%' AND t.state = 'valaszra_var' AND t.category = 'normal' AND NOT t.internal`))!;
}
async function post(body: unknown) {
  const r = await coachPOST(req(key, body));
  return { status: r.status, data: await r.json() as { results: { requestId: string; ok: boolean; reason?: string; drafts?: { threadId: string; ok: boolean; version?: number; reason?: string }[] }[] } };
}

beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  await syncInbox();
  dani = (await q1<U>(`SELECT id, role FROM users WHERE email = 'dani@arctavia.games'`))!;
  mark = (await q1<U>(`SELECT id, role FROM users WHERE email = 'mark.ablonczy@arctavia.games'`))!;
  key = (await createIngestKey(dani.id, 'teszt')).key;
});
afterAll(closePool);

describe('„Mit változtassak?” – kérés', () => {
  it('rögzíti a kérést a látott tervezet-verzióval; üres / belső szál / más visszavonása tilos', async () => {
    const t = await openThread();
    await expect(requestCoach(t.id, ' ', dani)).rejects.toThrow(/Írd le/);
    const id = await requestCoach(t.id, 'Rövidebben', dani);
    const r = await q1<{ draft_version: number; status: string; thread_id: string }>(`SELECT draft_version, status, thread_id FROM coach_requests WHERE id = $1`, [id]);
    expect(r).toEqual({ draft_version: t.version, status: 'var', thread_id: t.id });
    await expect(cancelCoach(id, mark)).rejects.toThrow(/nem vonható vissza/);
    await cancelCoach(id, dani);
    expect((await q1<{ status: string }>(`SELECT status FROM coach_requests WHERE id = $1`, [id]))!.status).toBe('visszavonva');
    await q(`UPDATE mail_threads SET internal = true WHERE id = $1`, [t.id]);
    await expect(requestCoach(t.id, 'Rövidebben', dani)).rejects.toThrow(/Belső/);
  });

  it('a Levelek joga kell hozzá (Közreműködő / Olvasó nem kérhet)', () => {
    for (const p of ['/api/coach', '/api/threads/x/coach', '/api/rules', '/api/rules/x']) {
      expect(apiDenied({ role: 'csapattag' }, 'POST', p), p).toBeNull();
      expect(apiDenied({ role: 'kozremukodo' }, 'POST', p), p).not.toBeNull();
      expect(apiDenied({ role: 'olvaso' }, 'GET', p), p).not.toBeNull();
    }
  });
});

describe('A chat betöltése (/api/ingest/coach)', () => {
  it('kulcs nélkül 401; a GET a kérést a levéllel, a tervezettel és a szabályokkal adja; a pending jelzi', async () => {
    expect((await coachGET(req(null))).status).toBe(401);
    expect((await coachPOST(req(null, { items: [] }))).status).toBe(401);
    const t = await openThread();
    const id = await requestCoach(t.id, 'Kérj store linket', dani);
    const g = await (await coachGET(req(key))).json() as { requests: { requestId: string; kind: string; thread: { draft: { version: number } | null; lastInboundMessageId: string } }[] };
    const it0 = g.requests.find((x) => x.requestId === id)!;
    expect(it0.kind).toBe('kartya');
    expect(it0.thread.draft!.version).toBe(t.version);
    expect(it0.thread.lastInboundMessageId).toBe(t.last_inbound);
    const p = await pendingForChat() as { coachRequests: { open: number }; replyRules: unknown[] };
    expect(p.coachRequests.open).toBe(1);
    expect(p.replyRules).toEqual([]);
  });

  it('jó tervezet: új verzió, kézi szerkesztésként védett, a címzett nem változik, előzmény rögzül, levél nem megy ki', async () => {
    const t = await openThread();
    const id = await requestCoach(t.id, 'Kérj store linket', dani);
    const out0 = await outCount();
    const r = await post({ items: [{ requestId: id, answer: 'Beletettem a store link kérését.', drafts: [{ threadId: t.id, expectVersion: t.version, lastInboundMessageId: t.last_inbound, summary: 'Store linket kérünk.', body: GOOD, lang: 'en' }] }] });
    expect(r.status).toBe(200);
    expect(r.data.results[0]).toMatchObject({ ok: true, drafts: [{ threadId: t.id, ok: true, version: t.version + 1 }] });
    const d = await q1<{ body: string; version: number; edited: boolean; to_addrs: string[]; cc_addrs: string[] }>(`SELECT body, version, edited, to_addrs, cc_addrs FROM drafts WHERE id = $1`, [t.draft_id]);
    expect(d).toEqual({ body: GOOD, version: t.version + 1, edited: true, to_addrs: t.to_addrs, cc_addrs: t.cc_addrs });
    const h = await draftHistory(t.draft_id);
    expect(h[0]).toMatchObject({ version: t.version + 1, source: 'coach', summary: 'Store linket kérünk.', coach_request_id: id });
    const cr = await q1<{ status: string; answer: string }>(`SELECT status, answer FROM coach_requests WHERE id = $1`, [id]);
    expect(cr).toEqual({ status: 'kesz', answer: 'Beletettem a store link kérését.' });
    expect(await outCount()).toBe(out0);
    // a lezárt kérésre másodszor nem tölthető be
    const again = await post({ items: [{ requestId: id, answer: 'Megint.', drafts: [] }] });
    expect(again.data.results[0]).toMatchObject({ ok: false, reason: expect.stringMatching(/lezárult/) });
    expect((await coachForThread(t.id, dani.id)).items.map((i) => i.status)).toEqual(['kesz']);
  });

  it('elutasít: eltérő verzió, új bejövő levél, kitöltendő rész, kitalált szám, más levél – a tervezet nem változik', async () => {
    const t = await openThread();
    const body0 = (await q1<{ body: string }>(`SELECT body FROM drafts WHERE id = $1`, [t.draft_id]))!.body;
    const cases: [Record<string, unknown>, RegExp][] = [
      [{ expectVersion: t.version + 1 }, /közben módosították/],
      [{ lastInboundMessageId: 'mas-uzenet' }, /új levél jött/],
      [{ body: 'Hi Mira,\n\nWe will get back to you by [date].\n\nBest regards,\nThe Arctavia Team' }, /nem teljes/],
      [{ body: 'Hi Mira,\n\nWe can offer a $50,000 advance for Lantern Drift.\n\nBest regards,\nThe Arctavia Team' }, /nem teljes|nem szerepel/],
    ];
    for (const [patch, reason] of cases) {
      const id = await requestCoach(t.id, 'Változtass', dani);
      const r = await post({ items: [{ requestId: id, answer: 'Kész.', drafts: [{ threadId: t.id, expectVersion: t.version, lastInboundMessageId: t.last_inbound, summary: 'Teszt összefoglaló.', body: GOOD, lang: 'en', ...patch }] }] });
      expect(r.data.results[0].ok, JSON.stringify(patch)).toBe(false);
      expect(r.data.results[0].drafts![0].reason, JSON.stringify(patch)).toMatch(reason);
      expect((await q1<{ status: string }>(`SELECT status FROM coach_requests WHERE id = $1`, [id]))!.status).toBe('hiba');
    }
    // más levélre szóló tervezet a kártyás kérésre
    const other = (await q1<{ id: string }>(`SELECT id FROM mail_threads WHERE id <> $1 AND category = 'normal' LIMIT 1`, [t.id]))!.id;
    const id = await requestCoach(t.id, 'Változtass', dani);
    const r = await post({ items: [{ requestId: id, answer: 'Kész.', drafts: [{ threadId: other, expectVersion: 1, summary: 'Teszt összefoglaló.', body: GOOD, lang: 'en' }] }] });
    expect(r.data.results[0].drafts![0].reason).toMatch(/nem tartozik/);
    const d = await q1<{ body: string; version: number }>(`SELECT body, version FROM drafts WHERE id = $1`, [t.draft_id]);
    expect(d).toEqual({ body: body0, version: t.version });
  });

  it('a kézi szerkesztés után a régi verzióra írt tervezet nem írja felül; a frissre igen', async () => {
    const t = await openThread();
    const id = await requestCoach(t.id, 'Rövidebben', dani);
    await q(`UPDATE drafts SET body = 'Kézi szöveg', version = version + 1, edited = true WHERE id = $1`, [t.draft_id]);   // közben Márk szerkesztette
    const bad = await post({ items: [{ requestId: id, answer: 'Kész.', drafts: [{ threadId: t.id, expectVersion: t.version, summary: 'Rövidebb.', body: GOOD, lang: 'en' }] }] });
    expect(bad.data.results[0].drafts![0].ok).toBe(false);
    expect((await q1<{ body: string }>(`SELECT body FROM drafts WHERE id = $1`, [t.draft_id]))!.body).toBe('Kézi szöveg');
    // küldés folyamatban → nem módosítható
    const busy = await requestCoach(t.id, 'Rövidebben', dani);
    const ap = (await q1<{ id: string }>(`INSERT INTO send_approvals (draft_id, draft_version, thread_id, thread_last_message_id, from_addr, to_addrs, cc_addrs, bcc_addrs, subject, body_sha256, approved_by, idempotency_key, draft_edited, queue_seconds)
      SELECT d.id, d.version, d.thread_id, t.last_message_id, 'info@arctavia.games', d.to_addrs, d.cc_addrs, '{}', d.subject, 'x', $2, 'coach-busy', true, 0 FROM drafts d JOIN mail_threads t ON t.id = d.thread_id WHERE d.id = $1 RETURNING id`, [t.draft_id, dani.id]))!.id;
    await q(`INSERT INTO send_jobs (approval_id, marker, status) VALUES ($1, 'coach-busy', 'sorban')`, [ap]);
    const inFlight = await post({ items: [{ requestId: busy, answer: 'Kész.', drafts: [{ threadId: t.id, expectVersion: t.version + 1, summary: 'Rövidebb.', body: GOOD, lang: 'en' }] }] });
    expect(inFlight.data.results[0].drafts![0].reason).toMatch(/küldése folyamatban/);
    await q(`UPDATE send_jobs SET status = 'sikertelen' WHERE approval_id = $1`, [ap]);
    const id2 = await requestCoach(t.id, 'Rövidebben', dani);
    const ok = await post({ items: [{ requestId: id2, answer: 'Kész.', drafts: [{ threadId: t.id, expectVersion: t.version + 1, summary: 'Rövidebb.', body: GOOD, lang: 'en' }] }] });
    expect(ok.data.results[0].drafts![0]).toMatchObject({ ok: true, version: t.version + 2 });
  });

  it('tervezet nélküli szálra újat hoz létre (csak expectVersion = null mellett), és leveszi az „AI-feldolgozásra vár” jelzést', async () => {
    const t = await openThread();
    await q(`UPDATE drafts SET status = 'elavult' WHERE id = $1`, [t.draft_id]);
    await q(`UPDATE mail_threads SET ai_pending_at = now() WHERE id = $1`, [t.id]);
    const id = await requestCoach(t.id, 'Írj választ', dani);
    const bad = await post({ items: [{ requestId: id, answer: 'Kész.', drafts: [{ threadId: t.id, expectVersion: 3, summary: 'Válasz.', body: GOOD, lang: 'en' }] }] });
    expect(bad.data.results[0].drafts![0].reason).toMatch(/nincs aktív tervezete/);
    const id2 = await requestCoach(t.id, 'Írj választ', dani);
    const ok = await post({ items: [{ requestId: id2, answer: 'Kész.', drafts: [{ threadId: t.id, expectVersion: null, summary: 'Válasz.', body: GOOD, lang: 'en' }] }] });
    expect(ok.data.results[0].drafts![0]).toMatchObject({ ok: true, version: 1 });
    const d = await q1<{ to_addrs: string[]; edited: boolean }>(`SELECT to_addrs, edited FROM drafts WHERE thread_id = $1 AND status = 'aktiv'`, [t.id]);
    expect(d).toEqual({ to_addrs: ['mira@brightmoth.example'], edited: true });
    expect((await q1<{ p: string | null }>(`SELECT ai_pending_at AS p FROM mail_threads WHERE id = $1`, [t.id]))!.p).toBeNull();
  });

  it('közös utasítás: csak a kijelölt levelek módosíthatók; kijelölés nélkül a nyitott levelek közül választ', async () => {
    const t = await openThread();
    const other = (await q1<{ id: string }>(`SELECT t.id FROM mail_threads t JOIN drafts d ON d.thread_id = t.id AND d.status = 'aktiv' WHERE t.id <> $1 AND t.state = 'valaszra_var' LIMIT 1`, [t.id]))!.id;
    await expect(requestCommand('Kérj store linket', dani, ['00000000-0000-4000-8000-000000000000'])).rejects.toThrow(/nem elérhető/);
    const id = await requestCommand('Kérj store linket', dani, [t.id]);
    const g = await openCoachForChat() as { requestId: string; kind: string; threads: { threadId: string }[] }[];
    const cmd = g.find((x) => x.requestId === id)!;
    expect(cmd.kind).toBe('kozos');
    expect(cmd.threads.map((x) => x.threadId)).toEqual([t.id]);
    const r = await post({ items: [{ requestId: id, answer: 'Egy levelet módosítottam.', drafts: [
      { threadId: other, expectVersion: 1, summary: 'Más.', body: GOOD, lang: 'en' },
      { threadId: t.id, expectVersion: t.version, summary: 'Store link.', body: GOOD, lang: 'en' },
    ] }] });
    expect(r.data.results[0].ok).toBe(true);
    expect(r.data.results[0].drafts!.map((d) => d.ok)).toEqual([false, true]);
    expect((await coachForThread(t.id, dani.id)).items.map((i) => i.id)).toContain(id);
    const free = await requestCommand('Barátságosabban', dani);
    const f = (await openCoachForChat() as { requestId: string; threads: { threadId: string }[] }[]).find((x) => x.requestId === free)!;
    expect(f.threads.length).toBeGreaterThan(0);
  });
});

describe('Szabálytár – ki mit dönthet', () => {
  it('AI-javaslat: admin kérése közös javaslat, Márké személyes; Márk közösnek javasolja → csak admin aktiválja → a chat és az API-prompt megkapja', async () => {
    const t = await openThread();
    const a = await requestCoach(t.id, 'Mostantól mindig kérj store linket', dani);
    const m = await requestCoach(t.id, 'Mostantól mindig rövidebben', mark);
    await post({ items: [
      { requestId: a, answer: 'Rendben.', drafts: [], rule: { text: 'Pitchnél mindig kérj store linket.', scope: 'játék-pitch', exceptions: '' } },
      { requestId: m, answer: 'Rendben.', drafts: [], rule: { text: 'Rövid, legfeljebb 5 mondatos válasz.', scope: '', exceptions: '' } },
    ] });
    const sug = (await coachForThread(t.id, dani.id)).suggestions;
    const ra = sug.find((s) => s.source_request_id === a)!, rm = sug.find((s) => s.source_request_id === m)!;
    expect([ra.kind, rm.kind]).toEqual(['vallalati', 'szemelyes']);
    expect(await activeCompanyRules()).toEqual([]);
    // más javaslatáról nem dönthet
    await expect(decideSuggestion(ra.id, 'kozos', mark)).rejects.toThrow(/aki a változtatást kérte/);
    await expect(decideSuggestion(rm.id, 'elvet', dani)).rejects.toThrow(/más személyes/);
    // Márk közösnek javasolja → admin jóváhagyására vár
    await decideSuggestion(rm.id, 'kozos', mark);
    expect(await companyRuleLines()).toEqual([]);      // jóváhagyásig az API-promptba sem kerül
    expect((await q1<{ kind: string; status: string; proposed_by: string }>(`SELECT kind, status, proposed_by FROM reply_rules WHERE id = $1`, [rm.id]))).toEqual({ kind: 'vallalati', status: 'javaslat', proposed_by: 'ember' });
    await expect(setRuleStatus(rm.id, mark, 'aktiv')).rejects.toThrow(/csak admin/);
    await setRuleStatus(rm.id, dani, 'aktiv');
    await decideSuggestion(ra.id, 'kozos', dani);
    expect((await activeCompanyRules()).map((r) => r.text).sort()).toEqual(['Pitchnél mindig kérj store linket.', 'Rövid, legfeljebb 5 mondatos válasz.']);
    expect((await pendingForChat() as { replyRules: { text: string }[] }).replyRules).toHaveLength(2);
    expect(await companyRuleLines()).toContain('- Pitchnél mindig kérj store linket. (hatókör: játék-pitch)');
    await expect(decideSuggestion(ra.id, 'elvet', dani)).rejects.toThrow(/már döntöttek/);
    await setRuleStatus(ra.id, dani, 'inaktiv');
    expect(await companyRuleLines()).toEqual(['- Rövid, legfeljebb 5 mondatos válasz.']);
  });

  it('kézi szabály: Márk közös szabálya javaslat, saját azonnal él; szerkesztés verzióval, visszaállítás, más szabályát nem módosíthatja', async () => {
    const common = await createRule(mark, { text: 'Ne ígérj megjelenési dátumot.', kind: 'vallalati' });
    const own = await createRule(mark, { text: 'Tegezve írj a magyar partnereknek.', kind: 'szemelyes' });
    const rows = await listRules(mark.id);
    expect(rows.find((r) => r.id === common)!.status).toBe('javaslat');
    expect(rows.find((r) => r.id === own)!.status).toBe('aktiv');
    expect((await listRules(dani.id)).map((r) => r.id)).not.toContain(own);     // más személyes szabálya nem látszik
    await expect(updateRule(common, mark, { text: 'Átírva szöveg', scope: '', exceptions: '', expectVersion: 1 })).rejects.toThrow(/csak admin/);
    await expect(updateRule(own, dani, { text: 'Átírva szöveg', scope: '', exceptions: '', expectVersion: 1 })).rejects.toThrow(/más személyes/);
    await updateRule(own, mark, { text: 'Magázva írj mindenkinek.', scope: '', exceptions: '', expectVersion: 1 });
    await expect(updateRule(own, mark, { text: 'Régi verzióra írt.', scope: '', exceptions: '', expectVersion: 1 })).rejects.toThrow(/közben módosították/);
    await restoreRuleVersion(own, 1, mark);
    const v = (await ruleVersions(own, mark.id))!;
    expect(await ruleVersions(own, dani.id)).toBeNull();                        // más személyes szabályának története sem látszik (2026-12-17)
    expect(v.map((x) => [x.version, x.text])).toEqual([[3, 'Tegezve írj a magyar partnereknek.'], [2, 'Magázva írj mindenkinek.'], [1, 'Tegezve írj a magyar partnereknek.']]);
    // a személyes szabály a saját kérés mellé kerül a chathez, a közös még nem él
    const t = await openThread();
    const id = await requestCoach(t.id, 'Rövidebben', mark);
    const g = (await openCoachForChat() as { requestId: string; personalRules: { text: string }[] }[]).find((x) => x.requestId === id)!;
    expect(g.personalRules.map((r) => r.text)).toEqual(['Tegezve írj a magyar partnereknek.']);
    expect(await activeCompanyRules()).toEqual([]);
  });
});
