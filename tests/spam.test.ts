import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { listCards, syncInbox } from '@/lib/inbox';
import { decideSpam, openSpamCandidates, scanSpam } from '@/lib/spam';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

let userId = '';
let n = 0;
async function spam(th: string, from: string, subject: string, body: string, headers: Record<string, string> = {}, to = '{info@arctavia.games}') {
  const id = `sp-${n++}`;
  await q(`INSERT INTO demo_mailbox (provider_message_id, provider_thread_id, direction, from_addr, from_name, to_addrs, cc_addrs, subject, body_text, attachments, headers, sent_at, spam)
           VALUES ($1,$2,'in',$3,'X',$4,'{}',$5,$6,'[]',$7, now(), true)`, [id, th, from, to, subject, body, JSON.stringify({ 'Message-ID': `<${id}@demo.example>`, ...headers })]);
}
beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  userId = (await q1<{ id: string }>(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`))!.id;
});
afterAll(closePool);

describe('hírlevelek', () => {
  it('a hírlevél / automatikus értesítés nem jelenik meg a Lezártban, csak az „Elrejtett” nézetben', async () => {
    const hidden = await listCards('tajekoztato');
    expect(hidden.length).toBeGreaterThan(0);
    const closed = await listCards('lezart');
    expect(closed.some((c) => c.category === 'tajekoztato')).toBe(false);
    for (const f of ['uj', 'dontes', 'osszes'] as const) expect((await listCards(f)).some((c) => c.category === 'tajekoztato')).toBe(false);
  });
  it('a kéretlen ajánlat (AI: nem igényel választ) is az elrejtettek közé kerül; a kézzel lezárt marad a Lezártban', async () => {
    await q(`INSERT INTO demo_mailbox (provider_message_id, provider_thread_id, direction, from_addr, from_name, to_addrs, cc_addrs, subject, body_text, attachments, headers, sent_at)
             VALUES ('loc-1', 't-loc', 'in', 'sales@locpro.example', 'LocPro', '{info@arctavia.games}', '{}', 'Localization for your titles', 'We offer localization into 30 languages.', '[]', '{}', now())`);
    await syncInbox();
    expect((await listCards('lezart')).some((c) => c.subject === 'Localization for your titles')).toBe(false);
    expect((await listCards('tajekoztato')).some((c) => c.subject === 'Localization for your titles')).toBe(true);
  });
});

describe('spam-ellenőrzés', () => {
  it('060: a régi szűrővel átnézés nélkül kidobott sorok újra átnézésre kerülnek; az ember által eldöntött marad', async () => {
    await q(`INSERT INTO spam_candidates (provider, provider_thread_id, from_addr, legit, reason) VALUES ('demo', 'old-1', 'a@x.example', false, 'Tömeges vagy nem nekünk címzett levél.')`);
    await q(`INSERT INTO spam_candidates (provider, provider_thread_id, from_addr, legit, reason, status) VALUES ('demo', 'old-2', 'b@x.example', false, 'Tömeges vagy nem nekünk címzett levél.', 'spam')`);
    await q(`INSERT INTO spam_candidates (provider, provider_thread_id, from_addr, legit, reason) VALUES ('demo', 'old-3', 'c@x.example', false, 'Adathalászat-gyanú.')`);
    const { readFileSync } = await import('node:fs');
    await q(readFileSync('db/migrations/060_spam_prefilter_rescan.sql', 'utf8'));
    expect((await q<{ provider_thread_id: string }>(`SELECT provider_thread_id FROM spam_candidates ORDER BY 1`)).map((r) => r.provider_thread_id)).toEqual(['old-2', 'old-3']);
  });

  it('a valódinak tűnő levelet jelzi – a BCC-s és a küldőprogrammal küldött pitch-et is; adathalászt és játékra nem utaló tömeges levelet nem', async () => {
    await spam('s-pitch', 'ana@frostbyte.example', 'Pitch: our VR game – demo build', 'Hi Arctavia team, we would love your publishing support for our Quest game. Demo build attached link.');
    await spam('s-phish', 'security@arctavia-games.example', 'Action required', 'Please verify your account password here to avoid suspension.');
    await spam('s-bulk', 'news@tools.example', 'Weekly game dev news', 'Top 10 tips for indie game marketing', { 'List-Unsubscribe': '<mailto:u@tools.example>' });
    // Dani 2026-12-16: sok kiadónak egyszerre (BCC-ben) küldött pitch – régen átnézés nélkül kiesett
    await spam('s-other', 'bob@else.example', 'Indie game pitch', 'Our studio game demo', {}, '{undisclosed-recipients@else.example}');
    // küldőprogrammal (List-Unsubscribe) küldött pitch, Steam-linkkel
    await spam('s-mailer', 'eve@pixelmoth.example', 'Moth Hollow – publishing inquiry', 'Hi! Our game is on Steam: https://store.steampowered.com/app/123/ – looking for a publisher.', { 'List-Unsubscribe': '<mailto:u@pixelmoth.example>' });
    // BCC-ben kapott, nem tömeges levél játék-jel nélkül is átnézésre kerül (nem esik ki az előszűrésen)
    await spam('s-bcc-plain', 'kim@partner.example', 'Quick question', 'Hello, could we schedule a short call next week?', {}, '{undisclosed-recipients@partner.example}');
    const r = await scanSpam({ force: true });
    expect(r?.checked).toBe(6);
    expect((await q1<{ reason: string }>(`SELECT reason FROM spam_candidates WHERE from_addr = 'kim@partner.example'`))!.reason).not.toMatch(/Tömeges levél/);
    const open = await openSpamCandidates();
    expect(open.map((o) => o.from_addr).sort()).toEqual(['ana@frostbyte.example', 'bob@else.example', 'eve@pixelmoth.example']);
    expect((await q1<{ reason: string }>(`SELECT reason FROM spam_candidates WHERE from_addr = 'news@tools.example'`))!.reason).toMatch(/Tömeges levél/);
    expect(await q1(`SELECT 1 FROM notifications WHERE title = 'Lehet fontos levél a spamben'`)).toBeTruthy();
    // ugyanazt nem nézi át újra; félórán belül magától nem fut
    expect(await scanSpam()).toBeNull();
    expect(await scanSpam({ force: true })).toEqual({ checked: 0, flagged: 0 });
  });
  it('akivel már leveleztünk, annak a spambe került levele is jelölt', async () => {
    await spam('s-known', 'sam@emberforge.example', 'Re: Hollow Keep VR – patch', 'New build is ready, see the link.');
    await scanSpam({ force: true });
    const [c] = await openSpamCandidates();
    expect(c.reason).toMatch(/Korábban már leveleztünk/);
  });
  it('„Nem spam”: visszakerül a Beérkezőbe, és a szinkron behozza; „Valóban spam”: eltűnik a listából', async () => {
    await spam('s-pitch', 'ana@frostbyte.example', 'Pitch: our VR game – demo build', 'Hi, here is our Quest game demo build.');
    await spam('s-pitch2', 'leo@lumen.example', 'Our indie game on Steam', 'Hi, our game is on Steam, interested in marketing?');
    await scanSpam({ force: true });
    const open = await openSpamCandidates();
    expect(open.length).toBe(2);
    await decideSpam(open.find((o) => o.from_addr === 'ana@frostbyte.example')!.id, true, userId);
    await decideSpam(open.find((o) => o.from_addr === 'leo@lumen.example')!.id, false, userId);
    expect(await openSpamCandidates()).toEqual([]);
    await syncInbox();
    expect(await q1(`SELECT 1 FROM mail_threads WHERE subject LIKE 'Pitch: our VR game%'`)).toBeTruthy();
    expect(await q1(`SELECT 1 FROM mail_threads WHERE subject LIKE 'Our indie game on Steam%'`)).toBeNull();
  });
});
