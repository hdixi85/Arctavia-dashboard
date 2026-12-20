import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { addContact, addCreator, creatorsCsv, importCreatorsCsv, listCreators, setBlocked } from '@/lib/creators';
import { linkThreadsPending } from '@/lib/games';
import { setMailProviderForTests } from '@/lib/mail';
import { DemoMailProvider } from '@/lib/mail/demo-provider';
import { ProviderTimeoutError } from '@/lib/mail/types';
import {
  approveOutreach, createOutreachDrafts, createReminderDraft, deleteTemplate, detectOutreachReplies, gapSeconds, listOutreach, listTemplates, markManualSent,
  outreachSendTick, queueOutreach, reconcileOutreach, saveTemplate, unqueueOutreach, updateOutreach,
} from '@/lib/outreach';
import { fieldsUsed, renderTemplate } from '@/lib/outreach-template';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

let userId = '', gameId = '';
beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  userId = (await q1<{ id: string }>(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`))!.id;
  await linkThreadsPending(50);
  gameId = (await q1<{ id: string }>(`SELECT id FROM games WHERE name = 'Lantern Drift'`))!.id;
});
afterEach(() => { setMailProviderForTests(undefined); delete process.env.OUTREACH_DAILY_LIMIT; });
afterAll(closePool);

const out = () => q<{ to_addrs: string[]; cc_addrs: string[]; bcc_addrs: string[]; subject: string; body_text: string }>(`SELECT to_addrs, cc_addrs, bcc_addrs, subject, body_text FROM demo_mailbox WHERE direction = 'out' AND headers->>'X-Arctavia-Send-Id' LIKE 'outreach-%' ORDER BY sent_at`);
const TPL = { name: 'Quest intro', subject: '{jatek} – for {nev}', body: 'Hi {nev},\n\nWe liked "{peldavideo}" ({peldavideo_link}).\n\n{alairas}' };
async function creator(n: string, email: string | null, video = true) {
  const c = await addCreator({ url: `https://www.youtube.com/@${n}`, name: n, followers: 10000, focus: ['vr'], ...(email ? { businessEmail: email, emailSource: `https://www.youtube.com/@${n}/about` } : {}) }, userId);
  if (video) await importCreatorsCsv(`channel_url,video_url,published,views,format,title\nhttps://www.youtube.com/@${n},https://youtu.be/${n},2026-11-01,5000,long,Best VR shooter ${n}`, userId);
  return c.id;
}

describe('sablon (tiszta függvény)', () => {
  it('kitölti a mezőket; hiányzó adat helyett látható jelölés; ismeretlen mező változatlan', () => {
    const r = renderTemplate('Hi {nev}, about {peldavideo} {JATEK} {valami}', { nev: 'Alex', jatek: 'Lantern', peldavideo: '' });
    expect(r.text).toBe('Hi Alex, about [[HIÁNYZIK: Példavideó címe]] Lantern {valami}');
    expect(r.missing).toEqual(['peldavideo']);
    expect(r.unknown).toEqual(['{valami}']);
    expect(fieldsUsed('{nev} {nev} {jatek}')).toEqual(['nev', 'jatek']);
  });
});

describe('megkeresés sablonból, csatornák, kihagyások', () => {
  it('szó szerinti sablon: mezők kitöltve, aláírás a márkáé, Márk CC-ben (levehető); hiányzó videó → jelölés és nem hagyható jóvá; AI nélkül akár 200', async () => {
    const tplId = await saveTemplate(TPL, userId);
    const a = await creator('alpha', 'biz@alpha.example');
    const b = await creator('beta', 'biz@beta.example', false);
    const r = await createOutreachDrafts([a, b], gameId, 'bemutatkozas', 'xreal', null, userId, { templateId: tplId, mode: 'sablon' });
    expect(r.created).toHaveLength(2);
    const l = await listOutreach();
    const da = l.find((d) => d.creator_id === a)!, dbb = l.find((d) => d.creator_id === b)!;
    expect(da.subject).toBe('Lantern Drift – for alpha');
    expect(da.body).toContain('We liked "Best VR shooter alpha" (https://youtu.be/alpha)');
    expect(da.body).toContain('The XREAL Games Team');          // {alairas} a választott márkáé
    expect(da.mode).toBe('sablon');
    expect(da.cc).toEqual(['mark.ablonczy@arctavia.games']);
    expect(dbb.body).toContain('[[HIÁNYZIK: Példavideó címe]]');
    await expect(approveOutreach(dbb.id, 1, userId)).rejects.toThrow(/hiányzó adat/);
    // pótlás után jóváhagyható
    const v = await updateOutreach(dbb.id, 1, { body: dbb.body.replace(/We liked[^\n]*\n/, '') , cc: [] }, userId);
    expect(await approveOutreach(dbb.id, v, userId)).toEqual({ already: false });
    expect((await listOutreach()).find((d) => d.id === dbb.id)!.cc).toEqual([]);
    // ccMark: false → nincs másolat
    const c = await creator('gamma', 'biz@gamma.example');
    await createOutreachDrafts([c], gameId, 'bemutatkozas', 'arctavia', null, userId, { templateId: tplId, mode: 'sablon', ccMark: false });
    expect((await listOutreach()).find((d) => d.creator_id === c)!.cc).toEqual([]);
    // AI-val legfeljebb 20, szó szerinti sablonnal 200
    const many = Array.from({ length: 21 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`);
    await expect(createOutreachDrafts(many, gameId, 'bemutatkozas', 'arctavia', null, userId)).rejects.toThrow(/legfeljebb 20/);
    const r2 = await createOutreachDrafts(many, gameId, 'bemutatkozas', 'arctavia', null, userId, { templateId: tplId, mode: 'sablon' });
    expect(r2.skipped).toHaveLength(21);                       // nem létező creatorok – kimaradnak, de a limit nem állította meg
  });

  it('sablon + AI: a sablon szövegéből indul (demó: személyes mondat), a mezők kitöltve', async () => {
    const tplId = await saveTemplate(TPL, userId);
    const a = await creator('delta', 'biz@delta.example');
    await createOutreachDrafts([a], gameId, 'bemutatkozas', 'arctavia', null, userId, { templateId: tplId, mode: 'sablon_ai' });
    const d = (await listOutreach())[0];
    expect(d.mode).toBe('sablon_ai');
    expect(d.body).toContain('We liked "Best VR shooter delta"');
    expect(d.body).toContain('The Arctavia Team');
    expect(d.body).not.toContain('{nev}');
  });

  it('X / Instagram: kontakt nélkül kimarad; kontakttal piszkozat, kézi küldés jelölése; 30 napon belül újra nem keressük meg; tiltólistás kimarad', async () => {
    const a = await creator('xray', null);
    const b = await creator('yankee', null);
    const blk = await creator('zulu', 'biz@zulu.example');
    await setBlocked(blk, true, 'nem kér', userId);
    await addContact(a, { kind: 'x', value: '@xray_vr', source: 'https://youtube.com/@xray/about' }, userId);
    const r = await createOutreachDrafts([a, b, blk], gameId, 'tesztkulcs', 'arctavia', null, userId, { channel: 'x' });
    expect(r.created).toHaveLength(1);
    expect(r.skipped.map((s) => s.reason).join(' ')).toMatch(/yankee: nincs X \(Twitter\)-kontaktja.*zulu: tiltólistán|zulu: tiltólistán.*yankee/s);
    const d = (await listOutreach())[0];
    expect(d).toMatchObject({ channel: 'x', to_contact: '@xray_vr', contact_url: 'https://x.com/xray_vr', cc: [] });
    expect((await queueOutreach([{ id: d.id, version: 1 }], userId)).skipped[0].reason).toMatch(/kézzel/);
    await expect(markManualSent(d.id, 1, userId)).rejects.toThrow(/hagyd jóvá/);
    await approveOutreach(d.id, 1, userId);
    await markManualSent(d.id, 1, userId);
    expect((await listOutreach())[0]).toMatchObject({ status: 'elkuldve', sent_manually: true });
    expect((await out()).length).toBe(0);                       // semmi nem ment ki e-mailben
    const again = await createOutreachDrafts([a], gameId, 'preview', 'arctavia', null, userId, { channel: 'x' });
    expect(again.skipped[0].reason).toMatch(/30 napon belül/);
  });
});

describe('küldés: sor, napi limit, szünet, külön levelek, bizonytalan kimenet, válasz', () => {
  it('jóváhagyás + sorba állítás egy lépésben; egyesével megy ki, 2–4 perc szünettel; napi limit; mindenki külön levelet kap, Márk CC-ben', async () => {
    process.env.OUTREACH_DAILY_LIMIT = '2';
    const tplId = await saveTemplate(TPL, userId);
    const ids = [await creator('one', 'biz@one.example'), await creator('two', 'biz@two.example'), await creator('three', 'biz@three.example')];
    await createOutreachDrafts(ids, gameId, 'bemutatkozas', 'arctavia', null, userId, { templateId: tplId, mode: 'sablon' });
    const l = await listOutreach();
    expect(await outreachSendTick()).toBe('nincs');               // jóváhagyás + indítás nélkül semmi nem megy ki
    const stale = l[0];
    await updateOutreach(stale.id, 1, { body: stale.body + '\nP.S.' }, userId);   // közben módosult → kimarad
    const q1r = await queueOutreach(l.map((d) => ({ id: d.id, version: 1 })), userId);
    expect(q1r.queued).toHaveLength(2);
    expect(q1r.skipped[0].reason).toMatch(/közben változott/);
    const v2 = (await listOutreach()).find((d) => d.id === stale.id)!;
    expect((await queueOutreach([{ id: v2.id, version: 2 }], userId)).queued).toHaveLength(1);

    const t0 = new Date();
    expect(await outreachSendTick(t0)).toBe('kuldve');
    expect(await outreachSendTick(new Date(t0.getTime() + 60_000))).toBe('szunet');
    expect(await outreachSendTick(new Date(t0.getTime() + 5 * 60_000))).toBe('kuldve');
    expect(await outreachSendTick(new Date(t0.getTime() + 10 * 60_000))).toBe('limit');
    const sent = await out();
    expect(sent).toHaveLength(2);
    for (const m of sent) { expect(m.to_addrs).toHaveLength(1); expect(m.cc_addrs).toEqual(['mark.ablonczy@arctavia.games']); expect(m.bcc_addrs).toEqual([]); }
    expect(new Set(sent.map((m) => m.to_addrs[0])).size).toBe(2);
    const after = await listOutreach();
    expect(after.filter((d) => d.status === 'elkuldve')).toHaveLength(2);
    expect(after.filter((d) => d.status === 'sorban')).toHaveLength(1);
    // a sorban lévő kivehető
    await unqueueOutreach(after.find((d) => d.status === 'sorban')!.id, userId);
    expect((await listOutreach()).filter((d) => d.status === 'jovahagyva')).toHaveLength(1);
    expect(gapSeconds('a')).toBeGreaterThanOrEqual(120);
    expect(gapSeconds('a')).toBeLessThanOrEqual(240);
  });

  it('sorba állítás után tiltólistára került → nem megy ki; időtúllépés → ellenőrizendő, visszaellenőrzés, nincs automatikus újraküldés', async () => {
    const tplId = await saveTemplate(TPL, userId);
    const a = await creator('blk', 'biz@blk.example');
    const b = await creator('slow', 'biz@slow.example');
    await createOutreachDrafts([a, b], gameId, 'bemutatkozas', 'arctavia', null, userId, { templateId: tplId, mode: 'sablon', ccMark: false });
    const l = await listOutreach();
    await queueOutreach(l.map((d) => ({ id: d.id, version: 1 })), userId);
    await setBlocked(a, true, 'kérte', userId);
    const demo = new DemoMailProvider();
    let calls = 0;
    setMailProviderForTests(Object.assign(Object.create(demo), {
      send: async (m: Parameters<DemoMailProvider['send']>[0]) => { calls++; await demo.send(m); throw new ProviderTimeoutError(); },
      findSentByMarker: (mk: string) => demo.findSentByMarker(mk),
    }));
    const t = Date.now();
    await outreachSendTick(new Date(t));
    await outreachSendTick(new Date(t + 10 * 60_000));
    const s = await listOutreach();
    expect(s.find((d) => d.creator_id === a)).toMatchObject({ status: 'sikertelen' });
    expect(s.find((d) => d.creator_id === a)!.last_error).toMatch(/tiltólist/);
    const slow = s.find((d) => d.creator_id === b)!;
    expect(slow.status).toBe('ellenorizendo');
    expect(await outreachSendTick(new Date(t + 20 * 60_000))).toBe('nincs');   // nem küldi újra magától
    expect(calls).toBe(1);
    expect(await reconcileOutreach(slow.id, userId)).toEqual({ sent: true });
    expect((await listOutreach()).find((d) => d.id === slow.id)!.status).toBe('elkuldve');
  });

  it('válasz felismerése (a csapat saját levele nem számít); 7 nap után emlékeztető-piszkozat; a válasz nélküli szál nem kerül a Levelek közé', async () => {
    const tplId = await saveTemplate(TPL, userId);
    const a = await creator('reply', 'biz@reply.example');
    const b = await creator('quiet', 'biz@quiet.example');
    await createOutreachDrafts([a, b], gameId, 'bemutatkozas', 'arctavia', null, userId, { templateId: tplId, mode: 'sablon' });
    await queueOutreach((await listOutreach()).map((d) => ({ id: d.id, version: 1 })), userId);
    const t = Date.now() - 9 * 86400_000;
    await outreachSendTick(new Date(t)); await outreachSendTick(new Date(t + 10 * 60_000));
    const l = await listOutreach();
    const da = l.find((d) => d.creator_id === a)!;
    const th = (await q1<{ id: string }>(`INSERT INTO mail_threads (provider, provider_thread_id, subject) VALUES ('demo', $1, 'x') RETURNING id`, [da.provider_thread_id!]))!.id;
    await q(`INSERT INTO mail_messages (thread_id, provider_message_id, direction, from_addr, sent_at) VALUES ($1, 'm-team', 'in', 'mark.ablonczy@arctavia.games', now())`, [th]);
    expect(await detectOutreachReplies()).toBe(0);                // Márk válasza a CC-ben nem a creator válasza
    await q(`INSERT INTO mail_messages (thread_id, provider_message_id, direction, from_addr, sent_at) VALUES ($1, 'm-creator', 'in', 'biz@reply.example', now())`, [th]);
    expect(await detectOutreachReplies()).toBe(1);
    const after = await listOutreach();
    expect(after.find((d) => d.creator_id === a)).toMatchObject({ status: 'valaszolt', reply_thread_id: th });
    let quiet = after.find((d) => d.creator_id === b)!;
    // 2026-12-20: a gomb is a creator-utánkövetés szabálya szerint (Dani 2026-12-19: egy, a 12. napon) – 9 nap után még nem
    expect(quiet.reminder_due).toBe(false);
    await expect(createReminderDraft(quiet.id, userId)).rejects.toThrow(/12 nappal/);
    await q(`UPDATE outreach_drafts SET sent_at = sent_at - interval '4 days' WHERE id = $1`, [quiet.id]);
    quiet = (await listOutreach()).find((d) => d.id === quiet.id)!;
    expect(quiet.reminder_due).toBe(true);
    const rid = await createReminderDraft(quiet.id, userId);
    expect((await q1<{ goal: string }>(`SELECT goal FROM outreach_drafts WHERE id = $1`, [rid]))!.goal).toBe('utankovetes');
    const rem = (await listOutreach()).find((d) => d.id === rid)!;
    expect(rem).toMatchObject({ status: 'piszkozat', channel: 'email', to_email: 'biz@quiet.example' });
    expect(rem.subject).toMatch(/^Re: /);
    expect((await listOutreach()).find((d) => d.id === quiet.id)!.reminder_due).toBe(false);
    await expect(createReminderDraft(quiet.id, userId)).rejects.toThrow(/már van nyitott/);
    // a válasz nélküli, csak kimenő szálat a szinkron kihagyja
    const { ingestThread } = await import('@/lib/inbox');
    const r = await ingestThread('demo', { providerThreadId: quiet.provider_thread_id!, subject: quiet.subject, messages: [{ providerMessageId: 'x1', rfc822MessageId: null, direction: 'out', from: 'info@arctavia.games',
      fromName: 'Arctavia', to: [quiet.to_email!], cc: [], bcc: [], replyTo: null, subject: quiet.subject, bodyText: quiet.body, sentAt: new Date(), attachments: [] }] } as never);
    expect(r.skipped).toBe(true);
  });
});

describe('Creator-lista: szűrők, kontaktok, CSV-export; sablonok', () => {
  it('méretsáv, medián, releváns videó, aktivitás; CSV csatornánként, üres cella a hiányzó adat', async () => {
    const big = await addCreator({ url: 'https://www.youtube.com/@big', name: 'Big', followers: 500000, focus: ['gaming'] }, userId);
    const small = await addCreator({ url: 'https://www.youtube.com/@small', name: 'Small', followers: 8000, focus: ['vr'] }, userId);
    await addCreator({ url: 'https://www.tiktok.com/@small', name: 'Small', followers: 20000, creatorId: small.id }, userId);
    const vids = Array.from({ length: 6 }, (_, i) => `https://www.youtube.com/@small,https://youtu.be/s${i},2026-11-${String(10 + i).padStart(2, '0')},${1000 + i * 100},long,Lantern Drift VR gameplay ${i}`).join('\n');
    await importCreatorsCsv(`channel_url,video_url,published,views,format,title\n${vids}\nhttps://www.youtube.com/@big,https://youtu.be/b1,2026-06-01,90000,long,Minecraft`, userId);
    await addContact(small.id, { kind: 'instagram', value: '@small.vr' }, userId);
    const now = new Date('2026-12-03T12:00:00Z');
    const band = await listCreators({ minFollowers: 10000, maxFollowers: 100000 }, now);
    expect(band.items.map((c) => c.name)).toEqual(['Small']);        // a TikTok-csatornája esik a sávba (nincs összeadás)
    expect((await listCreators({ minMedian: 1000 }, now)).items.map((c) => c.name)).toEqual(['Small']);
    const rel = await listCreators({ gameId, relevant: true }, now);
    expect(rel.items.map((c) => c.name)).toEqual(['Small']);
    expect(rel.items[0].relevant).toBe(6);
    expect((await listCreators({ active: true }, now)).items.map((c) => c.name)).toEqual(['Small']);
    expect((await listCreators({ genre: 'minecraft', relevant: true }, now)).items.map((c) => c.name)).toEqual(['Big']);
    const all = await listCreators({ gameId }, now);
    expect(all.items.find((c) => c.name === 'Small')!.contacts[0]).toMatchObject({ kind: 'instagram', url: 'https://www.instagram.com/small.vr/' });
    const csv = creatorsCsv(all.items);
    expect(csv.startsWith('﻿Rang;Név;')).toBe(true);
    const lines = csv.trim().split('\r\n');
    expect(lines).toHaveLength(1 + 3);                               // fejléc + Small/YouTube + Small/TikTok + Big/YouTube
    expect(lines.find((l) => l.includes('tiktok'))).toContain(';20000;');
    expect(lines.find((l) => l.includes('Big'))!.split(';')[12]).toBe('');   // nincs mért átlag → üres, nem 0
    expect(big.id).toBeTruthy();
  });

  it('sablon mentése, szerkesztése, törlése', async () => {
    const id = await saveTemplate(TPL, userId);
    await saveTemplate({ ...TPL, id, name: 'Új név' }, userId);
    const own = async () => (await listTemplates()).filter((t) => !t.name.startsWith('Kezdő – '));   // a 093-as kezdő sablonok nélkül
    expect((await own()).map((t) => t.name)).toEqual(['Új név']);
    await expect(saveTemplate({ ...TPL, body: ' ' }, userId)).rejects.toThrow(/nevet és szöveget/);
    await deleteTemplate(id, userId);
    expect(await own()).toEqual([]);
  });
});
