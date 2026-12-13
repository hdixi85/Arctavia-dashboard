import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { domainMatches, isFreeMailDomain, normDomain } from '@/lib/email';
import { DemoAI } from '@/lib/ai/demo-ai';
import type { TriageInput } from '@/lib/ai/types';
import { createProject, updateProject } from '@/lib/projects';
import { clearDetachedTopics, cleanupFreePartnerDomains, hideEmptiedGames, decideGameReview, decideLinkReview, gameReviewsForChat, linkReviewFor, openLinkReviewCount, openLinkReviews, rescanCleanedProjects } from '@/lib/project-links';
import { threadAction } from '@/lib/inbox';
import { linkThread } from '@/lib/games';
import { createIngestKey } from '@/lib/ingest';
import { GET as lrGET, POST as lrPOST } from '@/app/api/ingest/link-reviews/route';
import { GET as grGET, POST as grPOST } from '@/app/api/ingest/game-reviews/route';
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

  it('az „AI-követés” bejegyzés nem teszi forrássá a téves szálat; a forrás feladójának más szála nem gyanús', async () => {
    const p = (await q1<{ id: string }>(`INSERT INTO projects (name, kind, partner_domains) VALUES ('MR', 'asztalon', '{gmail.com}') RETURNING id`))!.id;
    const origin = await thread('MR pitch', 'stan@gmail.com', p);
    await q(`INSERT INTO project_events (project_id, kind, text, data) VALUES ($1, 'level', 'Levélből létrehozva: „MR pitch”', $2)`, [p, JSON.stringify({ threadId: origin })]);
    const again = await thread('Re: MR build', 'stan@gmail.com', p);
    const wrong = await thread('Scout ajánlat', 'neemah@gmail.com', p);
    await q(`INSERT INTO project_events (project_id, kind, text, data) VALUES ($1, 'allapot', 'AI-követés: romló deal', $2)`, [p, JSON.stringify({ auto: true, threadId: wrong })]);
    await cleanupFreePartnerDomains();
    expect((await openLinkReviews()).map((r) => r.thread_id)).toEqual([wrong]);
    expect(again).toBeTruthy();
  });

  it('újraellenőrzés a már takarított projektnél: pótolja a kimaradt szálat, a meglévő döntést nem bántja', async () => {
    const p = (await q1<{ id: string }>(`INSERT INTO projects (name, kind, partner_domains) VALUES ('MR', 'asztalon', '{}') RETURNING id`))!.id;
    await q(`INSERT INTO project_events (project_id, kind, text, data) VALUES ($1, 'allapot', 'Partner domain törölve: gmail.com', $2)`, [p, JSON.stringify({ removedDomains: ['gmail.com'] })]);
    const missed = await thread('Kimaradt', 'elvlin@gmail.com', p);
    const decided = await thread('Eldöntött', 'tim@gmail.com', p);
    await q(`INSERT INTO project_link_reviews (thread_id, project_id, domain, decided_at, outcome) VALUES ($1, $2, 'gmail.com', now(), 'marad')`, [decided, p]);
    expect(await rescanCleanedProjects()).toBe(1);
    expect((await openLinkReviews()).map((r) => r.thread_id)).toEqual([missed]);
    expect((await q1<{ o: string }>(`SELECT outcome AS o FROM project_link_reviews WHERE thread_id = $1`, [decided]))!.o).toBe('marad');
    expect(await rescanCleanedProjects()).toBe(0);
  });

  it('rossz játék: a szál adatai lekerülnek az adatlapról, amit más szál is alátámaszt, marad; a projekt játéka is törlődik', async () => {
    const g = (await q1<{ id: string }>(`INSERT INTO games (name, norm_name) VALUES ('Brick by Brick', 'brick by brick') RETURNING id`))!.id;
    const p = (await q1<{ id: string }>(`INSERT INTO projects (name, kind, partner_domains, game_id) VALUES ('MR', 'asztalon', '{gmail.com}', $1) RETURNING id`, [g]))!.id;
    const legit = await thread('Brick by Brick pitch', 'elvlin@gmail.com', null);
    const wrong = await thread('Snowball VR', 'tim@gmail.com', p);
    await q(`UPDATE mail_messages SET body_text = 'Demo: https://store.steampowered.com/app/111/ and https://shared.example/x' WHERE thread_id = $1`, [legit]);
    await q(`UPDATE mail_threads SET game_id = $1, game_checked_message_id = gen_random_uuid() WHERE id = ANY($2::uuid[])`, [g, [legit, wrong]]);
    const ml = (await q1<{ id: string }>(`SELECT id::text FROM mail_messages WHERE thread_id = $1`, [legit]))!.id;
    const mw = (await q1<{ id: string }>(`SELECT id::text FROM mail_messages WHERE thread_id = $1`, [wrong]))!.id;
    for (const [m, k] of [[ml, 'l'], [mw, 'w']]) {
      await q(`INSERT INTO game_events (game_id, at, kind, text, source_ref, dedupe_key) VALUES ($1, now(), 'level', 'x', $2, $3)`, [g, m, `msg:${k}`]);
      await q(`INSERT INTO game_facts (game_id, field, value, kind, source_type, source_ref) VALUES ($1, 'platform', $2, 'allitas', 'email', $3)`, [g, k, m]);
    }
    await q(`INSERT INTO game_links (game_id, kind, url, norm_url, source_type, source_ref) VALUES ($1, 'quest', 'https://www.meta.com/experiences/snowball/1', 'meta.com/experiences/snowball/1', 'email', $2),
      ($1, 'web', 'https://shared.example/x', 'shared.example/x', 'email', $2), ($1, 'steam', 'https://store.steampowered.com/app/111/', 'store.steampowered.com/app/111', 'email', $3)`, [g, mw, ml]);
    await q(`INSERT INTO game_contacts (game_id, email) VALUES ($1, 'elvlin@gmail.com'), ($1, 'tim@gmail.com')`, [g]);
    // a téves szálban a másik szál feladója is írt (korábban) – az ő kapcsolata marad
    await q(`INSERT INTO mail_messages (thread_id, provider_message_id, direction, from_addr, sent_at) VALUES ($1, 'm-wrong-2', 'in', 'elvlin@gmail.com', now() - interval '1 day')`, [wrong]);
    await cleanupFreePartnerDomains();

    const list = await gameReviewsForChat();
    expect(list.map((x) => x.thread_id)).toEqual([wrong]);              // a projektben lévő / ellenőrzött szál; a független szál nem
    expect(list[0]).toMatchObject({ game_name: 'Brick by Brick', from_addr: 'tim@gmail.com', game_threads: 2 });
    await expect(decideGameReview(wrong, '33333333-3333-4333-8333-333333333333', 'rossz', 'teszt')).rejects.toThrow(/megváltozott/);
    const removed = await decideGameReview(wrong, g, 'rossz', 'Snowball VR, nem Brick by Brick', { keyId: 'k' });
    expect(removed).toEqual({ events: 1, facts: 1, links: 1, contacts: 1, projects: 1, hiddenGame: 0 });
    expect((await q1<{ g: string | null; c: string | null }>(`SELECT game_id AS g, game_checked_message_id AS c FROM mail_threads WHERE id = $1`, [wrong]))).toEqual({ g: null, c: null });
    expect((await q1<{ g: string }>(`SELECT game_id AS g FROM mail_threads WHERE id = $1`, [legit]))!.g).toBe(g);
    expect((await q<{ url: string }>(`SELECT url FROM game_links WHERE game_id = $1 ORDER BY url`, [g])).map((r) => r.url)).toEqual(['https://shared.example/x', 'https://store.steampowered.com/app/111/']);
    expect((await q<{ email: string }>(`SELECT email FROM game_contacts WHERE game_id = $1`, [g])).map((r) => r.email)).toEqual(['elvlin@gmail.com']);
    expect((await q<{ value: string }>(`SELECT value FROM game_facts WHERE game_id = $1`, [g])).map((r) => r.value)).toEqual(['l']);
    expect((await q<{ k: string }>(`SELECT dedupe_key AS k FROM game_events WHERE game_id = $1 AND kind = 'level'`, [g])).map((r) => r.k)).toEqual(['msg:l']);
    expect((await q1<{ g: string | null }>(`SELECT game_id AS g FROM projects WHERE id = $1`, [p]))!.g).toBeNull();
    expect((await q1<{ t: string }>(`SELECT text AS t FROM game_events WHERE game_id = $1 AND kind = 'javitas'`, [g]))!.t).toContain('Claude');
    expect(await gameReviewsForChat()).toEqual([]);
  });

  it('a projekt játéka marad, amíg van még ilyen játékú szála; az utolsó rossz szál után törlődik', async () => {
    const g = (await q1<{ id: string }>(`INSERT INTO games (name, norm_name) VALUES ('Brick by Brick', 'brick by brick') RETURNING id`))!.id;
    const p = (await q1<{ id: string }>(`INSERT INTO projects (name, kind, partner_domains, game_id) VALUES ('MR', 'asztalon', '{gmail.com}', $1) RETURNING id`, [g]))!.id;
    const a1 = await thread('Elso', 'a@gmail.com', p), a2 = await thread('Masodik', 'b@gmail.com', p);
    await q(`UPDATE mail_threads SET game_id = $1 WHERE id = ANY($2::uuid[])`, [g, [a1, a2]]);
    await cleanupFreePartnerDomains();
    expect((await decideGameReview(a1, g, 'rossz', 'teszt')).projects).toBe(0);
    expect((await q1<{ g: string }>(`SELECT game_id AS g FROM projects WHERE id = $1`, [p]))!.g).toBe(g);
    expect((await decideGameReview(a2, g, 'rossz', 'teszt')).projects).toBe(1);
    expect((await q1<{ g: string | null }>(`SELECT game_id AS g FROM projects WHERE id = $1`, [p]))!.g).toBeNull();
  });

  it('leválasztáskor a téves projekt nevéből lett téma törlődik (más téma marad); a régi döntéseknél a háttérkör pótolja', async () => {
    const p = (await q1<{ id: string }>(`INSERT INTO projects (name, kind, partner_domains) VALUES ('METAL RAGE', 'asztalon', '{gmail.com}') RETURNING id`))!.id;
    const a = await thread('Snowball VR', 'tim@gmail.com', p), b = await thread('Galaxy Fall', 'jafar@gmail.com', p), c = await thread('Iron Forge', 'iron@gmail.com', p);
    await q(`UPDATE mail_threads SET topic = 'metal rage ' WHERE id = $1`, [a]);
    await q(`UPDATE mail_threads SET topic = 'Galaxy Fall' WHERE id = $1`, [b]);
    await cleanupFreePartnerDomains();
    await decideLinkReview(a, 'levalaszt', dani);
    await decideLinkReview(b, 'levalaszt', dani);
    expect((await q<{ topic: string | null }>(`SELECT topic FROM mail_threads WHERE id = ANY($1::uuid[]) ORDER BY subject`, [[a, b]])).map((r) => r.topic)).toEqual(['Galaxy Fall', null]);
    // a javítás előtt leválasztott szál: a téma utólag került vissza → a háttérkör törli, egyszer
    await decideLinkReview(c, 'levalaszt', dani);
    await q(`UPDATE mail_threads SET topic = 'METAL RAGE' WHERE id = $1`, [c]);
    expect(await clearDetachedTopics()).toBe(1);
    expect(await clearDetachedTopics()).toBe(0);
    expect((await q1<{ topic: string | null }>(`SELECT topic FROM mail_threads WHERE id = $1`, [c]))!.topic).toBeNull();
  });

  it('rossz játék után: a téma törlődik, az üres adatlap rejtve lesz (javaslata lezárul), a háttérfolyamat nem köti vissza', async () => {
    const real = (await q1<{ id: string }>(`INSERT INTO games (name, norm_name) VALUES ('METAL RAGE', 'metal rage') RETURNING id`))!.id;
    const ghost = (await q1<{ id: string }>(`INSERT INTO games (name, norm_name) VALUES ('METAL RAGE', 'metal rage') RETURNING id`))!.id;
    await q(`INSERT INTO game_merge_suggestions (game_a, game_b, reason) VALUES ($1, $2, 'azonos név')`, [real < ghost ? real : ghost, real < ghost ? ghost : real]);
    const own = await thread('METAL RAGE pitch', 'stan@gmail.com', null);
    const snow = await thread('Snowball VR', 'tim@gmail.com', null);
    await q(`UPDATE mail_threads SET game_id = $1 WHERE id = $2`, [real, own]);
    await q(`UPDATE mail_threads SET game_id = $1, topic = 'METAL RAGE' WHERE id = $2`, [ghost, snow]);
    await q(`INSERT INTO game_contacts (game_id, email) VALUES ($1, 'tim@gmail.com')`, [ghost]);
    // a levelekből számolt adatok (AI-állapot, bolti pillanatkép) nem akadályozzák az elrejtést
    await q(`INSERT INTO game_events (game_id, at, kind, text, source_type) VALUES ($1, now(), 'allapot', 'Állapot: x', 'ai')`, [ghost]);
    await q(`INSERT INTO game_metrics (game_id, store, day) VALUES ($1, 'quest', current_date)`, [ghost]);
    const r = await decideGameReview(snow, ghost, 'rossz', 'Snowball VR, nem Metal Rage');
    expect(r).toMatchObject({ contacts: 1, hiddenGame: 1 });
    expect((await q1<{ d: string | null }>(`SELECT deleted_at AS d FROM games WHERE id = $1`, [ghost]))!.d).not.toBeNull();
    expect((await q1<{ s: string }>(`SELECT status AS s FROM game_merge_suggestions`))!.s).toBe('elutasitva');
    expect((await q1<{ t: string | null }>(`SELECT topic AS t FROM mail_threads WHERE id = $1`, [snow]))!.t).toBeNull();
    // nem üres adatlap → a rossz szál lekerül róla, de az adatlap marad: versenytárs-követés (A), kézi bejegyzés (B), nem levélből lett (C)
    const mk = async (name: string, origin = 'pitch') => (await q1<{ id: string }>(`INSERT INTO games (name, norm_name, origin) VALUES ($1, lower($1), $2) RETURNING id`, [name, origin]))!.id;
    const kA = await mk('Kept A'), kB = await mk('Kept B'), kC = await mk('Kept C', 'scout');
    await q(`INSERT INTO game_store_checks (game_id, store, last_try_at) VALUES ($1, 'steam', now())`, [kA]);
    await q(`INSERT INTO game_events (game_id, at, kind, text, source_type) VALUES ($1, now(), 'allapot', 'Állapot kézzel', 'kezi')`, [kB]);
    for (const [g, n] of [[kA, 'OA'], [kB, 'OB'], [kC, 'OC']]) {
      const t = await thread(n, `${n.toLowerCase()}@gmail.com`, null);
      await q(`UPDATE mail_threads SET game_id = $1 WHERE id = $2`, [g, t]);
      expect((await decideGameReview(t, g, 'rossz', 'teszt')).hiddenGame).toBe(0);
    }
    expect((await q<{ d: string | null }>(`SELECT deleted_at AS d FROM games WHERE id = ANY($1::uuid[])`, [[kA, kB, kC]])).every((x) => x.d === null)).toBe(true);
    // pótlás: ha később kiürül, az 5 percenkénti kör elrejti (egyszer)
    expect(await hideEmptiedGames()).toBe(0);
    await q(`DELETE FROM game_store_checks WHERE game_id = $1`, [kA]);
    expect(await hideEmptiedGames()).toBe(1);
    await q(`DELETE FROM game_events WHERE game_id = $1 AND source_type = 'kezi'`, [kB]);
    expect(await hideEmptiedGames()).toBe(1);
    expect(await hideEmptiedGames()).toBe(0);

    // visszakötés-tiltás: a szál bolti linkje egy olyan játéké, amelyről már kimondták, hogy rossz
    const bb = (await q1<{ id: string }>(`INSERT INTO games (name, norm_name) VALUES ('Brick by Brick', 'brick by brick') RETURNING id`))!.id;
    await q(`INSERT INTO game_links (game_id, kind, url, norm_url, external_id, source_type) VALUES ($1, 'steam', 'https://store.steampowered.com/app/111/', 'store.steampowered.com/app/111', '111', 'kezi')`, [bb]);
    await q(`UPDATE mail_messages SET body_text = 'Our VR game pitch: https://store.steampowered.com/app/111/' WHERE thread_id = $1`, [snow]);
    await q(`UPDATE mail_threads SET game_id = $1, category = 'normal' WHERE id = $2`, [bb, snow]);
    await decideGameReview(snow, bb, 'rossz', 'nem ez');
    await q(`UPDATE mail_threads SET last_message_id = (SELECT id FROM mail_messages WHERE thread_id = $1 LIMIT 1) WHERE id = $1`, [snow]);
    await linkThread(snow);
    const after = await q1<{ g: string | null }>(`SELECT game_id AS g FROM mail_threads WHERE id = $1`, [snow]);
    expect(after!.g).not.toBe(bb);
    expect((await q<{ email: string }>(`SELECT email FROM game_contacts WHERE game_id = $1`, [bb]))).toEqual([]);
  });

  it('játék-döntés a chatből: kulcs nélkül nem; „jó” nem változtat, és többé nem kéri', async () => {
    const g = (await q1<{ id: string }>(`INSERT INTO games (name, norm_name) VALUES ('Metal Rage', 'metal rage') RETURNING id`))!.id;
    const p = (await q1<{ id: string }>(`INSERT INTO projects (name, kind, partner_domains, game_id) VALUES ('MR', 'asztalon', '{gmail.com}', $1) RETURNING id`, [g]))!.id;
    const own = await thread('Metal Rage pitch', 'stan@gmail.com', p);
    await q(`UPDATE mail_threads SET game_id = $1 WHERE id = $2`, [g, own]);
    await cleanupFreePartnerDomains();
    const req = (key: string | null, body?: unknown) => new Request('http://x/api/ingest/game-reviews', { method: body ? 'POST' : 'GET',
      headers: { 'content-type': 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    expect((await grGET(req(null))).status).toBe(401);
    const { key } = await createIngestKey(dani, 'teszt');
    const items = (await (await grGET(req(key))).json()).items;
    expect(items.map((x: { thread_id: string }) => x.thread_id)).toEqual([own]);
    const r = await (await grPOST(req(key, { decisions: [{ threadId: own, gameId: g, outcome: 'jo', reason: 'A projekt saját játéka' }] }))).json();
    expect(r.results[0].ok).toBe(true);
    expect((await q1<{ g: string }>(`SELECT game_id AS g FROM mail_threads WHERE id = $1`, [own]))!.g).toBe(g);
    expect((await q1<{ g: string }>(`SELECT game_id AS g FROM projects WHERE id = $1`, [p]))!.g).toBe(g);
    expect((await (await grGET(req(key))).json()).items).toEqual([]);
  });
});
