import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import {
  addressProblem, clearUndeliverable, detectDevOutreachEvents, devOutreachForChat, devOutreachSendTick, firstLetterProblem, ingestDevOutreach, isHardBounce,
  listDevOutreach, notInterestedDev, recoverStuckDevOutreach, requestDevOutreach, retryDevOutreach, sendDevOutreach, unqueueDevOutreach, updateDevOutreach,
} from '@/lib/dev-outreach';
import { createGame, linkThread } from '@/lib/games';
import { gameCards } from '@/lib/game-cards';
import { listGames } from '@/lib/games';
import { createIngestKey, pendingForChat } from '@/lib/ingest';
import { setMailProviderForTests } from '@/lib/mail';
import { DemoMailProvider } from '@/lib/mail/demo-provider';
import { ProviderTimeoutError } from '@/lib/mail/types';
import { addOptout } from '@/lib/optout';
import { approveOutreach, createOutreachDrafts, detectOutreachReplies, listOutreach, outreachSendTick, queueOutreach, saveTemplate } from '@/lib/outreach';
import { addCreator } from '@/lib/creators';
import { decideScout } from '@/lib/scout-vr';
import { apiDenied } from '@/lib/permissions';
import { clearWebVerifyCache, setWebVerifyForTests } from '@/lib/web-verify';
import { createFollowUps, DEV_FOLLOWUP_DAYS } from '@/lib/followup';
import { autoBlockNow } from '@/lib/autonomy';
import { BLOCK_SHORT } from '@/lib/decisions';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

let userId = '', keyId = '', gameId = '';
const PROFILE = (email: string | null) => ({ developerType: 'studio', developerName: 'Nova Forge', typeEvidence: null, website: { text: 'Kis oslói stúdió.', url: 'https://novaforge.example/about', quote: 'Nova Forge Studio is a team of 6 developers based in Oslo' },
  prevGames: [], publishers: [], studioFacts: [], potential: 'Ígéretes.', contact: email ? { email, url: 'https://novaforge.example/about' } : null, dropped: 0 });

async function scoutGame(name: string, email: string | null): Promise<string> {
  const id = await createGame({ name, origin: 'scout', platforms: ['Quest'], vr: true, developer: 'Nova Forge' });
  await q(`UPDATE games SET scout_profile = $2 WHERE id = $1`, [id, JSON.stringify(PROFILE(email))]);
  await decideScout(id, 'erdekel', userId);
  return id;
}
const GOOD = { subject: 'Ember Tide – publishing chat?', body: 'Hi Nova Forge team,\n\nWe are Arctavia, a publisher focused on VR games. Ember Tide caught our eye on the Meta Quest store – the co-op crafting loop looks great.\n\nWould you be open to a short call about publishing, and is there a playable build we could try?\n\nBest regards,\nThe Arctavia Team' };
const sentMails = () => q<{ to_addrs: string[]; cc_addrs: string[]; subject: string }>(`SELECT to_addrs, cc_addrs, subject FROM demo_mailbox WHERE direction = 'out' AND headers->>'X-Arctavia-Send-Id' LIKE 'devout-%' ORDER BY sent_at`);
const row = (id: string) => q1<{ status: string; version: number; to_email: string | null; email_source: string; note: string; provider_thread_id: string | null; last_error: string | null }>(
  `SELECT status, version, to_email, email_source, note, provider_thread_id, last_error FROM dev_outreach WHERE id = $1`, [id]);

beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  userId = (await q1<{ id: string }>(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`))!.id;
  keyId = (await createIngestKey(userId, 'teszt')).id;
  gameId = await scoutGame('Ember Tide', 'biz@novaforge.example');
  clearWebVerifyCache();
  setWebVerifyForTests((async (u: string) => {
    const pages: Record<string, string> = {
      'https://other.example/contact': '<p>For business inquiries contact hello@other.example any time.</p>',
    };
    return pages[u] ? new Response(pages[u], { headers: { 'content-type': 'text/html' } }) : new Response('nope', { status: 404, headers: { 'content-type': 'text/html' } });
  }) as unknown as typeof fetch, async () => ['93.184.216.34']);
});
afterEach(() => { setMailProviderForTests(undefined); setWebVerifyForTests(null); delete process.env.OUTREACH_DAILY_LIMIT; });
afterAll(closePool);

describe('első levél ellenőrzése (tiszta függvény)', () => {
  it('ár, ígéret, részletes adatkérés, kitöltendő rész → elutasítva; a rendes levél átmegy', () => {
    expect(firstLetterProblem(GOOD.subject, GOOD.body)).toBeNull();
    expect(firstLetterProblem(GOOD.subject, GOOD.body + '\nOur fee is $500.')).toMatch(/Ár, díj/);
    expect(firstLetterProblem(GOOD.subject, GOOD.body + '\nWe offer a revenue share and funding.')).toMatch(/Ígéret/);
    expect(firstLetterProblem(GOOD.subject, GOOD.body + '\nWe can sign a contract quickly.')).toMatch(/Ígéret/);
    expect(firstLetterProblem(GOOD.subject, GOOD.body + '\nPlease send your wishlist numbers.')).toMatch(/Részletes adatot/);
    expect(firstLetterProblem(GOOD.subject, GOOD.body.replace('Hi Nova Forge team', 'Hi [name]'))).toMatch(/Kitöltendő/);
    expect(firstLetterProblem('Hi', 'short')).toMatch(/túl rövid/);
    // szóhatár: a „contact”, „fundamental”, „advanced” nem ígéret
    expect(firstLetterProblem(GOOD.subject, GOOD.body + '\nFeel free to contact us; the advanced physics feel fundamental.')).toBeNull();
  });

  it('visszapattanás: végleges hiba igen, késés / sima válasz / más cím nem', () => {
    const a = 'biz@novaforge.example';
    expect(isHardBounce({ from: 'mailer-daemon@googlemail.com', subject: 'Delivery Status Notification (Failure)', body: `Address not found. Your message wasn't delivered to ${a} because the address couldn't be found.` }, a)).toBe(true);
    expect(isHardBounce({ from: 'postmaster@outlook.com', subject: 'Undeliverable: Ember Tide', body: `Delivery has failed to these recipients: ${a} 550 5.1.1 User unknown` }, a)).toBe(true);
    expect(isHardBounce({ from: 'mailer-daemon@googlemail.com', subject: 'Delivery Status Notification (Delay)', body: `Delivery incomplete to ${a}. Gmail will retry for 46 more hours.` }, a)).toBe(false);
    expect(isHardBounce({ from: 'mailer-daemon@googlemail.com', subject: 'Delivery Status Notification (Failure)', body: `wasn't delivered to someone@else.example` }, a)).toBe(false);
    expect(isHardBounce({ from: a, subject: 'Re: Ember Tide', body: `Thanks! (${a})` }, a)).toBe(false);
  });
});

