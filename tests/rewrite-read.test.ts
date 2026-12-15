import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { setAiMode, setAIProviderForTests } from '@/lib/ai';
import { answeredReadTick } from '@/lib/auto-read';
import { createRule } from '@/lib/coach';
import { createIngestKey } from '@/lib/ingest';
import { markThreadUnread, syncInbox } from '@/lib/inbox';
import { GET as pendingGET } from '@/app/api/ingest/pending/route';
import { POST as briefPOST } from '@/app/api/ingest/briefing/route';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/** Dani, 2026-12-14: (1) a régebbi, még el nem küldött tervezet is az új szabályok szerint készüljön újra; (5) a megválaszolt levél olvasott. */
let dani: { id: string; role: 'admin' };
const prevProvider = process.env.AI_PROVIDER;
beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  dani = { id: (await q1<{ id: string }>(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`))!.id, role: 'admin' };
  process.env.AI_PROVIDER = 'anthropic'; process.env.ANTHROPIC_API_KEY = 'x';
  setAIProviderForTests(null);
  await setAiMode('kulso');
});
afterEach(async () => { process.env.AI_PROVIDER = prevProvider; delete process.env.ANTHROPIC_API_KEY; await setAiMode('api').catch(() => {}); setAIProviderForTests(null); });
afterAll(closePool);

const req = (url: string, key: string, body?: unknown) => new Request('http://x' + url, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` }, body: body ? JSON.stringify(body) : undefined });
type PT = { subject: string; providerThreadId: string; lastInboundMessageId: string | null; rewriteForNewRules: boolean; followUp: boolean };
const pending = async (key: string): Promise<PT[]> => (await (await pendingGET(req('/api/ingest/pending', key))).json()).threads;
const brief = (t: PT, reply: string) => ({ providerThreadId: t.providerThreadId, lastInboundMessageId: t.lastInboundMessageId, priority: 'kozepes', summary: 'Teszt összefoglaló.',
  suggestedAction: 'Válasz.', needsReply: true, waitingFor: '', reply, replyLang: 'en', isNewGame: false, metrics: [], warnings: [] });
