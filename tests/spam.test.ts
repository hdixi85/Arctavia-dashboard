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
  it('a nekünk szóló, valódinak tűnő levelet jelzi; adathalászt, tömeges és nem nekünk címzett levelet nem', async () => {
    await spam('s-pitch', 'ana@frostbyte.example', 'Pitch: our VR game – demo build', 'Hi Arctavia team, we would love your publishing support for our Quest game. Demo build attached link.');
    await spam('s-phish', 'security@arctavia-games.example', 'Action required', 'Please verify your account password here to avoid suspension.');
    await spam('s-bulk', 'news@tools.example', 'Weekly game dev news', 'Top 10 tips for indie game marketing', { 'List-Unsubscribe': '<mailto:u@tools.example>' });
    await spam('s-other', 'bob@else.example', 'Indie game pitch', 'Our studio game demo', {}, '{someone@else.example}');
    const r = await scanSpam({ force: true });
    expect(r).toEqual({ checked: 4, flagged: 1 });
    const open = await openSpamCandidates();
    expect(open.map((o) => o.from_addr)).toEqual(['ana@frostbyte.example']);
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