describe('folyamat: kérés → Claude → piszkozat → Elküldöm → küldés', () => {
  it('csak „Érdekel” játékhoz, egyszerre egy; a Claude a felderítés címét kapja; a levél piszkozat, Márk CC; küldés csak Elküldöm után, a látott verzióval', async () => {
    const other = await createGame({ name: 'Nem döntött', origin: 'scout', platforms: ['Quest'], vr: true });
    await expect(requestDevOutreach(other, userId)).rejects.toThrow(/Érdekel/);
    const { id } = await requestDevOutreach(gameId, userId);
    await expect(requestDevOutreach(gameId, userId)).rejects.toThrow(/már van megkeresés/);
    expect((await pendingForChat()).devOutreach.open).toBe(1);
    const forChat = await devOutreachForChat();
    expect(forChat.requests).toHaveLength(1);
    expect(forChat.requests[0].knownContact).toEqual({ email: 'biz@novaforge.example', url: 'https://novaforge.example/about' });
    expect(forChat.howTo.join(' ')).toMatch(/semmit nem küldesz/);
    // tiltott tartalom → elutasítva, a kérés vár tovább
    let r = await ingestDevOutreach([{ requestId: id, subject: GOOD.subject, body: GOOD.body + '\nWe guarantee 10,000 sales.', contact: null, skip: false, reason: '' }], keyId);
    expect(r.results[0].ok).toBe(false);
    expect((await row(id))!.status).toBe('chatre_var');
    // kitalált szám → elutasítva
    r = await ingestDevOutreach([{ requestId: id, subject: GOOD.subject, body: GOOD.body.replace('looks great', 'already has 4,500 players'), contact: null, skip: false, reason: '' }], keyId);
    expect(r.results[0].reason).toMatch(/szám/);
    r = await ingestDevOutreach([{ requestId: id, ...GOOD, contact: null, skip: false, reason: '' }], keyId);
    expect(r.results[0]).toMatchObject({ ok: true, status: 'piszkozat' });
    const d = (await row(id))!;
    expect(d).toMatchObject({ status: 'piszkozat', to_email: 'biz@novaforge.example', email_source: 'felderites' });
    const l = (await listDevOutreach()).find((x) => x.id === id)!;
    expect(l.cc).toEqual(['mark.ablonczy@arctavia.games']);
    // értesítés az adminnak
    expect(await q1(`SELECT 1 FROM notifications WHERE title = 'Fejlesztő-megkeresés 12 óra múlva magától' AND user_id = $1`, [userId])).toBeTruthy();
    // a 12 óra előtt magától semmi nem megy ki
    expect(await devOutreachSendTick()).toBe('nincs');
    expect(await sentMails()).toHaveLength(0);
    // régi verzióval nem küldhető
    await expect(sendDevOutreach(id, d.version - 1, userId)).rejects.toThrow(/változott/);
    await sendDevOutreach(id, d.version, userId);
    expect((await row(id))!.status).toBe('sorban');
    expect(await devOutreachSendTick()).toBe('kuldve');
    const m = await sentMails();
    expect(m).toHaveLength(1);
    expect(m[0].to_addrs).toEqual(['biz@novaforge.example']);
    expect(m[0].cc_addrs).toEqual(['mark.ablonczy@arctavia.games']);
    expect((await row(id))!.status).toBe('elkuldve');
    await expect(requestDevOutreach(gameId, userId)).rejects.toThrow(/már megkerestük/);
  });

  it('nincs ismert cím: a Claude forrással adott címe csak ellenőrizve; hibás forrás → „Nincs cím”, kézi cím után küldhető; leiratkozott cím nem', async () => {
    const g2 = await scoutGame('Quiet Peak', null);
    const a = await requestDevOutreach(g2, userId);
    // az idézet nincs az oldalon → nem fogadja el
    let r = await ingestDevOutreach([{ requestId: a.id, ...GOOD, contact: { email: 'hello@other.example', url: 'https://other.example/contact', quote: 'write to hello@other.example please' }, skip: false, reason: '' }], keyId);
    expect(r.results[0]).toMatchObject({ ok: true, status: 'nincs_cim' });
    expect((await row(a.id))!.note).toMatch(/nem tudta ellenőrizni/);
    await expect(sendDevOutreach(a.id, (await row(a.id))!.version, userId)).rejects.toThrow(/címet/);
    // kézi cím: leiratkozott → nem
    await addOptout('nope@quiet.example', 'teszt', userId);
    await expect(updateDevOutreach(a.id, (await row(a.id))!.version, { toEmail: 'nope@quiet.example' }, userId)).rejects.toThrow(/leiratkozási/);
    await expect(updateDevOutreach(a.id, (await row(a.id))!.version, { toEmail: 'dani@arctavia.games' }, userId)).rejects.toThrow(/Saját/);
    const v = await updateDevOutreach(a.id, (await row(a.id))!.version, { toEmail: 'Biz@Quiet.example' }, userId);
    expect((await row(a.id))).toMatchObject({ status: 'piszkozat', to_email: 'biz@quiet.example', email_source: 'kezi' });
    await sendDevOutreach(a.id, v, userId);
    // szöveg átírása után az előző jóváhagyás érvénytelen (a sorból kivétel után)
    await unqueueDevOutreach(a.id, userId);
    const v2 = await updateDevOutreach(a.id, v, { body: GOOD.body.replace('looks great', 'looks really great') }, userId);
    await expect(sendDevOutreach(a.id, v, userId)).rejects.toThrow(/változott/);
    await sendDevOutreach(a.id, v2, userId);

    // jó forrás → elfogadja
    const g3 = await scoutGame('Bright Hollow', null);
    await q(`UPDATE games SET developer = 'Hollow Works' WHERE id = $1`, [g3]);   // más stúdió (ugyanannak két első levél nem menne)
    const b = await requestDevOutreach(g3, userId);
    r = await ingestDevOutreach([{ requestId: b.id, ...GOOD, contact: { email: 'hello@other.example', url: 'https://other.example/contact', quote: 'For business inquiries contact hello@other.example any time.' }, skip: false, reason: '' }], keyId);
    expect(await row(b.id)).toMatchObject({ status: 'piszkozat', to_email: 'hello@other.example', email_source: 'claude' });
  });

  it('kihagyás; „Nem érdekel” a piszkozaton → lekerül + a játék „Nem érdekel” (nem tiltólista: visszaállítható, újra kérhető)', async () => {
    const { id } = await requestDevOutreach(gameId, userId);
    await ingestDevOutreach([{ requestId: id, ...GOOD, contact: null, skip: false, reason: '' }], keyId);
    await notInterestedDev(id, userId);
    expect((await row(id))!.status).toBe('elvetve');
    expect((await q1<{ d: string }>(`SELECT scout_decision AS d FROM games WHERE id = $1`, [gameId]))!.d).toBe('nem_erdekel');
    expect((await listDevOutreach()).some((x) => x.id === id)).toBe(false);
    expect(await q1(`SELECT 1 FROM undeliverable_emails`)).toBeNull();
    // visszaállítható és újra kérhető
    await decideScout(gameId, 'erdekel', userId);
    const again = await requestDevOutreach(gameId, userId);
    // „Nem érdekel” a felderítési listán → a nyitott megkeresés is lekerül
    await decideScout(gameId, 'nem_erdekel', userId);
    expect((await row(again.id))!.status).toBe('elvetve');
    // a Claude kihagyhatja
    const g2 = await scoutGame('Skip Me', null);
    const s = await requestDevOutreach(g2, userId);
    await ingestDevOutreach([{ requestId: s.id, subject: '', body: '', contact: null, skip: true, reason: 'Nincs adat a játékról.' }], keyId);
    expect((await row(s.id))!.status).toBe('kihagyva');
  });

  it('közös napi limit a creator-megkeresésekkel; vészleállításnál nem küld; időtúllépés → ellenőrizendő, visszaellenőrzés', async () => {
    process.env.OUTREACH_DAILY_LIMIT = '1';
    // egy creator-megkeresés már kiment az elmúlt 24 órában
    const tplId = await saveTemplate({ name: 'T', subject: '{jatek} – {nev}', body: 'Hi {nev},\n\nTry {jatek}.\n\n{alairas}' }, userId);
    const c = await addCreator({ url: 'https://www.youtube.com/@cr', name: 'cr', followers: 1000, focus: ['vr'], businessEmail: 'cr@cr.example', emailSource: 'https://www.youtube.com/@cr/about' }, userId);
    const lantern = (await q1<{ id: string }>(`SELECT id FROM games WHERE name = 'Ember Tide'`))!.id;
    await createOutreachDrafts([c.id], lantern, 'bemutatkozas', 'arctavia', null, userId, { templateId: tplId, mode: 'sablon' });
    const cd = (await listOutreach())[0];
    await queueOutreach([{ id: cd.id, version: cd.version }], userId);
    expect(await outreachSendTick()).toBe('kuldve');
    const { id } = await requestDevOutreach(gameId, userId);
    await ingestDevOutreach([{ requestId: id, ...GOOD, contact: null, skip: false, reason: '' }], keyId);
    await sendDevOutreach(id, (await row(id))!.version, userId);
    expect(await devOutreachSendTick()).toBe('limit');
    process.env.OUTREACH_DAILY_LIMIT = '25';
    expect(await devOutreachSendTick()).toBe('szunet');       // 2–4 perc szünet az előző küldés után
    await q(`UPDATE outreach_drafts SET sent_at = now() - interval '10 minutes'`);
    await q(`INSERT INTO app_settings (key, value) VALUES ('stop_email', 'true'::jsonb) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`).catch(() => {});
    // időtúllépés: ellenőrizendő, és nem küldi újra magától
    await q(`DELETE FROM app_settings WHERE key = 'stop_email'`).catch(() => {});
    const demo = new DemoMailProvider();
    setMailProviderForTests(Object.assign(Object.create(demo), { send: async () => { throw new ProviderTimeoutError('lassú'); }, findSentByMarker: async () => null }));
    expect(await devOutreachSendTick()).toBe('hiba');
    expect((await row(id))!.status).toBe('ellenorizendo');
    await q(`UPDATE dev_outreach SET updated_at = now() - interval '10 minutes' WHERE id = $1`, [id]);
    await recoverStuckDevOutreach();
    expect((await row(id))!.status).toBe('sikertelen');
    expect(await sentMails()).toHaveLength(0);
  });
});