const outCount = async () => (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM demo_mailbox WHERE direction = 'out'`))!.n;
const REPLY = 'Hi Mira,\n\nThank you for Lantern Drift. Could you share a playable build?\n\nBest regards,\nThe Arctavia Team';

describe('Régi tervezet újraírása az új szabályok szerint', () => {
  it('új közös szabály után a már feldolgozott, el nem küldött tervezet újra a chathez kerül; a kézzel átírt nem; semmi nem megy ki', async () => {
    const before = await outCount();
    const { key } = await createIngestKey(dani.id, 'teszt');
    const lantern = (await pending(key)).find((t) => t.subject.startsWith('Publishing pitch: Lantern'))!;
    expect(lantern.rewriteForNewRules).toBe(false);
    const r = await (await briefPOST(req('/api/ingest/briefing', key, { items: [brief(lantern, REPLY)] }))).json();
    expect(r.results[0].ok).toBe(true);
    expect((await pending(key)).some((t) => t.providerThreadId === lantern.providerThreadId)).toBe(false);   // feldolgozva → nincs újra
    // új aktív közös szabály → a tervezet a jelenlegi szabályok szerint készüljön újra
    await createRule(dani, { text: 'Az aláírás alatti új sorba írd: arctavia.games', scope: '', exceptions: '', kind: 'vallalati' });
    const list = await pending(key);
    const again = list.find((t) => t.providerThreadId === lantern.providerThreadId)!;
    expect(again.rewriteForNewRules).toBe(true);
    // a még nem feldolgozott (új) levél előrébb van a sorban, mint az újraírás
    expect(list.filter((t) => !t.rewriteForNewRules).length).toBeGreaterThan(0);
    expect(list.findIndex((t) => t.rewriteForNewRules)).toBe(list.filter((t) => !t.rewriteForNewRules).length);
    const v1 = (await q1<{ version: number }>(`SELECT d.version FROM drafts d JOIN mail_threads t ON t.id = d.thread_id WHERE t.provider_thread_id = $1 AND d.status = 'aktiv'`, [lantern.providerThreadId]))!.version;
    const r2 = await (await briefPOST(req('/api/ingest/briefing', key, { items: [brief(again, REPLY + '\narctavia.games')] }))).json();
    expect(r2.results[0].ok).toBe(true);
    const d = (await q1<{ version: number; body: string }>(`SELECT d.version, d.body FROM drafts d JOIN mail_threads t ON t.id = d.thread_id WHERE t.provider_thread_id = $1 AND d.status = 'aktiv'`, [lantern.providerThreadId]))!;
    expect(d.version).toBe(v1 + 1);
    expect(d.body).toContain('arctavia.games');
    expect((await pending(key)).some((t) => t.providerThreadId === lantern.providerThreadId)).toBe(false);   // nem kerül újra és újra sorra
    // kézzel átírt tervezet: hiába jön újabb szabály, nem kerül vissza
    await q(`UPDATE drafts SET edited = true WHERE thread_id = (SELECT id FROM mail_threads WHERE provider_thread_id = $1) AND status = 'aktiv'`, [lantern.providerThreadId]);
    await createRule(dani, { text: 'Ne használj felkiáltójelet.', scope: '', exceptions: '', kind: 'vallalati' });
    expect((await pending(key)).some((t) => t.providerThreadId === lantern.providerThreadId)).toBe(false);
    expect(await outCount()).toBe(before);
  });

  it('újrabesorolás (Dani 2026-12-15): ha a chat utasítása változott, a korábban írt, el nem küldött tervezet egyszer újra a chathez kerül, és új témát kaphat', async () => {
    const before = await outCount();
    const { key } = await createIngestKey(dani.id, 'teszt');
    const lantern = (await pending(key)).find((t) => t.subject.startsWith('Publishing pitch: Lantern'))!;
    expect((await (await briefPOST(req('/api/ingest/briefing', key, { items: [{ ...brief(lantern, REPLY), autoCategory: null }] }))).json()).results[0].ok).toBe(true);
    expect((await pending(key)).some((t) => t.providerThreadId === lantern.providerThreadId)).toBe(false);   // a migráció időpontja utáni tervezet nem kerül vissza
    // az utasítás megváltozott (migráció 055 mintájára)
    await q(`UPDATE app_settings SET value = jsonb_build_object('at', now()) WHERE key = 'chat_rules_changed_at'`);
    const again = (await pending(key)).find((t) => t.providerThreadId === lantern.providerThreadId)!;
    expect(again.rewriteForNewRules).toBe(true);
    expect((await (await briefPOST(req('/api/ingest/briefing', key, { items: [{ ...brief(again, REPLY), autoCategory: 'elso_pitch' }] }))).json()).results[0].ok).toBe(true);
    expect((await q1<{ auto_category: string | null }>(`SELECT d.auto_category FROM drafts d JOIN mail_threads t ON t.id = d.thread_id WHERE t.provider_thread_id = $1 AND d.status = 'aktiv'`,
      [lantern.providerThreadId]))!.auto_category).toBe('elso_pitch');
    expect((await pending(key)).some((t) => t.providerThreadId === lantern.providerThreadId)).toBe(false);   // csak egyszer
    // kézzel átírt tervezet: utasítás-változás után sem kerül vissza
    await q(`UPDATE drafts SET edited = true WHERE thread_id = (SELECT id FROM mail_threads WHERE provider_thread_id = $1) AND status = 'aktiv'`, [lantern.providerThreadId]);
    await q(`UPDATE app_settings SET value = jsonb_build_object('at', now()) WHERE key = 'chat_rules_changed_at'`);
    expect((await pending(key)).some((t) => t.providerThreadId === lantern.providerThreadId)).toBe(false);
    expect(await outCount()).toBe(before);
  });

  it('az utánkövetés újraírva is utánkövetés marad (különben a küldés elavultnak látná)', async () => {
    const { key } = await createIngestKey(dani.id, 'teszt');
    const t = (await pending(key)).find((x) => x.subject.startsWith('Publishing pitch: Lantern'))!;
    const th = (await q1<{ id: string }>(`SELECT id FROM mail_threads WHERE provider_thread_id = $1`, [t.providerThreadId]))!;
    // a saját utolsó levelünkre szóló emlékeztető-tervezet (ahogy a followup.ts készíti)
    await q(`INSERT INTO demo_mailbox (provider_message_id, provider_thread_id, direction, from_addr, from_name, to_addrs, cc_addrs, subject, body_text, headers, sent_at, unread)
      VALUES ('out-1', $1, 'out', 'info@arctavia.games', 'Arctavia', '{mira@brightmoth.example}', '{}', 'Re: x', 'Could you share a build?', '{}', now(), false)`, [t.providerThreadId]);
    await syncInbox();
    const last = (await q1<{ last_message_id: string }>(`SELECT last_message_id FROM mail_threads WHERE id = $1`, [th.id]))!.last_message_id;
    await q(`DELETE FROM drafts WHERE thread_id = $1`, [th.id]);
    const d = (await q1<{ id: string }>(`INSERT INTO drafts (thread_id, reply_to_message_id, lang, summary, subject, body, to_addrs, cc_addrs, reply_all, source)
      VALUES ($1, $2, 'en', 'Emlékeztető', 'Re: x', 'Hi,\n\nJust following up.\n\nBest regards,\nThe Arctavia Team', '{mira@brightmoth.example}', '{}', false, 'utankovetes') RETURNING id`, [th.id, last]))!;
    await q(`UPDATE mail_threads SET state = 'valaszra_var' WHERE id = $1`, [th.id]);
    const f = (await pending(key)).find((x) => x.providerThreadId === t.providerThreadId)!;
    expect(f.followUp).toBe(true);
    const r = await (await briefPOST(req('/api/ingest/briefing', key, { items: [brief(f, 'Hi Mira,\n\nA short reminder about the playable build we asked for.\n\nBest regards,\nThe Arctavia Team')] }))).json();
    expect(r.results[0].ok).toBe(true);
    const after = (await q1<{ source: string; body: string; version: number }>(`SELECT source, body, version FROM drafts WHERE id = $1`, [d.id]))!;
    expect(after.source).toBe('utankovetes');
    expect(after.body).toContain('short reminder');
  });
});

describe('Megválaszolt levelezés olvasott (Gmailből / csapattagtól küldött válasz is)', () => {
  it('ha a legutolsó levél a miénk → olvasott itt és a postafiókban; a kézi „olvasatlan” megmarad; új bejövőnél nem', async () => {
    const t = (await q1<{ id: string; provider_thread_id: string; unread: boolean }>(`SELECT id, provider_thread_id, unread FROM mail_threads WHERE subject LIKE 'Publishing pitch: Lantern%'`))!;
    expect(t.unread).toBe(true);
    await answeredReadTick();                                                         // a seed más, már megválaszolt levelezései
    expect((await q1<{ unread: boolean }>(`SELECT unread FROM mail_threads WHERE id = $1`, [t.id]))!.unread).toBe(true);   // erre még nem válaszoltunk
    expect(await answeredReadTick()).toBe(0);
    // válasz a Gmailből (nem az appból)
    await q(`INSERT INTO demo_mailbox (provider_message_id, provider_thread_id, direction, from_addr, from_name, to_addrs, cc_addrs, subject, body_text, headers, sent_at, unread)
      VALUES ('gm-out-1', $1, 'out', 'mark.ablonczy@arctavia.games', 'Márk', '{mira@brightmoth.example}', '{}', 'Re: x', 'Thanks, we will look at it.', '{}', now(), false)`, [t.provider_thread_id]);
    await syncInbox();
    const before = await outCount();
    expect(await answeredReadTick()).toBe(1);
    expect((await q1<{ unread: boolean }>(`SELECT unread FROM mail_threads WHERE id = $1`, [t.id]))!.unread).toBe(false);
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM demo_mailbox WHERE provider_thread_id = $1 AND unread`, [t.provider_thread_id]))!.n).toBe(0);
    expect(await outCount()).toBe(before);                                            // levelet nem küld
    // kézi „Olvasatlannak jelölöm” → a következő körök nem írják felül
    await markThreadUnread(t.id);
    expect(await answeredReadTick()).toBe(0);
    expect((await q1<{ unread: boolean }>(`SELECT unread FROM mail_threads WHERE id = $1`, [t.id]))!.unread).toBe(true);
    // új bejövő levél a válaszunk után → olvasatlan marad
    await q(`INSERT INTO demo_mailbox (provider_message_id, provider_thread_id, direction, from_addr, from_name, to_addrs, cc_addrs, subject, body_text, headers, sent_at, unread)
      VALUES ('gm-in-2', $1, 'in', 'mira@brightmoth.example', 'Mira', '{info@arctavia.games}', '{}', 'Re: x', 'One more question about the build.', '{}', now() + interval '1 minute', true)`, [t.provider_thread_id]);
    await syncInbox();
    expect(await answeredReadTick()).toBe(0);
    expect((await q1<{ unread: boolean }>(`SELECT unread FROM mail_threads WHERE id = $1`, [t.id]))!.unread).toBe(true);
  });
});
