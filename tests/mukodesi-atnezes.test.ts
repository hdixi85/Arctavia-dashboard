import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../scripts/env';
import { autoBlockNow, autoSendTick } from '@/lib/autonomy';
import { ingestCoach, requestCoach, requestCommand } from '@/lib/coach';
import { closePool, pool, q, q1 } from '@/lib/db';
import { documentLegal, legalTerms } from '@/lib/draft-tags';
import { headerAddrs } from '@/lib/email';
import { processThread, syncInbox, threadAction, unseenInMailbox, wakeSnoozed } from '@/lib/inbox';
import { createIngestKey, pendingForChat } from '@/lib/ingest';
import { chooseLead, leadChoiceTick, undoLead } from '@/lib/lead-choice';
import { GmailProvider } from '@/lib/mail/gmail-provider';
import { autoCloseQuiet } from '@/lib/maintenance';
import { MISSED_INBOUND_SQL, reopenMissedOnce } from '@/lib/missed-inbound';
import { readyDrafts } from '@/lib/overview';
import { recordSent } from '@/lib/outreach';
import { decide } from '@/lib/publisher-score';
import { approveAndSend, preview, recoverStuckJobs, resetSendAsCache } from '@/lib/send';
import { classifyReply } from '@/lib/voice/actions';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';
import { scoreSeedPitches } from './_scored-pitches';