describe('visszapattanás és válasz', () => {
  async function sent(game: string, email: string) {
    const { id } = await requestDevOutreach(game, userId);
    await ingestDevOutreach([{ requestId: id, ...GOOD, contact: null, skip: false, reason: '' }], keyId);
    if (email !== 'biz@novaforge.example') await updateDevOutreach(id, (await row(id))!.version, { toEmail: email }, userId);
    await sendDevOutreach(id, (await row(id))!.version, userId);
    expect(await devOutreachSendTick()).toBe('kuldve');
    return { id, thread: (await row(id))!.provider_thread_id! };
  }

  it('visszapattant: kézbesíthetetlen cím, a szál lezárva, értesítés; oda többé nem megy; új címmel új piszkozat; az admin leveheti a címet', async () => {
    const { id, thread } = await sent(gameId, 'biz@novaforge.example');
    const th = (await q1<{ id: string }>(`INSERT INTO mail_threads (provider, provider_thread_id, subject) VALUES ('demo', $1, 'x') RETURNING id`, [thread]))!.id;
    const m = (await q1<{ id: string }>(`INSERT INTO mail_messages (thread_id, provider_message_id, direction, from_addr, subject, body_text, sent_at)
      VALUES ($1, 'bounce-1', 'in', 'mailer-daemon@googlemail.com', 'Delivery Status Notification (Failure)', 'Address not found. Your message wasn''t delivered to biz@novaforge.example because the address couldn''t be found.', now() + interval '1 minute') RETURNING id`, [th]))!.id;
    await q(`UPDATE mail_threads SET last_message_id = $2, state = 'uj' WHERE id = $1`, [th, m]).catch(async () => { await q(`UPDATE mail_threads SET last_message_id = $2 WHERE id = $1`, [th, m]); });
    const ev = await detectDevOutreachEvents();
    expect(ev.bounced).toBe(1);
    expect(ev.replied).toBe(0);                                   // a kézbesítési értesítés nem válasz
    expect((await row(id))!.status).toBe('visszapattant');
    expect(await addressProblem('biz@novaforge.example')).toMatch(/kézbesíthetetlen/);
    expect((await q1<{ state: string }>(`SELECT state FROM mail_threads WHERE id = $1`, [th]))!.state).toBe('nem_igenyel');
    expect((await q1<{ game_id: string }>(`SELECT game_id FROM mail_threads WHERE id = $1`, [th]))!.game_id).toBe(gameId);
    expect(await q1(`SELECT 1 FROM notifications WHERE title = 'Visszapattant megkeresés'`)).toBeTruthy();
    // második futás nem ismétli
    expect((await detectDevOutreachEvents()).bounced).toBe(0);
    // ugyanarra a címre nem lehet újra
    await expect(retryDevOutreach(id, 'biz@novaforge.example', userId)).rejects.toThrow(/ugyanaz/);
    const nid = await retryDevOutreach(id, 'press@novaforge.example', userId);
    expect(await row(nid)).toMatchObject({ status: 'piszkozat', to_email: 'press@novaforge.example', email_source: 'kezi' });
    // levétel a listáról
    await clearUndeliverable('biz@novaforge.example', userId);
    expect(await addressProblem('biz@novaforge.example')).toBeNull();
  });

  it('válasz a fejlesztőtől → „Válaszolt”; az automatikus (házon kívül) válasz és Márk CC-je nem; a szál a játékhoz kötődik, nem lesz belőle új adatlap', async () => {
    const { id, thread } = await sent(gameId, 'biz@novaforge.example');
    const th = (await q1<{ id: string }>(`INSERT INTO mail_threads (provider, provider_thread_id, subject) VALUES ('demo', $1, 'x') RETURNING id`, [thread]))!.id;
    await q(`INSERT INTO mail_messages (thread_id, provider_message_id, direction, from_addr, subject, body_text, is_automated, sent_at) VALUES ($1, 'ooo', 'in', 'biz@novaforge.example', 'Out of office', 'I am away.', true, now() + interval '1 minute')`, [th]);
    expect((await detectDevOutreachEvents()).replied).toBe(0);
    await q(`INSERT INTO mail_messages (thread_id, provider_message_id, direction, from_addr, subject, body_text, sent_at) VALUES ($1, 'real', 'in', 'biz@novaforge.example', 'Re: Ember Tide', 'Sure, happy to talk!', now() + interval '2 minutes')`, [th]);
    const ev = await detectDevOutreachEvents();
    expect(ev.replied).toBe(1);
    expect((await row(id))!.status).toBe('valaszolt');
    // a linkThread (AI) sem hoz létre új játékot ebből a szálból
    await q(`UPDATE mail_threads SET game_id = NULL WHERE id = $1`, [th]);
    expect(await linkThread(th)).toBe(gameId);
  });

  it('creator-megkeresés: a mailer-daemon levele nem „válaszolt”, hanem „visszapattant”; a cím kézbesíthetetlen lesz, és oda nem hagyható jóvá újabb', async () => {
    const tplId = await saveTemplate({ name: 'T', subject: '{jatek} – {nev}', body: 'Hi {nev},\n\nTry {jatek}.\n\n{alairas}' }, userId);
    const c = await addCreator({ url: 'https://www.youtube.com/@bb', name: 'bb', followers: 1000, focus: ['vr'], businessEmail: 'bb@bb.example', emailSource: 'https://www.youtube.com/@bb/about' }, userId);
    await createOutreachDrafts([c.id], gameId, 'bemutatkozas', 'arctavia', null, userId, { templateId: tplId, mode: 'sablon' });
    const cd = (await listOutreach())[0];
    await queueOutreach([{ id: cd.id, version: cd.version }], userId);
    expect(await outreachSendTick()).toBe('kuldve');
    const pt = (await q1<{ p: string }>(`SELECT provider_thread_id AS p FROM outreach_drafts WHERE id = $1`, [cd.id]))!.p;
    const th = (await q1<{ id: string }>(`INSERT INTO mail_threads (provider, provider_thread_id, subject) VALUES ('demo', $1, 'x') RETURNING id`, [pt]))!.id;
    await q(`INSERT INTO mail_messages (thread_id, provider_message_id, direction, from_addr, subject, body_text, sent_at) VALUES ($1, 'b2', 'in', 'mailer-daemon@googlemail.com', 'Delivery Status Notification (Failure)', 'Your message wasn''t delivered to bb@bb.example because the address couldn''t be found.', now() + interval '1 minute')`, [th]);
    expect(await detectOutreachReplies()).toBe(0);
    expect((await detectDevOutreachEvents()).bounced).toBe(1);
    expect((await listOutreach()).find((x) => x.id === cd.id)!.status).toBe('visszapattant');
    await q(`UPDATE outreach_drafts SET created_at = now() - interval '40 days', sent_at = now() - interval '40 days', approved_at = now() - interval '40 days'`); // 30 napos szünet letelt
    await createOutreachDrafts([c.id], (await scoutGame('Masik', null)), 'bemutatkozas', 'arctavia', null, userId, { templateId: tplId, mode: 'sablon' });
    const nd = (await listOutreach()).find((x) => x.status === 'piszkozat')!;
    await expect(approveOutreach(nd.id, nd.version, userId)).rejects.toThrow(/kézbesíthetetlen/);
  });
});

