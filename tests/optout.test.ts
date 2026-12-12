import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { addCreator, importCreatorsCsv } from '@/lib/creators';
import { createFollowUps } from '@/lib/followup';
import { linkThreadsPending } from '@/lib/games';
import { syncInbox } from '@/lib/inbox';
import { setMailProviderForTests } from '@/lib/mail';
import {
  addOptout, creatorOptedOut, decideOptout, detectOptOut, listOptouts, newPartOf, normalizePattern, optedOutAmong, pendingOptoutCount, removeOptout, scanThreadForOptOuts,
} from '@/lib/optout';
import { approveOutreach, createOutreachDrafts, createReminderDraft, outreachSendTick, queueOutreach, saveTemplate } from '@/lib/outreach';
import { approveAndSend, batchPrepare, preview, resetSendAsCache } from '@/lib/send';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

describe('felismerés (tiszta függvények)', () => {
  it('első személyű kérések angolul és magyarul', () => {
    const yes = [
      'Hi, please unsubscribe me from these emails.',
      'Please remove me from your mailing list.',
      'Take me off your list, thanks.',
      "Please don't contact me again.",
      'Stop emailing me about games.',
      'I would like to unsubscribe.',
      'opt me out please',
      'No more emails please.',
      'unsubscribe',
      'STOP',
      'Kérem, töröljenek a levelezőlistájukról.',
      'Ne keressenek többet ezzel.',
      'Nem kérek több levelet.',
      'Leiratkozni szeretnék.',
    ];
    for (const t of yes) expect(detectOptOut(t), t).not.toBeNull();
  });
  it('nem kérés: hírlevél-lábléc, „ne habozz keresni”, idézett szöveg, aláírás alatti rész', () => {
    const no = [
      'To unsubscribe from this newsletter, click here.',
      "Don't hesitate to contact me if you have questions.",
      'Thanks! Here is the build.\n\n> Please unsubscribe me\n> from the list',
      'Sounds great, see you Monday.\n\nOn Tue, Dec 8, 2026 at 10:00 Anna <anna@x.example> wrote:\nPlease remove me from your mailing list.',
      'Köszönöm, holnap küldöm.\n\n2026. dec. 8., k 10:00 Anna <anna@x.example> írta:\nNe keressenek többet.',
      'Great game!\n-- \nYou can unsubscribe me any time, said nobody',
      'We are interested in a publishing deal.',
      'Kérem, keressenek holnap.',
    ];
    for (const t of no) expect(detectOptOut(t), t).toBeNull();
  });
  it('a felismert mondatot adja vissza (max. 200 karakter)', () => {
    expect(detectOptOut('Hello team,\nThanks for the email. Please remove me from your mailing list. Best, Anna'))
      .toBe('Please remove me from your mailing list. Best, Anna');
    expect(detectOptOut('x'.repeat(50) + ' please unsubscribe me ' + 'y'.repeat(300))!.length).toBeLessThanOrEqual(200);
    expect(newPartOf('Új rész\n> régi\nFrom: valaki\nrégi')).toBe('Új rész');
  });
  it('cím / domain ellenőrzése: ingyenes levelező és saját csapat domainje nem tiltható', () => {
    expect(normalizePattern('  Anna@Studio.COM ')).toBe('anna@studio.com');
    expect(normalizePattern('@Studio.com')).toBe('@studio.com');
    expect(normalizePattern('studio.com')).toBe('@studio.com');
    expect(normalizePattern('mailto:bob@x.example')).toBe('bob@x.example');
    expect(normalizePattern('jane@gmail.com')).toBe('jane@gmail.com');
    expect(() => normalizePattern('@gmail.com')).toThrow(/Ingyenes/);
    expect(() => normalizePattern('@arctavia.games')).toThrow(/csapat/);
    expect(() => normalizePattern('mark.ablonczy@arctavia.games')).toThrow(/Csapattag/);
    expect(() => normalizePattern('nem cim')).toThrow();
  });
});

