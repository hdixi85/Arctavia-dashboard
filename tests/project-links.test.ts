import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { domainMatches, isFreeMailDomain, normDomain } from '@/lib/email';
import { DemoAI } from '@/lib/ai/demo-ai';
import type { TriageInput } from '@/lib/ai/types';
import { createProject, updateProject } from '@/lib/projects';
import { cleanupFreePartnerDomains, decideLinkReview, linkReviewFor, openLinkReviewCount, openLinkReviews } from '@/lib/project-links';
import { threadAction } from '@/lib/inbox';
import { createIngestKey } from '@/lib/ingest';
import { GET as lrGET, POST as lrPOST } from '@/app/api/ingest/link-reviews/route';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

let dani = '';
beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  dani = (await q1<{ id: string }>(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`))!.id;
});
afterAll(closePool);

const P1 = '11111111-1111-4111-8111-111111111111', P2 = '22222222-2222-4222-8222-222222222222';
const triage = (from: string, projects: TriageInput['projects']) => new DemoAI().triage({
  subject: 'Snowball VR, a finished Quest game looking for a publisher', ourAddress: 'info@arctavia.games', today: '2026-12-13',
  messages: [{ direction: 'in', from, fromName: 'Dev', sentAt: new Date(), bodyText: 'Hi, my game is out on Quest.', isAutomated: false, attachments: [] }],
  projects,
});
async function thread(subject: string, from: string, projectId: string | null) {
  const id = (await q1<{ id: string }>(`INSERT INTO mail_threads (provider, provider_thread_id, subject, project_id) VALUES ('demo', $1, $2, $3) RETURNING id`, [`t-${subject}`, subject, projectId]))!.id;
  await q(`INSERT INTO mail_messages (thread_id, provider_message_id, direction, from_addr, sent_at) VALUES ($1, $2, 'in', $3, now())`, [id, `m-${subject}`, from]);
  return id;
}

describe('Ingyenes levelezőcím nem köt levelet projekthez (Snowball VR → METAL RAGE hiba)', () => {
  it('felismeri az ingyenes levelezőket, és pontos / aldomain egyezést néz', () => {
    for (const d of ['gmail.com', 'GMAIL.COM', '@gmail.com', 'gmail.co.uk', 'hotmail.fr', 'outlook.hu', 'mail.com', 'freemail.hu', 'citromail.hu', 'proton.me', 'icloud.com'])
      expect(isFreeMailDomain(d), d).toBe(true);
    for (const d of ['arctavia.games', 'polarpixel.example', 'gmailstudio.com', 'mail.studio.hu', 'webgames.de']) expect(isFreeMailDomain(d), d).toBe(false);
    expect(normDomain(' https://www.Studio.HU/about ')).toBe('studio.hu');
    expect(domainMatches('gmail.com', 'mail.com')).toBe(false);          // a régi „endsWith” ezt elkapta
    expect(domainMatches('dev.studio.hu', 'studio.hu')).toBe(true);
    expect(domainMatches('studio.hu', 'studio.hu')).toBe(true);
    expect(domainMatches('notstudio.hu', 'studio.hu')).toBe(false);
    expect(domainMatches('gmail.com', 'gmail.com')).toBe(false);         // ingyenes partner domain soha nem egyezik
    expect(domainMatches('gmail.com', 'com')).toBe(false);               // csupasz végződés sem egyezik mindennel
  });

  it('a szabályalapú besorolás nem köti „biztosra” a gmailes levelet a gmail.com partner domainű projekthez', async () => {
    const bad = await triage('snowball.dev@gmail.com', [{ id: P1, name: 'METAL RAGE: DEMONS REIGN', partner: null, keywords: [], partnerDomains: ['gmail.com'] }]);
    expect(bad.projectMatch).toBeNull();
    const sub = await triage('x@gmail.com', [{ id: P1, name: 'Mail', partner: null, keywords: [], partnerDomains: ['mail.com'] }]);
    expect(sub.projectMatch).toBeNull();
    const good = await triage('Lena <lena@dev.polarpixel.example>', [{ id: P2, name: 'Nordlight', partner: null, keywords: [], partnerDomains: ['polarpixel.example'] }]);
    expect(good.projectMatch).toEqual({ projectId: P2, confidence: 'biztos' });
  });

  it('kézzel sem menthető ingyenes levelező partner domainnek; a többi egységesítve', async () => {
    await expect(createProject('futo', { name: 'X', partner_domains: ['gmail.com'] }, dani)).rejects.toThrow(/ingyenes levelezőcím/);
    await expect(createProject('futo', { name: 'X', partner_domains: ['com'] }, dani)).rejects.toThrow(/nem érvényes domain/);
    const id = await createProject('futo', { name: 'Y', partner_domains: ['@Studio.HU', 'www.studio.hu', 'other.example'] }, dani);
    expect((await q1<{ d: string[] }>(`SELECT partner_domains AS d FROM projects WHERE id = $1`, [id]))!.d).toEqual(['studio.hu', 'other.example']);
    await expect(updateProject(id, { partner_domains: ['studio.hu', 'outlook.com'] }, dani)).rejects.toThrow(/outlook\.com ingyenes/);
    await updateProject(id, { partner: 'Studio' }, dani);   // más mező mentése nem akad el
  });

  it('egyszeri javítás: kitörli a hibás domaint, a gyanús szálakat ellenőrzésre jelöli (a forrásszálat nem), és nem fut újra', async () => {
    const p = (await q1<{ id: string }>(`INSERT INTO projects (name, kind, partner_domains) VALUES ('METAL RAGE: DEMONS REIGN', 'asztalon', '{gmail.com,metalrage.example}') RETURNING id`))!.id;
    const origin = await thread('Metal Rage pitch', 'metal.dev@gmail.com', p);
    await q(`INSERT INTO project_events (project_id, kind, text, data) VALUES ($1, 'level', 'Levélből létrehozva: „Metal Rage pitch”', $2)`, [p, JSON.stringify({ threadId: origin })]);
    const snowball = await thread('Snowball VR', 'snowball.dev@gmail.com', p);
    const partner = await thread('Metal Rage milestone', 'pm@metalrage.example', p);
    const unrelated = await thread('Más', 'someone@gmail.com', null);

    const r = await cleanupFreePartnerDomains();
    expect(r).toEqual({ projects: 1, threads: 1 });
    expect((await q1<{ d: string[] }>(`SELECT partner_domains AS d FROM projects WHERE id = $1`, [p]))!.d).toEqual(['metalrage.example']);
    const open = await openLinkReviews();
    expect(open.map((x) => x.thread_id)).toEqual([snowball]);
    expect(open[0]).toMatchObject({ project_name: 'METAL RAGE: DEMONS REIGN', domain: 'gmail.com', from_addr: 'snowball.dev@gmail.com' });
    // magától semmit nem választ le
    for (const t of [origin, snowball, partner]) expect((await q1<{ p: string }>(`SELECT project_id AS p FROM mail_threads WHERE id = $1`, [t]))!.p).toBe(p);
    expect((await q1<{ p: string | null }>(`SELECT project_id AS p FROM mail_threads WHERE id = $1`, [unrelated]))!.p).toBeNull();
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM project_events WHERE project_id = $1 AND text LIKE 'Partner domain törölve: gmail.com%'`, [p]))!.n).toBe(1);
    expect(await cleanupFreePartnerDomains()).toBeNull();
  });

  it('Leválasztom / Marad döntés; kézi projektváltás is lezárja; kétszer nem dönthető', async () => {
    const p = (await q1<{ id: string }>(`INSERT INTO projects (name, kind, partner_domains) VALUES ('MR', 'futo', '{gmail.com}') RETURNING id`))!.id;
    const a = await thread('A', 'a@gmail.com', p), b = await thread('B', 'b@gmail.com', p), c = await thread('C', 'c@gmail.com', p);
    await cleanupFreePartnerDomains();
    expect(await openLinkReviewCount()).toBe(3);

    await decideLinkReview(a, 'levalaszt', dani);
    expect((await q1<{ p: string | null }>(`SELECT project_id AS p FROM mail_threads WHERE id = $1`, [a]))!.p).toBeNull();
    expect((await q1<{ o: string }>(`SELECT outcome AS o FROM project_link_reviews WHERE thread_id = $1`, [a]))!.o).toBe('levalasztva');
    await expect(decideLinkReview(a, 'marad', dani)).rejects.toThrow(/már döntöttek/);

    await decideLinkReview(b, 'marad', dani);
    expect((await q1<{ p: string }>(`SELECT project_id AS p FROM mail_threads WHERE id = $1`, [b]))!.p).toBe(p);
    expect(await linkReviewFor(b)).toBeNull();

    await threadAction(c, { type: 'link', projectId: null }, dani);
    expect((await q1<{ o: string }>(`SELECT outcome AS o FROM project_link_reviews WHERE thread_id = $1`, [c]))!.o).toBe('levalasztva');
    expect(await openLinkReviewCount()).toBe(0);
    await expect(decideLinkReview('33333333-3333-4333-8333-333333333333', 'marad', dani)).rejects.toThrow(/nincs ellenőrzendő/);
  });

  it('a chat (betöltési kulccsal) látja a döntéshez kellő adatokat, és dönthet; kulcs nélkül nem', async () => {
    const p = (await q1<{ id: string }>(`INSERT INTO projects (name, kind, partner_domains, keywords) VALUES ('METAL RAGE', 'asztalon', '{gmail.com}', '{Metal Rage}') RETURNING id`))!.id;
    const origin = await thread('Metal Rage pitch', 'metal.dev@gmail.com', p);
    await q(`INSERT INTO project_events (project_id, kind, text, data) VALUES ($1, 'level', 'Levélből létrehozva', $2)`, [p, JSON.stringify({ threadId: origin })]);
    const snow = await thread('Snowball VR', 'snowball.dev@gmail.com', p);
    await cleanupFreePartnerDomains();
    const req = (key: string | null, body?: unknown) => new Request('http://x/api/ingest/link-reviews', { method: body ? 'POST' : 'GET',
      headers: { 'content-type': 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    expect((await lrGET(req(null))).status).toBe(401);
    const { key } = await createIngestKey(dani, 'teszt');
    const items = (await (await lrGET(req(key))).json()).items;
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ thread_id: snow, subject: 'Snowball VR', from_addr: 'snowball.dev@gmail.com', project_name: 'METAL RAGE', origin_from: 'metal.dev@gmail.com', keywords: ['Metal Rage'] });
    expect((await lrPOST(req(null, { decisions: [{ threadId: snow, outcome: 'levalaszt', reason: 'Másik játék' }] }))).status).toBe(401);
    expect((await lrPOST(req(key, { decisions: [{ threadId: snow, outcome: 'levalaszt' }] }))).status).toBe(400);   // indok kötelező
    const r = await (await lrPOST(req(key, { decisions: [{ threadId: snow, outcome: 'levalaszt', reason: 'Másik játék (Snowball VR), másik feladó' }] }))).json();
    expect(r.results).toEqual([{ threadId: snow, ok: true }]);
    expect((await q1<{ p: string | null }>(`SELECT project_id AS p FROM mail_threads WHERE id = $1`, [snow]))!.p).toBeNull();
    expect((await q1<{ t: string }>(`SELECT text AS t FROM project_events WHERE project_id = $1 AND text LIKE 'Levélszál leválasztva%'`, [p]))!.t).toContain('Claude');
    const again = await (await lrPOST(req(key, { decisions: [{ threadId: snow, outcome: 'marad', reason: 'xxx' }] }))).json();
    expect(again.results[0].ok).toBe(false);
  });
});