describe('utánkövetés (Dani 2026-12-20: „Utánkövetés 5. és 12. nap, maradjon a 25”)', () => {
  // hétfő 10:00 (Budapest) – a 3 munkanapos szabály már a 4. napon (péntek) emlékeztetőt adna
  const T0 = new Date('2027-01-04T09:00:00Z');
  const at = (days: number, hours = 0) => new Date(T0.getTime() + days * 864e5 + hours * 36e5);
  const active = (th: string) => q1<{ id: string; source: string }>(`SELECT id, source FROM drafts WHERE thread_id = $1 AND status = 'aktiv'`, [th]);

  /** elküldött megkeresés + a hozzá tartozó (szinkronnal bejött) levelezés, utolsó levél a miénk */
  async function sentThread() {
    const { id } = await requestDevOutreach(gameId, userId);
    await ingestDevOutreach([{ requestId: id, ...GOOD, contact: null, skip: false, reason: '' }], keyId);
    await sendDevOutreach(id, (await row(id))!.version, userId);
    expect(await devOutreachSendTick()).toBe('kuldve');
    const o = (await q1<{ provider_thread_id: string; provider_message_id: string }>(`SELECT provider_thread_id, provider_message_id FROM dev_outreach WHERE id = $1`, [id]))!;
    await q(`UPDATE dev_outreach SET sent_at = $2 WHERE id = $1`, [id, T0]);
    const th = (await q1<{ id: string }>(`INSERT INTO mail_threads (provider, provider_thread_id, subject, state, category, created_at) VALUES ('demo', $1, $2, 'megvalaszolva', 'normal', $3) RETURNING id`,
      [o.provider_thread_id, GOOD.subject, T0]))!.id;
    await ourMail(th, o.provider_message_id, T0);
    return { id, th };
  }
  async function ourMail(th: string, pmid: string, sentAt: Date) {
    const m = (await q1<{ id: string }>(`INSERT INTO mail_messages (thread_id, provider_message_id, direction, from_addr, to_addrs, cc_addrs, subject, body_text, sent_at)
      VALUES ($1, $2, 'out', 'info@arctavia.games', '{biz@novaforge.example}', '{}', $3, $4, $5) RETURNING id`, [th, pmid, GOOD.subject, GOOD.body, sentAt]))!.id;
    await q(`UPDATE mail_threads SET last_message_id = $2, last_message_at = $3, state = 'megvalaszolva' WHERE id = $1`, [th, m, sentAt]);
  }
  /** a jóváhagyott emlékeztető kiment (a levél a szálba kerül) */
  async function followUpSent(th: string, draftId: string, sentAt: Date, n: number) {
    await q(`UPDATE drafts SET status = 'elkuldve' WHERE id = $1`, [draftId]);
    await ourMail(th, `fu-${n}`, sentAt);
    await q(`UPDATE mail_messages SET sent_kind = 'egyeb' WHERE provider_message_id = $1`, [`fu-${n}`]);
  }

  it('az 5. és a 12. naptári napon készül emlékeztető (a 3 munkanapos helyett), legfeljebb kettő; magától soha nem megy ki', async () => {
    expect(DEV_FOLLOWUP_DAYS).toEqual([5, 12]);
    const { th } = await sentThread();
    expect((await createFollowUps(at(4))).created).toBe(0);           // a 4. napon (4 munkanap) még nincs
    expect(await active(th)).toBeNull();
    expect((await createFollowUps(at(5))).created).toBe(1);
    const fu1 = (await active(th))!;
    expect(fu1.source).toBe('utankovetes');
    expect((await q1<{ priority_reason: string }>(`SELECT priority_reason FROM mail_threads WHERE id = $1`, [th]))!.priority_reason).toBe('Utánkövetés: 5 napja nem jött válasz a megkeresésünkre.');
    // akkor sem megy ki magától, ha a Claude utánkövetésnek sorolja és az Utánkövetés téma be van kapcsolva
    await q(`UPDATE autonomy_categories SET mode = 'auto', dry_run = false WHERE key = 'utankovetes'`);
    await q(`UPDATE drafts SET auto_category = 'utankovetes' WHERE id = $1`, [fu1.id]);
    expect(await autoBlockNow(fu1.id)).toContain('proaktiv');
    expect(BLOCK_SHORT.proaktiv).toMatch(/te küldöd/);

    await followUpSent(th, fu1.id, at(5, 2), 1);
    expect((await createFollowUps(at(11))).created).toBe(0);          // a 2. csak a 12. napon
    expect((await createFollowUps(at(12, 3))).created).toBe(1);
    const fu2 = (await active(th))!;
    await followUpSent(th, fu2.id, at(12, 4), 2);
    expect((await createFollowUps(at(13, 5))).created).toBe(0);       // legfeljebb kettő
    expect((await createFollowUps(at(20))).created).toBe(0);
  });

  it('a még nem esedékes megkeresések (20+) nem szorítják ki a többi esedékes emlékeztetőt', async () => {
    const { th } = await sentThread();
    await q(`UPDATE dev_outreach SET status = 'valaszolt' WHERE provider_thread_id = (SELECT provider_thread_id FROM mail_threads WHERE id = $1)`, [th]);   // ez a rendes szabály szerint esedékes (4. nap)
    for (let i = 0; i < 22; i++) {   // korábban küldött, de még nem esedékes (3. napos) megkeresések – a sorrendben elöl állnak
      const sent = new Date(T0.getTime() - 3600_000 - i * 60_000 + 864e5);
      await q(`INSERT INTO dev_outreach (game_id, status, to_email, sent_at, provider_message_id, provider_thread_id) VALUES ($1, 'elkuldve', $2, $3, $4, $5)`,
        [gameId, `x${i}@novaforge.example`, new Date(sent.getTime() - 864e5), `nd-m${i}`, `nd-t${i}`]);
      const t = (await q1<{ id: string }>(`INSERT INTO mail_threads (provider, provider_thread_id, subject, state, category, created_at) VALUES ('demo', $1, 'x', 'megvalaszolva', 'normal', $2) RETURNING id`, [`nd-t${i}`, T0]))!.id;
      const m = (await q1<{ id: string }>(`INSERT INTO mail_messages (thread_id, provider_message_id, direction, from_addr, to_addrs, subject, body_text, sent_at) VALUES ($1, $2, 'out', 'info@arctavia.games', $3, 'x', 'x', $4) RETURNING id`,
        [t, `nd-m${i}`, [`x${i}@novaforge.example`], new Date(sent.getTime() - 864e5)]))!.id;
      await q(`UPDATE mail_threads SET last_message_id = $2 WHERE id = $1`, [t, m]);
    }
    expect((await createFollowUps(at(4))).created).toBe(1);
    expect(await active(th)).toBeTruthy();
  });

  it('ha a fejlesztő válaszolt, a megkeresés már nem „proaktív”: a rendes szabály érvényes, az emlékeztető nem tiltott', async () => {
    const { id, th } = await sentThread();
    await q(`UPDATE dev_outreach SET status = 'valaszolt', replied_at = $2 WHERE id = $1`, [id, at(1)]);
    expect((await createFollowUps(at(4))).created).toBe(1);           // 3 munkanap (a 4. napon) – a rendes szabály
    const fu = (await active(th))!;
    expect(await autoBlockNow(fu.id)).not.toContain('proaktiv');
  });

  it('a megkereső levelünket nem kell besorolni (külső módban sem várunk vele)', async () => {
    const { th } = await sentThread();
    const { externalActive, setAiMode } = await import('@/lib/ai');
    process.env.AI_PROVIDER = 'anthropic';
    await setAiMode('kulso');
    try {
      expect(externalActive()).toBe(true);
      expect((await createFollowUps(at(5))).created).toBe(1);
      expect(await active(th)).toBeTruthy();
    } finally { delete process.env.AI_PROVIDER; await setAiMode('api').catch(() => {}); }
  });
});

