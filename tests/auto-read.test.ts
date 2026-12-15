import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { setAiMode, setAIProviderForTests } from '@/lib/ai';
import { autoReadEnabled, autoReadMode, autoReadTick, setAutoRead } from '@/lib/auto-read';
import { createIngestKey, ingestBriefing, pendingForChat } from '@/lib/ingest';
import { syncInbox } from '@/lib/inbox';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

let uid = '';
const prevProvider = process.env.AI_PROVIDER;
beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  uid = (await q1<{ id: string }>(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`))!.id;
});
afterEach(async () => { process.env.AI_PROVIDER = prevProvider; delete process.env.ANTHROPIC_API_KEY; await setAiMode('api').catch(() => {}); setAIProviderForTests(null); });
afterAll(closePool);

const th = async (s: string) => (await q1<{ id: string; provider_thread_id: string; unread: boolean }>(`SELECT id, provider_thread_id, unread FROM mail_threads WHERE subject LIKE $1`, [`${s}%`]))!;
/** olvasatlan-e a postafiókban (demó-postafiók) bármelyik levele */
const boxUnread = async (ptid: string) => (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM demo_mailbox WHERE provider_thread_id = $1 AND unread`, [ptid]))!.n > 0;
const outCount = async () => (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM demo_mailbox WHERE direction = 'out'`))!.n;
const inbound = async (ptid: string, id: string) => {
  await q(`INSERT INTO demo_mailbox (provider_message_id, provider_thread_id, direction, from_addr, from_name, to_addrs, cc_addrs, subject, body_text, headers, sent_at, unread)
    VALUES ($2, $1, 'in', 'x@partner.example', 'X', '{info@arctavia.games}', '{}', 'Re: x', 'One more question about the build.', '{}', now(), true)`, [ptid, id]);
  await syncInbox();
};

describe('Automatikus olvasottság – API / demó mód (teljes AI-tervezet a legutolsó bejövő levélre)', () => {
  it('feldolgozott: tájékoztató, kész tervezetes, „Nem kell válasz”, „Később”, törölt → olvasott itt és a postafiókban; a feldolgozatlan marad', async () => {
    expect(await autoReadMode()).toBe('nem_kell');                               // Dani döntése (2026-12-15, migráció 057): csak ami nem igényel választ
    await setAutoRead(false, uid);
    expect(await autoReadEnabled()).toBe(false);
    expect(await autoReadTick()).toBe(0);                                        // kikapcsolva semmi nem lesz olvasott
    expect((await th('VR Weekly')).unread).toBe(true);
    await setAutoRead(true, uid);                                                // admin bekapcsolja
    const news = await th('VR Weekly');                                          // tájékoztató
    const lantern = await th('Publishing pitch: Lantern');                        // kész AI-tervezet
    const hollow = await th('Hollow Keep');                                      // AI-feldolgozásra vár, nincs tervezet
    const starfall = await th('Starfall Tactics');                               // csak utánkövetés-tervezet (nem a legutolsó bejövőre)
    const pixel = await th('Pixel Fair');                                        // → „Később”
    const nord = await th('Nordlight');                                          // → törölve az appból
    const agree = await th('Agreement draft');                                   // → „Nem kell válasz”
    await q(`UPDATE mail_threads SET state = 'kesobbre' WHERE id = $1`, [pixel.id]);
    await q(`UPDATE mail_threads SET hidden_at = now() WHERE id = $1`, [nord.id]);
    await q(`UPDATE mail_threads SET state = 'nem_igenyel' WHERE id = $1`, [agree.id]);
    const review = await th('Question about your review');                       // → tájékoztató, de „válaszra vár” állapotban
    const steamkey = await th('Free Steam key');                                 // → megválaszolva
    const fallback = await th('[Demó-teszt] Sikertelen');                        // tartalék (nem teljes AI) tervezet → nem feldolgozott
    const oldDraft = await th('[Demó-teszt] Küldés időtúllépé');                 // a tervezet nem a legutolsó bejövő levélre szól
    const manual = await th('New game pitch – Rustwood');                        // kézi tervezet: nem a rendszer dolgozta fel
    await q(`UPDATE drafts SET source = 'kezi' WHERE thread_id = $1 AND status = 'aktiv'`, [manual.id]);
    await q(`UPDATE mail_threads SET category = 'tajekoztato' WHERE id = $1`, [review.id]);
    await q(`UPDATE mail_threads SET state = 'megvalaszolva' WHERE id = $1`, [steamkey.id]);
    await q(`UPDATE drafts SET ai_fallback = true WHERE thread_id = $1 AND status = 'aktiv'`, [fallback.id]);
    await q(`INSERT INTO mail_messages (thread_id, provider_message_id, direction, from_addr, from_name, to_addrs, cc_addrs, subject, body_text, sent_at)
      VALUES ($1, 'ar-older', 'in', 'x@partner.example', 'X', '{info@arctavia.games}', '{}', 'x', 'Older message.', now() - interval '30 days')`, [oldDraft.id]);
    await q(`UPDATE drafts SET reply_to_message_id = (SELECT id FROM mail_messages WHERE provider_message_id = 'ar-older') WHERE thread_id = $1 AND status = 'aktiv'`, [oldDraft.id]);
    const before = await outCount();
    const n = await autoReadTick();
    expect(n).toBeGreaterThanOrEqual(5);
    for (const t of [news, lantern, pixel, nord, agree, review, steamkey]) {
      expect((await th((await q1<{ subject: string }>(`SELECT subject FROM mail_threads WHERE id = $1`, [t.id]))!.subject)).unread).toBe(false);
      expect(await boxUnread(t.provider_thread_id)).toBe(false);                 // a postafiókban (Gmail) is olvasott
    }
    expect((await th('Hollow Keep')).unread).toBe(true);
    expect(await boxUnread(hollow.provider_thread_id)).toBe(true);
    expect((await th('Starfall Tactics')).unread).toBe(true);
    expect((await th('[Demó-teszt] Sikertelen')).unread).toBe(true);
    expect((await th('New game pitch – Rustwood')).unread).toBe(true);
    expect((await th('[Demó-teszt] Küldés időtúllépé')).unread).toBe(true);
    expect(await outCount()).toBe(before);                                       // levelet nem küld
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'auto_read'`))!.n).toBe(1);
    expect(await autoReadTick()).toBe(0);                                        // második kör: nincs több
    // a teendő megmarad: a válaszra váró, olvasottá vált levelezés állapota nem változik
    expect((await q1<{ state: string }>(`SELECT state FROM mail_threads WHERE id = $1`, [lantern.id]))!.state).toBe('valaszra_var');
  });

  it('új bejövő levél: újra olvasatlan, amíg nincs rá kész terv; kikapcsolva semmit nem jelöl', async () => {
    await setAutoRead(true, uid);
    const rust = await th('New game pitch – Rustwood');
    await autoReadTick();
    expect((await th('New game pitch – Rustwood')).unread).toBe(false);
    await q(`UPDATE drafts SET status = 'elvetve' WHERE thread_id = $1`, [rust.id]); // hogy ne a régi tervezet számítson
    await setAutoRead(false, uid);
    expect(await autoReadEnabled()).toBe(false);
    await inbound(rust.provider_thread_id, 'ar-new-1');
    const t1 = await q1<{ unread: boolean; ok: boolean }>(`SELECT t.unread, EXISTS (SELECT 1 FROM drafts d WHERE d.thread_id = t.id AND d.status = 'aktiv' AND d.reply_to_message_id = t.last_inbound_id) AS ok FROM mail_threads t WHERE t.id = $1`, [rust.id]);
    expect(t1!.unread).toBe(true);
    expect(await autoReadTick()).toBe(0);                                        // kikapcsolva: semmi
    expect((await th('New game pitch – Rustwood')).unread).toBe(true);
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'auto_read_set'`))!.n).toBe(3);              // migráció 057, be, majd ki – mind naplózva
    await setAutoRead(true, uid);
    await autoReadTick();
    // az új levélre a demó-AI teljes tervet írt → most már olvasott
    expect(t1!.ok).toBe(true);
    expect((await th('New game pitch – Rustwood')).unread).toBe(false);
  });
});

describe('Automatikus olvasottság – „Csak ami nem igényel választ” (Dani 2026-12-15)', () => {
  it('a nem igénylő levelezés olvasott lesz itt és a Gmailben; a válaszra váró olvasatlan marad, amíg a válasz el nem megy; levél nem megy ki', async () => {
    expect(await autoReadMode()).toBe('nem_kell');
    const news = await th('VR Weekly');                                          // tájékoztató
    const lantern = await th('Publishing pitch: Lantern');                        // válaszra vár, kész AI-tervezettel
    const agree = await th('Agreement draft');                                   // → „Nem kell válasz” (a Claude javasolta)
    const pixel = await th('Pixel Fair');                                        // → „Később”
    const nord = await th('Nordlight');                                          // → törölve az appból
    const steamkey = await th('Free Steam key');                                 // → megválaszolva
    await q(`UPDATE mail_threads SET state = 'nem_igenyel', no_reply_suggested = true WHERE id = $1`, [agree.id]);
    await q(`UPDATE mail_threads SET state = 'kesobbre' WHERE id = $1`, [pixel.id]);
    await q(`UPDATE mail_threads SET hidden_at = now() WHERE id = $1`, [nord.id]);
    await q(`UPDATE mail_threads SET state = 'megvalaszolva' WHERE id = $1`, [steamkey.id]);
    await q(`UPDATE mail_threads SET unread = true WHERE id = ANY($1)`, [[news.id, lantern.id, agree.id, pixel.id, nord.id, steamkey.id]]);
    const before = await outCount();
    await autoReadTick();
    for (const t of [news, agree, pixel, nord, steamkey]) {
      expect((await q1<{ unread: boolean }>(`SELECT unread FROM mail_threads WHERE id = $1`, [t.id]))!.unread).toBe(false);
      expect(await boxUnread(t.provider_thread_id)).toBe(false);
    }
    expect((await th('Publishing pitch: Lantern')).unread).toBe(true);           // válaszra vár → olvasatlan marad
    expect(await boxUnread(lantern.provider_thread_id)).toBe(true);
    expect(await outCount()).toBe(before);
    // „Minden feldolgozott” módban a kész tervezetes válaszra váró is olvasott lesz
    await setAutoRead('minden', uid);
    await autoReadTick();
    expect((await th('Publishing pitch: Lantern')).unread).toBe(false);
    expect((await q1<{ details: { mode: string } }>(`SELECT details FROM audit_log WHERE action = 'auto_read_set' ORDER BY id DESC LIMIT 1`))!.details.mode).toBe('minden');
  });
});

describe('Automatikus olvasottság – külső AI mód (a chat (Claude) írja az összefoglalót és a tervet)', () => {
  beforeEach(async () => {
    process.env.AI_PROVIDER = 'anthropic'; process.env.ANTHROPIC_API_KEY = 'x';
    setAIProviderForTests(null);
    await setAiMode('kulso');
    await setAutoRead(true, uid);
  });

  it('a tervezet magában nem elég; a chat betöltése után olvasott; nem teljes válasznál olvasatlan marad', async () => {
    await autoReadTick();
    expect((await th('Publishing pitch: Lantern')).unread).toBe(true);           // van tervezet, de a chat még nem dolgozta fel
    expect((await th('VR Weekly')).unread).toBe(false);                          // a tájékoztató azonnal olvasott
    const { id: keyId } = await createIngestKey(uid, 'teszt');
    const p = await pendingForChat();
    const lantern = p.threads.find((t) => t.subject.startsWith('Publishing pitch: Lantern'))!;
    const rust = p.threads.find((t) => /Rustwood/.test(t.subject))!;
    // élesben (külső mód) a válaszra váró levélnek nincs app-tervezete, „AI-feldolgozásra vár” – a Rustwoodot ilyenre állítjuk
    await q(`UPDATE drafts SET status = 'elvetve' WHERE thread_id = (SELECT id FROM mail_threads WHERE subject LIKE 'New game pitch – Rustwood%')`);
    await q(`UPDATE mail_threads SET ai_pending_at = now(), ai_pending_reason = 'ai_kell' WHERE subject LIKE 'New game pitch – Rustwood%'`);
    const base = { priority: 'magas' as const, summary: 'Összefoglaló a levelezésről.', suggestedAction: 'Válaszolj.', needsReply: true, waitingFor: '', replyLang: 'en', isNewGame: true, metrics: [], warnings: [] };
    const before = await outCount();
    const r = await ingestBriefing({ items: [
      { ...base, providerThreadId: lantern.providerThreadId, lastInboundMessageId: lantern.lastInboundMessageId!, reply: 'Hi Mira,\n\nThanks for Lantern Drift. Could you share a playable build?\n\nBest regards,\nThe Arctavia Team' },
      { ...base, providerThreadId: rust.providerThreadId, lastInboundMessageId: rust.lastInboundMessageId!, reply: 'Hi,\n\nOur fee would be €9,999.\n\nBest regards,\nThe Arctavia Team' },   // kitalált összeg → nem teljes
    ] }, keyId);
    expect(r.loaded).toBe(2);
    expect(r.markedRead).toBeGreaterThanOrEqual(1);
    expect((await th('Publishing pitch: Lantern')).unread).toBe(false);
    expect(await boxUnread((await th('Publishing pitch: Lantern')).provider_thread_id)).toBe(false);
    // a nem teljes válasz miatt a chat újra megkapja → olvasatlan marad (ugyanaz a határ, mint a „mire vár” listában)
    const p2 = await pendingForChat();
    expect(p2.threads.some((t) => /Rustwood/.test(t.subject))).toBe(true);
    expect((await th('New game pitch – Rustwood')).unread).toBe(true);
    expect(await boxUnread((await th('New game pitch – Rustwood')).provider_thread_id)).toBe(true);
    expect(p2.threads.some((t) => t.subject.startsWith('Publishing pitch: Lantern'))).toBe(false);
    // az összefoglaló egy korábbi levélhez készült (közben új jött) → nem számít feldolgozottnak
    const l = await th('Publishing pitch: Lantern');
    await q(`UPDATE briefing_items SET last_message_id = gen_random_uuid() WHERE thread_id = $1`, [l.id]);
    await q(`UPDATE mail_threads SET unread = true WHERE id = $1`, [l.id]);
    await autoReadTick();
    expect((await th('Publishing pitch: Lantern')).unread).toBe(true);
    expect(await outCount()).toBe(before);
  });
});