let userId = '', gameId = '';
beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  resetSendAsCache();
  userId = (await q1<{ id: string }>(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`))!.id;
});
afterEach(() => { setMailProviderForTests(undefined); });
afterAll(closePool);

let seq = 0;
async function inbound(th: string, from: string, subject: string, body: string, headers: Record<string, string> = {}) {
  const id = `oo-${Date.now()}-${seq++}`;
  await q(`INSERT INTO demo_mailbox (provider_message_id, provider_thread_id, direction, from_addr, from_name, to_addrs, cc_addrs, subject, body_text, attachments, headers, sent_at)
           VALUES ($1,$2,'in',$3,'X','{info@arctavia.games}','{}',$4,$5,'[]',$6, now())`, [id, th, from, subject, body, JSON.stringify({ 'Message-ID': `<${id}@demo.example>`, ...headers })]);
  await syncInbox();
  return (await q1<{ id: string }>(`SELECT id FROM mail_threads WHERE subject = $1`, [subject]))!.id;
}

describe('javaslat a bejövő levélből', () => {
  it('felismert kérés → javaslat + értesítés; hírlevél és csapattag levele nem; ugyanabból a levélből csak egyszer', async () => {
    const t = await inbound('oo-1', 'anna@studio.example', 'Re: Lantern Drift for your channel', 'Please remove me from your mailing list.');
    const list = await listOptouts();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ pattern: 'anna@studio.example', status: 'javaslat', source: 'valasz', excerpt: 'Please remove me from your mailing list.', thread_id: t });
    expect(await pendingOptoutCount()).toBe(1);
    expect(await optedOutAmong(['anna@studio.example'])).toEqual([]);     // javaslat még nem tilt
    const notes = await q<{ user_id: string }>(`SELECT user_id FROM notifications WHERE title = 'Leiratkozási kérés érkezett'`);
    expect(notes).toHaveLength(2);                                          // Admin + Csapattag (Márk)
    expect(await scanThreadForOptOuts(t)).toBe(0);                          // nem duplikál

    await inbound('oo-2', 'news@letters.example', 'Weekly news', 'Please unsubscribe me', { 'List-Unsubscribe': '<mailto:u@letters.example>' });
    const t3 = await inbound('oo-3', 'mark.ablonczy@arctavia.games', 'Belső', 'Ne keressenek többet, írd meg nekik.');
    await q(`UPDATE mail_messages SET direction = 'in' WHERE thread_id = $1`, [t3]);   // akkor is, ha bejövőként tárolódna
    expect(await scanThreadForOptOuts(t3)).toBe(0);
    expect(await pendingOptoutCount()).toBe(1);
  });

  it('elvetett javaslat ugyanabból a levélből nem jön újra; jóváhagyás után tilt', async () => {
    const t = await inbound('oo-4', 'bob@press.example', 'Coverage request', 'Stop emailing me.');
    const [s] = await listOptouts();
    await decideOptout(s.id, false, userId);
    expect(await scanThreadForOptOuts(t)).toBe(0);
    await expect(decideOptout(s.id, true, userId)).rejects.toMatchObject({ code: 'NOT_PENDING' });
    // új levél ugyanattól → új javaslat, jóváhagyható
    await q(`INSERT INTO demo_mailbox (provider_message_id, provider_thread_id, direction, from_addr, from_name, to_addrs, cc_addrs, subject, body_text, attachments, headers, sent_at)
      VALUES ('oo-4b', 'oo-4', 'in', 'bob@press.example', 'Bob', '{info@arctavia.games}', '{}', 'Coverage request', 'I said: do not contact me.', '[]', '{"Message-ID":"<oo-4b@demo.example>"}', now() + interval '1 minute')`);
    await syncInbox();
    const s2 = (await listOptouts()).find((x) => x.status === 'javaslat')!;
    await decideOptout(s2.id, true, userId);
    expect(await optedOutAmong(['Bob@Press.example', 'other@press.example'])).toEqual(['bob@press.example']);
    expect((await q(`SELECT 1 FROM audit_log WHERE action IN ('optout_suggested', 'optout_rejected', 'optout_approved')`)).length).toBe(4);
  });
});

describe('kézi kezelés', () => {
  it('felvétel (cím és domain), dupla felvétel, javaslat kézi felvétele jóváhagyja, levétel', async () => {
    const id = await addOptout('@bigstudio.example', 'telefonon kérte', userId);
    expect(await optedOutAmong(['ceo@bigstudio.example', 'x@other.example'])).toEqual(['ceo@bigstudio.example']);
    await expect(addOptout('@BigStudio.example', '', userId)).rejects.toMatchObject({ code: 'EXISTS' });
    await inbound('oo-5', 'zed@indie.example', 'Hello', 'Unsubscribe me please');
    const sug = (await listOptouts()).find((x) => x.status === 'javaslat')!;
    expect(await addOptout('zed@indie.example', '', userId)).toBe(sug.id);
    expect((await listOptouts()).find((x) => x.id === sug.id)!.status).toBe('aktiv');
    await removeOptout(id, userId);
    expect(await optedOutAmong(['ceo@bigstudio.example'])).toEqual([]);
    await expect(removeOptout(id, userId)).rejects.toMatchObject({ code: 'NOT_ACTIVE' });
    expect(await addOptout('@bigstudio.example', '', userId)).not.toBe(id);   // újra felvehető
  });
});

describe('küldés leiratkozott címzettnek', () => {
  async function anyDraft() {
    const d = await q1<{ id: string; version: number; last_message_id: string; to_addrs: string[] }>(`SELECT d.id, d.version, t.last_message_id, d.to_addrs FROM drafts d
      JOIN mail_threads t ON t.id = d.thread_id WHERE d.status = 'aktiv' AND t.subject ILIKE '%Rustwood%'`);
    return d!;
  }
  it('válasz: kötegben nem; egyedi nézetből csak megerősítéssel – a megerősítés rögzítve', async () => {
    const d = await anyDraft();
    const before = (await preview(d.id))!;
    expect(before.optedOut).toEqual([]);
    await addOptout(d.to_addrs[0], '', userId);
    const pv = (await preview(d.id))!;
    expect(pv.optedOut).toEqual([d.to_addrs[0]]);
    expect(pv.individualReasons).toContain('leiratkozott');
    expect((await batchPrepare([d.id]))[0].eligible).toBe(false);
    const base = { userId, draftId: d.id, version: d.version, expectedLastMessageId: d.last_message_id };
    expect(await approveAndSend({ ...base, idempotencyKey: 'ookey-koteg-000001', mode: 'koteg' })).toMatchObject({ ok: false, code: 'INDIVIDUAL_REQUIRED' });
    expect(await approveAndSend({ ...base, idempotencyKey: 'ookey-egyedi-00001', mode: 'egyedi' })).toMatchObject({ ok: false, code: 'OPTED_OUT' });
    expect(await approveAndSend({ ...base, idempotencyKey: 'ookey-egyedi-00002', mode: 'egyedi', optOutAck: ['valaki@mas.example'] })).toMatchObject({ ok: false, code: 'OPTED_OUT' });
    const r = await approveAndSend({ ...base, idempotencyKey: 'ookey-egyedi-00003', mode: 'egyedi', optOutAck: [d.to_addrs[0].toUpperCase()] });
    expect(r, JSON.stringify(r)).toMatchObject({ ok: true, status: 'elkuldve' });
    expect((await q1<{ optout_ack: string[] }>(`SELECT optout_ack FROM send_approvals WHERE draft_id = $1`, [d.id]))!.optout_ack).toEqual([d.to_addrs[0]]);
  });

  it('utánkövetés nem készül leiratkozott címzettnek (és nem kerül újra sorra)', async () => {
    const reset = async () => {
      await q(`UPDATE drafts SET status = 'elvetve' WHERE source = 'utankovetes' AND status = 'aktiv'`);
      await q(`UPDATE mail_threads SET state = 'megvalaszolva', followup_for_message_id = NULL, followup_count = 0 WHERE subject ILIKE '%' AND id IN (SELECT thread_id FROM drafts WHERE source = 'utankovetes')`);
    };
    const fu = await q1<{ thread_id: string; to_addrs: string[] }>(`SELECT thread_id, to_addrs FROM drafts WHERE source = 'utankovetes' AND status = 'aktiv'`);
    expect(fu).not.toBeNull();
    await reset();
    expect((await createFollowUps()).created).toBe(1);                         // leiratkozás nélkül készül
    await reset();
    await addOptout(fu!.to_addrs[0], '', userId);
    expect((await createFollowUps()).created).toBe(0);
    expect((await q1<{ f: string | null; l: string }>(`SELECT followup_for_message_id AS f, last_message_id AS l FROM mail_threads WHERE id = $1`, [fu!.thread_id]))).toSatisfy((r: { f: string | null; l: string } | null) => !!r && r.f === r.l);
    expect((await createFollowUps()).created).toBe(0);
  });
});

describe('creator-megkeresés leiratkozott creatornak', () => {
  async function creator(n: string, email: string) {
    const c = await addCreator({ url: `https://www.youtube.com/@${n}`, name: n, followers: 10000, focus: ['vr'], businessEmail: email, emailSource: `https://www.youtube.com/@${n}/about` }, userId);
    await importCreatorsCsv(`channel_url,video_url,published,views,format,title\nhttps://www.youtube.com/@${n},https://youtu.be/${n},2026-11-01,5000,long,Best VR shooter ${n}`, userId);
    return c.id;
  }
  beforeEach(async () => {
    await linkThreadsPending(50);
    gameId = (await q1<{ id: string }>(`SELECT id FROM games WHERE name = 'Lantern Drift'`))!.id;
  });
  it('nem készül piszkozat; a már elkészült nem hagyható jóvá, nem állítható sorba, a sorból sem megy ki; emlékeztető sem', async () => {
    const tpl = await saveTemplate({ name: 'T', subject: '{jatek} – for {nev}', body: 'Hi {nev},\n\nWe liked "{peldavideo}".\n\n{alairas}' }, userId);
    const a = await creator('alpha', 'biz@alpha.example');
    const b = await creator('beta', 'biz@beta.example');
    await addOptout('biz@alpha.example', '', userId);
    expect(await creatorOptedOut(a)).toBe('biz@alpha.example');
    const r = await createOutreachDrafts([a, b], gameId, 'bemutatkozas', 'arctavia', null, userId, { templateId: tpl, mode: 'sablon' });
    expect(r.created).toHaveLength(1);
    expect(r.skipped[0].reason).toMatch(/leiratkozott \(biz@alpha\.example\)/);

    // beta piszkozatát jóváhagyták, utána leiratkozik (egész domainnel): sorba sem állítható
    const [bd] = r.created;
    const v = (await q1<{ version: number }>(`SELECT version FROM outreach_drafts WHERE id = $1`, [bd]))!.version;
    await approveOutreach(bd, v, userId);
    await addOptout('@beta.example', '', userId);
    await expect(approveOutreach(bd, v, userId)).rejects.toMatchObject({ code: 'OPTED_OUT' });
    const qs = await queueOutreach([{ id: bd, version: v }], userId);
    expect(qs.queued).toEqual([]);
    expect(qs.skipped[0].reason).toMatch(/leiratkozott \(biz@beta\.example\)/);
    expect((await q1<{ status: string }>(`SELECT status FROM outreach_drafts WHERE id = $1`, [bd]))!.status).toBe('jovahagyva');

    // ha már sorban volt, a worker sem küldi el
    const leave = (await listOptouts()).find((x) => x.pattern === '@beta.example')!;
    await removeOptout(leave.id, userId);
    expect((await queueOutreach([{ id: bd, version: v }], userId)).queued).toEqual([bd]);
    await addOptout('biz@beta.example', '', userId);
    expect(await outreachSendTick()).toBe('hiba');
    const row = await q1<{ status: string; last_error: string }>(`SELECT status, last_error FROM outreach_drafts WHERE id = $1`, [bd]);
    expect(row).toMatchObject({ status: 'sikertelen', last_error: 'Közben leiratkozott (biz@beta.example) – nem küldtük el.' });
    expect((await q(`SELECT 1 FROM demo_mailbox WHERE direction = 'out' AND 'biz@beta.example' = ANY(to_addrs)`)).length).toBe(0);

    // emlékeztető elküldött megkereséshez sem készül
    await q(`UPDATE outreach_drafts SET status = 'elkuldve', sent_at = now() WHERE id = $1`, [bd]);
    await expect(createReminderDraft(bd, userId)).rejects.toMatchObject({ code: 'OPTED_OUT' });
  });
});