describe('jogosultság és kártya', () => {
  it('az API csak adminnak (Csapattagnak sem); a kártyán állapot', async () => {
    const team = { id: 'x', role: 'csapattag' as const, areas: null } as never;
    const admin = { id: 'y', role: 'admin' as const, areas: null } as never;
    expect(apiDenied(team, 'POST', `/api/games/${gameId}/dev-outreach`)).toMatch(/csak admin/);
    expect(apiDenied(team, 'POST', '/api/dev-outreach/abc')).toMatch(/csak admin/);
    expect(apiDenied(team, 'POST', '/api/dev-outreach/undeliverable')).toMatch(/csak admin/);
    expect(apiDenied(admin, 'POST', '/api/dev-outreach/abc')).toBeNull();
    await requestDevOutreach(gameId, userId);
    const cards = await gameCards(await listGames({ scout: 'erdekel' }), true);
    const card = cards.find((c) => c.id === gameId)!;
    expect(card.scout!.outreach).toMatchObject({ status: 'chatre_var', label: 'A Claude írja' });
  });
});

describe('Működési átnézés (2026-12-28)', () => {
  const ready = async (g: string) => { const { id } = await requestDevOutreach(g, userId); await ingestDevOutreach([{ requestId: id, ...GOOD, contact: null, skip: false, reason: '' }], keyId); return id; };
  it('ugyanaz a stúdió / cím nem kap két „első levelet”; más stúdió igen', async () => {
    const id = await ready(gameId); await sendDevOutreach(id, (await row(id))!.version, userId);
    expect(await devOutreachSendTick()).toBe('kuldve');
    const second = await scoutGame('Ember Tide 2', 'biz@novaforge.example');
    await expect(requestDevOutreach(second, userId)).rejects.toThrow('már írtunk (Ember Tide)');
    await q(`UPDATE games SET developer = 'Más Stúdió' WHERE id = $1`, [second]);
    const id2 = await ready(second);
    expect((await row(id2))!.note).toContain('Erre a címre már írtunk');
    await expect(sendDevOutreach(id2, (await row(id2))!.version, userId)).rejects.toThrow('Erre a címre már írtunk');
    await updateDevOutreach(id2, (await row(id2))!.version, { toEmail: 'hello@masstudio.example' }, userId);
    await expect(sendDevOutreach(id2, (await row(id2))!.version, userId)).resolves.toEqual({ already: false });
  });
  it('sorba állítás után „Érdekel” visszavonva vagy levelezés indult → nem megy ki', async () => {
    const id = await ready(gameId); await sendDevOutreach(id, (await row(id))!.version, userId);
    await q(`UPDATE mail_threads SET game_id = $1 WHERE id = (SELECT id FROM mail_threads LIMIT 1)`, [gameId]);
    expect(await devOutreachSendTick()).toBe('hiba');
    expect((await row(id))!.last_error).toContain('levelezés indult');
    expect(await sentMails()).toHaveLength(0);
  });
  it('kihagyott levél látszik, szól róla, és újra kérhető; kiment levél állapotát a „Nem érdekel” nem írja felül', async () => {
    const { id } = await requestDevOutreach(gameId, userId);
    await ingestDevOutreach([{ requestId: id, subject: '', body: '', contact: null, skip: true, reason: 'Nincs elég adat a játékról.' }], keyId);
    expect((await listDevOutreach()).map((x) => [x.id, x.status, x.note])).toEqual([[id, 'kihagyva', 'Nincs elég adat a játékról.']]);
    expect(await q(`SELECT 1 FROM notifications WHERE title LIKE 'Nem készült megkereső levél%'`)).not.toHaveLength(0);
    const id2 = await ready(gameId); expect((await listDevOutreach()).map((x) => x.id)).toEqual([id2]);
    await sendDevOutreach(id2, (await row(id2))!.version, userId); await devOutreachSendTick();
    await notInterestedDev(id2, userId);
    expect((await row(id2))!.status).toBe('elkuldve');
    expect((await q1<{ d: string }>(`SELECT scout_decision AS d FROM games WHERE id = $1`, [gameId]))!.d).toBe('nem_erdekel');
  });
  it('visszaellenőrzött megkeresés szála is rögzül, hogy a válasz a játékhoz kerüljön', async () => {
    const id = await ready(gameId); await sendDevOutreach(id, (await row(id))!.version, userId);
    const demo = new DemoMailProvider();
    setMailProviderForTests(Object.assign(Object.create(demo), { send: async (m: Parameters<DemoMailProvider['send']>[0]) => { await demo.send(m); throw new ProviderTimeoutError('lassú'); } }));
    expect(await devOutreachSendTick()).toBe('hiba');
    await q(`UPDATE dev_outreach SET updated_at = now() - interval '6 minutes'`);
    expect(await recoverStuckDevOutreach()).toMatchObject({ reconciled: 1 });
    expect(await row(id)).toMatchObject({ status: 'elkuldve', provider_thread_id: expect.stringMatching(/^sent-/) });
  });
});
