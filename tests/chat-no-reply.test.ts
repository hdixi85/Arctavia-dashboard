import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { setAiMode, setAIProviderForTests } from '@/lib/ai';
import { createIngestKey, ingestBriefing, pendingForChat } from '@/lib/ingest';
import { setAutoRead } from '@/lib/auto-read';
import { syncInbox } from '@/lib/inbox';
import { KPI_SQL } from '@/lib/overview';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

let uid = '';
beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  uid = (await q1<{ id: string }>(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`))!.id;
  setAIProviderForTests(null);
  await setAiMode('kulso');
});
afterEach(async () => { await setAiMode('api').catch(() => {}); setAIProviderForTests(null); });
afterAll(closePool);

type Row = { id: string; provider_thread_id: string; state: string; unread: boolean; no_reply_suggested: boolean; no_reply_reason: string; ai_pending_at: string | null };
const th = async (s: string) => (await q1<Row>(`SELECT id, provider_thread_id, state, unread, no_reply_suggested, no_reply_reason, ai_pending_at FROM mail_threads WHERE subject LIKE $1`, [`${s}%`]))!;
const outCount = async () => (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM demo_mailbox WHERE direction = 'out'`))!.n;
const waiting = async () => (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM (${KPI_SQL.valaszra}) x`))!.n;   // ugyanaz, mint a Ma oldal „válaszra vár” csempéje
/** élesben (külső mód) a válaszra váró levélnek nincs tervezete, „AI-feldolgozásra vár” */
const makePending = async (s: string) => {
  await q(`UPDATE drafts SET status = 'elvetve' WHERE thread_id = (SELECT id FROM mail_threads WHERE subject LIKE $1)`, [`${s}%`]);
  await q(`UPDATE mail_threads SET state = 'valaszra_var', category = 'normal', state_overridden = false, ai_pending_at = now(), ai_pending_reason = 'ai_kell' WHERE subject LIKE $1`, [`${s}%`]);
};
const base = { priority: 'alacsony' as const, summary: 'Csak megköszönte a válaszunkat.', suggestedAction: 'Nem kell válasz. Értékeljétek a demót.', needsReply: false, waitingFor: 'A belső értékelésre.',
  reply: '', replyLang: 'en', isNewGame: false, metrics: [], warnings: [] };

describe('A chat „nem kell válasz” döntése (külső AI mód)', () => {
  it('„Nem igényel választ” javaslat lesz, nem vár tovább AI-ra, olvasott lesz (Dani 2026-12-15: „Csak ami nem kell”), levél nem megy ki, a chat nem kapja meg újra', async () => {
    await makePending('New game pitch – Rustwood');
    const { id: keyId } = await createIngestKey(uid, 'teszt');
    const p = await pendingForChat();
    const rust = p.threads.find((t) => /Rustwood/.test(t.subject))!;
    expect(rust.waitingForCompleteReply).toBe(true);
    const w0 = await waiting();
    const out0 = await outCount();
    const unread0 = (await th('New game pitch – Rustwood')).unread;

    const r = await ingestBriefing({ items: [{ ...base, providerThreadId: rust.providerThreadId, lastInboundMessageId: rust.lastInboundMessageId! }] }, keyId);
    expect(r.loaded).toBe(1);
    expect(r.results[0]).toMatchObject({ ok: true, noReply: true });

    const t = await th('New game pitch – Rustwood');
    expect(t.state).toBe('nem_igenyel');
    expect(t.no_reply_suggested).toBe(true);                        // javaslat: a „Nem igényel választ” csoportba kerül, ember visszanyithatja
    expect(t.no_reply_reason).toBe(base.suggestedAction);
    expect(t.ai_pending_at).toBeNull();
    expect(unread0).toBe(true);
    expect(t.unread).toBe(false);                                   // a „nem kell válasz” rögtön olvasott (itt és a Gmailben) – migráció 057
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM demo_mailbox WHERE provider_thread_id = $1 AND unread`, [t.provider_thread_id]))!.n).toBe(0);
    expect(await waiting()).toBe(w0 - 1);                           // a „válaszra vár” szám csökken
    expect(await outCount()).toBe(out0);                            // levél nem ment ki
    expect((await pendingForChat()).threads.some((x) => /Rustwood/.test(x.subject))).toBe(false);
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM drafts WHERE thread_id = $1 AND status = 'aktiv'`, [t.id]))!.n).toBe(0);

    // új bejövő levél a szálba → újra válaszra vár, és a chat újra megkapja
    await q(`INSERT INTO demo_mailbox (provider_message_id, provider_thread_id, direction, from_addr, from_name, to_addrs, cc_addrs, subject, body_text, headers, sent_at, unread)
      VALUES ('cnr-new-1', $1, 'in', 'x@partner.example', 'X', '{info@arctavia.games}', '{}', 'Re: x', 'Could you tell us when you will decide?', '{}', now(), true)`, [t.provider_thread_id]);
    await syncInbox();
    expect((await th('New game pitch – Rustwood')).state).toBe('valaszra_var');
    expect((await pendingForChat()).threads.some((x) => /Rustwood/.test(x.subject))).toBe(true);
  });

  it('kikapcsolt automatikus olvasottságnál az olvasottság nem változik', async () => {
    await setAutoRead(false, uid);
    await makePending('New game pitch – Rustwood');
    const { id: keyId } = await createIngestKey(uid, 'teszt');
    const rust = (await pendingForChat()).threads.find((t) => /Rustwood/.test(t.subject))!;
    const unread0 = (await th('New game pitch – Rustwood')).unread;
    await ingestBriefing({ items: [{ ...base, providerThreadId: rust.providerThreadId, lastInboundMessageId: rust.lastInboundMessageId! }] }, keyId);
    expect((await th('New game pitch – Rustwood')).state).toBe('nem_igenyel');
    expect((await th('New game pitch – Rustwood')).unread).toBe(unread0);
  });

  it('nem nyúl hozzá, ha ember kézzel nyitotta vissza, vagy ha kézzel átírt tervezet van; a „kell válasz” ág változatlan', async () => {
    await makePending('New game pitch – Rustwood');
    await q(`UPDATE mail_threads SET state_overridden = true WHERE subject LIKE 'New game pitch – Rustwood%'`);   // ember kézzel visszasorolta
    // 2026-12-16 óta a chat saját, érintetlen tervezetét a „nem kell válasz” elveti (tests/chat-thread-actions.test.ts) – a kézzel átírtat nem
    await q(`UPDATE drafts SET edited = true WHERE status = 'aktiv' AND thread_id = (SELECT id FROM mail_threads WHERE subject LIKE 'Publishing pitch: Lantern%')`);
    const { id: keyId } = await createIngestKey(uid, 'teszt');
    const p = await pendingForChat();
    const rust = p.threads.find((t) => /Rustwood/.test(t.subject))!;
    const lantern = p.threads.find((t) => t.subject.startsWith('Publishing pitch: Lantern'))!;   // van élő tervezete
    expect(lantern).toBeTruthy();
    const r = await ingestBriefing({ items: [
      { ...base, providerThreadId: rust.providerThreadId, lastInboundMessageId: rust.lastInboundMessageId! },
      { ...base, providerThreadId: lantern.providerThreadId, lastInboundMessageId: lantern.lastInboundMessageId! },
    ] }, keyId);
    expect(r.results.every((x) => x.ok && !x.noReply)).toBe(true);
    expect((await th('New game pitch – Rustwood')).state).toBe('valaszra_var');
    expect((await th('New game pitch – Rustwood')).no_reply_suggested).toBe(false);
    expect((await th('Publishing pitch: Lantern')).state).toBe('valaszra_var');
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM drafts d JOIN mail_threads t ON t.id = d.thread_id WHERE t.subject LIKE 'Publishing pitch: Lantern%' AND d.status = 'aktiv'`))!.n).toBe(1);
  });
});