/** Működési átnézés, 1. csomag (Dani 2026-12-28: „Igen javitsd ki az elso csomagot”): elsikló levelek, tévesen magától kimenő levelek, kétszer küldés. Kitalált nevek. */
type Th = { id: string; provider_thread_id: string; state: string; unread: boolean; draft: string | null; version: number; ai_pending_at: string | null };
let dani: { id: string; role: 'admin' }, keyId = '';
const SUBJ = 'Publishing pitch: Lantern Drift (PC/VR co-op)';
const BODY = 'Hi,\n\nThank you for sending this over. We will take a look and get back to you.\n\nBest regards,\nThe Arctavia Team';
const T = async () => (await q1<Th>(`SELECT t.*, d.id AS draft, d.version FROM mail_threads t LEFT JOIN drafts d ON d.thread_id = t.id AND d.status = 'aktiv' WHERE t.subject = $1`, [SUBJ]))!;
const outs = async () => (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM demo_mailbox WHERE provider_message_id LIKE 'demo-out-%'`))!.n;
const mailIn = (pt: string, body: string, secsAgo = 0, subject = SUBJ) => q(`INSERT INTO demo_mailbox (provider_message_id, provider_thread_id, direction, from_addr, from_name, to_addrs, subject, body_text, sent_at, unread)
  VALUES ($1,$2,'in','mira@brightmoth.example','Mira',ARRAY['info@arctavia.games'],$3,$4, now() - make_interval(secs => $5), true)`, ['pr-' + randomUUID(), pt, subject, body, secsAgo]);
const live = (k: string) => q(`UPDATE autonomy_categories SET mode = 'auto', dry_run = false, changed_by = $2, changed_at = now() WHERE key = $1`, [k, dani.id]);
const rdy = async (id: string, cat = 'koszono', body = BODY) => { await live(cat);
  await q(`UPDATE drafts SET body = $2, auto_category = $3, edited = false, risk_flags = '{}', tags = '{}', decision_deadline = NULL, updated_at = now() - interval '1 hour' WHERE thread_id = $1 AND status = 'aktiv'`, [id, body, cat]); };
const send = async (t: Th) => { const p = (await preview(t.draft!))!; return approveAndSend({ userId: dani.id, draftId: t.draft!, version: p.version, expectedLastMessageId: p.expectedLastMessageId, idempotencyKey: randomUUID(), mode: 'egyedi' }); };

beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false); await seed(false); await scoreSeedPitches(); resetSendAsCache();
  dani = (await q1<{ id: string; role: 'admin' }>(`SELECT id, role FROM users WHERE email = 'dani@arctavia.games'`))!;
  keyId = (await createIngestKey(dani.id, 't')).id;
}, 60_000);
afterEach(() => { vi.unstubAllGlobals(); });
afterAll(closePool);

describe('Elsikló partnerlevél', () => {
  it('a küldésünk előtt írt, de csak utána bekerült levél újra megnyitja a levelezést, olvasatlan marad, és a Claude megkapja', async () => {
    const t = await T(); await rdy(t.id);
    await mailIn(t.provider_thread_id, 'One more question: do you still want the build?', 20);
    expect(await unseenInMailbox(t.id)).toBe(true);
    expect(await autoSendTick()).toMatchObject({ sent: 0 });   // magától addig nem megy ki, amíg az app nem látta az új levelet
    expect((await send(t)).status).toBe('elkuldve');
    await syncInbox();
    const a = await T();
    expect(a).toMatchObject({ state: 'valaszra_var', unread: true });
    const p = (await pendingForChat()).threads.find((x) => x.providerThreadId === t.provider_thread_id) as { lateInbound?: boolean } | undefined;
    expect(p?.lateInbound).toBe(true);
    expect(await q(`SELECT 1 FROM notifications WHERE user_id = $1 AND title LIKE 'Egyszerre írtatok%' AND url = '/levelek/' || $2`, [dani.id, t.id])).toHaveLength(1);
  }, 60_000);
  it('régi elsiklott levelezés egyszer újranyílik; az egyszerre betöltött levelek és a már megválaszolt levél nem', async () => {
    const t = await T();
    expect(await q(`SELECT id FROM mail_threads t WHERE ${MISSED_INBOUND_SQL('t')}`)).toHaveLength(0);
    const add = (dir: string, sent: string, created: string) => q(`INSERT INTO mail_messages (thread_id, provider_message_id, direction, from_addr, from_name, to_addrs, cc_addrs, bcc_addrs, subject, body_text, attachments, is_automated, sent_at, created_at)
      VALUES ($1, $2, $3, $4, '', $5, '{}', '{}', 'x', 'Do you still want the build?', '[]', false, now() - $6::interval, now() - $7::interval)`,
    [t.id, randomUUID(), dir, dir === 'in' ? 'mira@brightmoth.example' : 'info@arctavia.games', [dir === 'in' ? 'info@arctavia.games' : 'mira@brightmoth.example'], sent, created]);
    await q(`UPDATE mail_messages SET sent_at = now() - interval '3 days', created_at = now() - interval '3 days' WHERE thread_id = $1`, [t.id]);
    await add('out', '1 day', '1 day'); await add('in', '1 day 1 minute', '23 hours');
    await q(`UPDATE mail_threads SET state = 'megvalaszolva', last_message_id = (SELECT id FROM mail_messages WHERE thread_id = $1 ORDER BY sent_at DESC LIMIT 1), last_message_at = now() - interval '1 day' WHERE id = $1`, [t.id]);
    await q(`UPDATE drafts SET status = 'elkuldve' WHERE thread_id = $1`, [t.id]);
    expect(await reopenMissedOnce()).toBe(1);
    expect((await T()).state).toBe('valaszra_var');
    expect(await reopenMissedOnce()).toBe(0);
    await add('out', '1 minute', '1 minute');   // megválaszoltuk
    await processThread(t.id);
    expect(await q(`SELECT id FROM mail_threads t WHERE ${MISSED_INBOUND_SQL('t')}`)).toHaveLength(0);
  }, 60_000);
  it('visszaellenőrzött küldés: a közben jött levél megválaszolatlan és olvasatlan marad', async () => {
    const t = await T(); await q(`UPDATE drafts SET to_addrs = to_addrs || ARRAY['timeout@brightmoth.example'], risk_flags = '{}' WHERE id = $1`, [t.draft]);
    expect((await send(t)).status).toBe('ellenorzes_alatt');
    await mailIn(t.provider_thread_id, 'Thanks! Can you play it on Quest 3?', -1);
    await new Promise((r) => setTimeout(r, 1200)); await syncInbox();
    await q(`UPDATE send_jobs SET updated_at = now() - interval '6 minutes'`);
    expect(await recoverStuckJobs()).toMatchObject({ reconciled: 1 });
    expect(await T()).toMatchObject({ state: 'valaszra_var', unread: true });
  }, 60_000);
});

describe('Ami magától nem mehet ki', () => {
  it('sikertelen vagy csak kérdéssel visszatérő átírás után a régi szöveg emberre vár; a közös utasítás is megállítja', async () => {
    const t = await T(); await rdy(t.id);
    expect(await autoBlockNow(t.draft!)).toEqual([]);
    const id = await requestCoach(t.id, 'Kérdezd meg, hányan játszhatják.', dani);
    expect(await autoBlockNow(t.draft!)).toEqual(['coach']);
    await ingestCoach({ items: [{ requestId: id, answer: 'Co-op vagy PvP játékosszámra gondolsz?', drafts: [] }] }, keyId);
    expect(await autoBlockNow(t.draft!)).toEqual(['coach_nincs']);
    await q(`DELETE FROM coach_requests`);
    await requestCommand('Januárban jelentkezünk, addig ne menjen ki.', dani, [t.id]);
    expect(await autoBlockNow(t.draft!)).toEqual(['coach']);
    await q(`UPDATE coach_requests SET targets = '{}'`);
    expect(await autoBlockNow(t.draft!)).toEqual(['coach']);
    await autoSendTick();
    expect(await outs()).toBe(0);
  }, 60_000);
  it('szerződés az előző levélben, a tárgyban vagy a mellékletben; „exclusively on Quest” és a pitch deck szövege nem állít meg', async () => {
    const t = await T(); await rdy(t.id);
    const inId = (await q1<{ id: string }>(`SELECT last_inbound_id AS id FROM mail_threads WHERE id = $1`, [t.id]))!.id;
    await q(`INSERT INTO mail_messages (thread_id, provider_message_id, direction, from_addr, from_name, to_addrs, cc_addrs, bcc_addrs, subject, body_text, attachments, is_automated, sent_at) VALUES
      ($1, 'elozo', 'in', 'mira@brightmoth.example', '', ARRAY['info@arctavia.games'], '{}', '{}', 'x', 'We would only sign an exclusivity deal.', '[]', false, (SELECT sent_at - interval '1 minute' FROM mail_messages WHERE id = $2))`, [t.id, inId]);
    expect(await autoBlockNow(t.draft!)).toEqual(['jogi']);
    await q(`UPDATE mail_messages SET body_text = 'The game launches exclusively on Quest.' WHERE provider_message_id = 'elozo'`);
    expect(await autoBlockNow(t.draft!)).toEqual([]);
    await q(`UPDATE mail_messages SET attachments = '[{"name":"NDA_LanternDrift.pdf","size":10,"mimeType":"application/pdf"}]' WHERE id = $1`, [inId]);
    expect(await autoBlockNow(t.draft!)).toEqual(['jogi']);
    await q(`UPDATE mail_messages SET attachments = '[]' WHERE id = $1`, [inId]);
    await q(`INSERT INTO attachment_texts (message_id, name, pages, text, status) VALUES ($1, 'deck.pdf', 3, 'Exclusive boss fights. Our team has an agreement on tone.', 'kesz')`, [inId]);
    expect(await autoBlockNow(t.draft!)).toEqual([]);
    await q(`UPDATE attachment_texts SET text = 'This Agreement is made between the parties.'`);
    expect(await autoBlockNow(t.draft!)).toEqual(['jogi']);
    expect(legalTerms('Heads of terms attached', '')).toBe(true);
    for (const s of ['MOU', 'IP rights', 'a buyout', 'exkluzív kiadás', 'megállapodás-tervezet', 'N.D.A. first']) expect(legalTerms(s), s).toBe(true);
    expect(legalTerms('exclusively on Quest, contractor, amount')).toBe(false);
    expect(documentLegal(['Pitch deck: exclusive levels'])).toBe(false);
  }, 60_000);
  it('„Nem kell” után köszönő levél nem megy ki; eldöntetlen leiratkozási kérésnél semmi', async () => {
    const t = await T(); await rdy(t.id);
    await decide(t.id, 'nem_kell', 'Nem illik hozzánk.', dani.id);
    expect(await autoBlockNow(t.draft!)).toEqual(['mar_nem_kell']);
    await q(`DELETE FROM publisher_decisions`);
    await q(`INSERT INTO contact_optouts (pattern, status, source, thread_id) VALUES ('mira@brightmoth.example', 'javaslat', 'valasz', $1)`, [t.id]);
    expect(await autoBlockNow(t.draft!)).toEqual(['leiratkozas']);
  }, 60_000);
  it('a visszavont elutasítás nem megy ki; „Kell” döntés leállítja a folyamatban lévőt; a későbbre tett levél ébredéskor emberre vár', async () => {
    const t = await T(); await rdy(t.id, 'elutasitas', 'Hi,\n\nThank you for sharing your game. It is not a fit for our portfolio right now. Best of luck!\n\nThe Arctavia Team');
    await q(`UPDATE publisher_scores SET prescreen = 'nem_ment_at' WHERE thread_id = $1`, [t.id]);
    await chooseLead(t.id, 'elutasit', dani); await undoLead(t.id, dani); await autoSendTick();
    expect(await outs()).toBe(0);
    await q(`UPDATE drafts SET auto_category = 'elutasitas' WHERE id = $1`, [t.draft]);
    await chooseLead(t.id, 'elutasit', dani);
    await q(`INSERT INTO publisher_decisions (thread_id, score_id, decision, reason, gate_status, against_gate, snapshot, created_by) SELECT $1, id, 'kell', 'Mégis kell.', 'QA', true, '{}', $2 FROM publisher_scores WHERE thread_id = $1 LIMIT 1`, [t.id, dani.id]);
    await q(`UPDATE lead_choices SET execute_at = now() - interval '1 minute'`);
    await leadChoiceTick();
    expect([await outs(), (await q1<{ status: string }>(`SELECT status FROM lead_choices ORDER BY created_at DESC LIMIT 1`))!.status]).toEqual([0, 'visszavonva']);
    await q(`DELETE FROM publisher_decisions`); await rdy(t.id);
    await threadAction(t.id, { type: 'kesobbre', until: new Date(Date.now() + 3600e3).toISOString() }, dani.id);
    await q(`UPDATE mail_threads SET snooze_until = now() - interval '1 minute' WHERE id = $1`, [t.id]);
    await wakeSnoozed();
    expect(await autoBlockNow(t.draft!)).toEqual(['visszanyitva']);
  }, 60_000);
  it('„Minden OK” nem viszi el a továbbvitt játék elutasítását és a nyitott átírást; a csendes lezárás kihagyja, amin a Claude dolgozik', async () => {
    const t = await T(); await rdy(t.id);
    expect((await readyDrafts()).ids).toContain(t.draft);
    await requestCoach(t.id, 'Írd át érdemi válaszra.', dani);
    expect((await readyDrafts()).ids).not.toContain(t.draft);
    await q(`UPDATE mail_threads SET last_message_at = now() - interval '9 days' WHERE id = $1`, [t.id]); await autoCloseQuiet();
    expect((await T()).state).toBe('valaszra_var');
    await q(`DELETE FROM coach_requests`); await q(`UPDATE drafts SET auto_category = 'elutasitas' WHERE id = $1`, [t.draft]);
    await chooseLead(t.id, 'tovabb', dani);
    expect((await readyDrafts()).ids).not.toContain(t.draft);
  }, 60_000);
  it('már kiment elutasítás után is továbbvihető a játék', async () => {
    const t = await T();
    await q(`INSERT INTO lead_choices (thread_id, user_id, choice, status, result) VALUES ($1, $2, 'elutasit', 'elkuldve', 'Elutasítva – a levél kiment')`, [t.id, dani.id]);
    await decide(t.id, 'nem_kell', 'Balra húzva: elutasítjuk.', dani.id); await rdy(t.id);
    const dec = async () => ((await pendingForChat()).threads.find((x) => x.providerThreadId === t.provider_thread_id) as { publisherDecision?: string } | undefined)?.publisherDecision ?? null;
    expect(await dec()).toBe('nem_kell');
    expect((await chooseLead(t.id, 'tovabb', dani)).choice).toBe('tovabb');
    expect(await dec()).toBeNull();                      // a Claude sem ír többé elutasítást
    expect(await autoBlockNow(t.draft!)).toEqual([]);
    expect(await q(`SELECT 1 FROM lead_choices WHERE status = 'visszavonva' AND result LIKE '%felülbírálva%'`)).toHaveLength(1);
  }, 60_000);
});

describe('Gmail', () => {
  const g = () => new GmailProvider({ clientId: 'c', clientSecret: 's', refreshToken: 'r' });
  const b64 = (s: string) => Buffer.from(s).toString('base64url');
  const stub = (h: (url: string) => Response | Promise<Response>) => vi.stubGlobal('fetch', vi.fn(async (u: string | URL) => { const url = String(u);
    if (url.includes('oauth2')) return new Response(JSON.stringify({ access_token: 'at', expires_in: 3600 }));
    if (url.endsWith('/profile')) return new Response(JSON.stringify({ emailAddress: 'info@arctavia.games' }));
    return h(url); }));
  const msg = { providerThreadId: '', inReplyTo: { providerMessageId: '', rfc822MessageId: null }, from: 'info@arctavia.games', to: ['a@b.example'], cc: [], bcc: [], subject: 's', body: 'b', marker: 'm' };
  it('megszakadt kapcsolat, 5xx, üres válasz = bizonytalan; 4xx = biztosan nem ment el', async () => {
    for (const [name, h] of [['ProviderTimeoutError', () => { throw new TypeError('fetch failed'); }], ['ProviderTimeoutError', () => new Response('x', { status: 503 })],
      ['ProviderTimeoutError', () => new Response('<html>', { status: 200 })], ['ProviderSendError', () => new Response('bad', { status: 400 })]] as [string, () => Response][]) {
      stub(h);
      await expect(g().send(msg)).rejects.toMatchObject({ name });
    }
  });
  it('üres szöveges rész mellett a HTML számít; vessző az idézőjeles névben; a visszaellenőrzés a szálat és a küldési időt is adja', async () => {
    stub((url) => url.includes('/threads/') ? new Response(JSON.stringify({ id: 't', messages: [{ id: 'm', threadId: 't', internalDate: '1000', payload: {
      headers: [{ name: 'From', value: 'Mira <mira@brightmoth.example>' }, { name: 'To', value: '"Minta, Anna" <anna@minta.example>, info@arctavia.games' }],
      parts: [{ mimeType: 'text/plain', body: { data: b64(' \r\n ') } }, { mimeType: 'text/html', body: { data: b64('<p>Itt a build</p>') } }] } }] }))
      : url.includes('rfc822msgid') ? new Response(JSON.stringify({ messages: [{ id: 'k', threadId: 'szal' }] })) : new Response(JSON.stringify({ id: 'k', threadId: 'szal', internalDate: '5000' })));
    const m = (await g().fetchThread('t'))!.messages[0];
    expect(m.bodyText).toBe('Itt a build');
    expect(m.to).toEqual(['anna@minta.example', 'info@arctavia.games']);
    expect(await g().findSentByMarker('m', { to: [], subject: '' })).toEqual({ providerMessageId: 'k', providerThreadId: 'szal', sentAt: new Date(5000) });
    expect(headerAddrs('Csapat: a@b.example, c@d.example;')).toEqual(['a@b.example', 'c@d.example']);
    expect(headerAddrs('"a \\" , b" <x@y.example>')).toEqual(['x@y.example']);
  });
});

describe('Egyéb', () => {
  it('kiment levél rögzítési hibája bizonytalan, nem sikertelen; elsőre hibázó rögzítés újrapróbálva', async () => {
    let n = 0;
    await recordSent('A levél', async () => { if (n++ === 0) throw new Error('kapcsolat'); });
    expect(n).toBe(2);
    await expect(recordSent('A levél', async () => { throw new Error('kapcsolat'); })).rejects.toMatchObject({ name: 'ProviderTimeoutError' });
  });
  it('szóban csak az egyértelmű „igen” jóváhagyás', () => {
    for (const s of ['Igen', 'Igen, küldd el', 'Oké, mehet így', 'Rendben, köszönöm', 'Jó lesz']) expect(classifyReply(s), s).toBe('igen');
    for (const s of ['Jó napot', 'Igen, holnap', 'Oké és a másik', 'Jó kérdés', 'Igen de várj', 'Persze, hogy hívják?']) expect(classifyReply(s), s).not.toBe('igen');
  });
});
