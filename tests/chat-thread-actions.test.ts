import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { setAiMode, setAIProviderForTests } from '@/lib/ai';
import { createIngestKey, ingestBriefing, pendingForChat } from '@/lib/ingest';
import { chatThreadActions, activeDrafts, threadState } from '@/lib/chat-thread-actions';
import { threadAction } from '@/lib/inbox';
import { POST } from '@/app/api/ingest/thread-actions/route';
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

const ptid = async (s: string) => (await q1<{ provider_thread_id: string; id: string }>(`SELECT provider_thread_id, id FROM mail_threads WHERE subject LIKE $1`, [`${s}%`]))!;
const outCount = async () => (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM demo_mailbox WHERE direction = 'out'`))!.n;
const gmailUnread = async (p: string) => (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM demo_mailbox WHERE provider_thread_id = $1 AND unread`, [p]))!.n;
const base = { priority: 'alacsony' as const, summary: 'Csak tájékoztat, nem kér semmit.', suggestedAction: 'Nem kell válasz.', needsReply: false, waitingFor: '',
  reply: '', replyLang: 'en', isNewGame: false, metrics: [], warnings: [] };

describe('A chat „nem kell válasz” döntése lezárja a levelezést a saját tervezetével együtt (Dani 2026-12-16)', () => {
  it('a chat saját, kézzel nem szerkesztett tervezete elvetett lesz, a levelezés „Nem igényel választ”, olvasott (itt és a Gmailben); visszasorolva a tervezet visszajön', async () => {
    const { id: keyId } = await createIngestKey(uid, 'teszt');
    const lantern = (await pendingForChat()).threads.find((t) => t.subject.startsWith('Publishing pitch: Lantern'))!;
    expect(lantern).toBeTruthy();
    await q(`UPDATE drafts SET source = 'ai', edited = false WHERE thread_id = (SELECT id FROM mail_threads WHERE provider_thread_id = $1) AND status = 'aktiv'`, [lantern.providerThreadId]);
    expect(await activeDrafts(lantern.providerThreadId)).toBe(1);
    const out0 = await outCount();
    const r = await ingestBriefing({ items: [{ ...base, providerThreadId: lantern.providerThreadId, lastInboundMessageId: lantern.lastInboundMessageId! }] }, keyId);
    expect(r.results[0]).toMatchObject({ ok: true, noReply: true });
    expect(await activeDrafts(lantern.providerThreadId)).toBe(0);
    expect((await threadState(lantern.providerThreadId))).toMatchObject({ state: 'nem_igenyel', unread: false });
    expect(await gmailUnread(lantern.providerThreadId)).toBe(0);
    expect(await outCount()).toBe(out0);
    // ember visszasorolja → a tervezet visszajön
    await threadAction((await ptid('Publishing pitch: Lantern')).id, { type: 'visszasorol' }, uid);
    expect(await activeDrafts(lantern.providerThreadId)).toBe(1);
  });

  it('kézzel szerkesztett vagy ember írta tervezetet nem vet el, és akkor a levelezés sem zárul le', async () => {
    const { id: keyId } = await createIngestKey(uid, 'teszt');
    const lantern = (await pendingForChat()).threads.find((t) => t.subject.startsWith('Publishing pitch: Lantern'))!;
    await q(`UPDATE drafts SET source = 'ai', edited = true WHERE thread_id = (SELECT id FROM mail_threads WHERE provider_thread_id = $1) AND status = 'aktiv'`, [lantern.providerThreadId]);
    await ingestBriefing({ items: [{ ...base, providerThreadId: lantern.providerThreadId, lastInboundMessageId: lantern.lastInboundMessageId! }] }, keyId);
    expect(await activeDrafts(lantern.providerThreadId)).toBe(1);
    expect((await threadState(lantern.providerThreadId))!.state).toBe('valaszra_var');
    await q(`UPDATE drafts SET source = 'kezi', edited = false WHERE thread_id = (SELECT id FROM mail_threads WHERE provider_thread_id = $1) AND status = 'aktiv'`, [lantern.providerThreadId]);
    await ingestBriefing({ items: [{ ...base, providerThreadId: lantern.providerThreadId, lastInboundMessageId: lantern.lastInboundMessageId! }] }, keyId);
    expect(await activeDrafts(lantern.providerThreadId)).toBe(1);
    expect((await threadState(lantern.providerThreadId))!.state).toBe('valaszra_var');
  });

  it('kézzel visszanyitott levelezésnél a chat tervezetéhez sem nyúl', async () => {
    const { id: keyId } = await createIngestKey(uid, 'teszt');
    const lantern = (await pendingForChat()).threads.find((t) => t.subject.startsWith('Publishing pitch: Lantern'))!;
    await q(`UPDATE drafts SET source = 'ai', edited = false WHERE thread_id = (SELECT id FROM mail_threads WHERE provider_thread_id = $1) AND status = 'aktiv'`, [lantern.providerThreadId]);
    await q(`UPDATE mail_threads SET state_overridden = true WHERE provider_thread_id = $1`, [lantern.providerThreadId]);
    await ingestBriefing({ items: [{ ...base, providerThreadId: lantern.providerThreadId, lastInboundMessageId: lantern.lastInboundMessageId! }] }, keyId);
    expect(await activeDrafts(lantern.providerThreadId)).toBe(1);
    expect((await threadState(lantern.providerThreadId))!.state).toBe('valaszra_var');
  });
});

describe('Dani chatben adott utasítása: lezárás / spamként elrejtés (/api/ingest/thread-actions)', () => {
  it('„nem_igenyel”: lezárja, a tervezet elvetve, olvasott; „spam”: Elrejtett fül, olvasott; levél nem megy ki; napló indokkal', async () => {
    const { id: keyId } = await createIngestKey(uid, 'teszt');
    const lan = await ptid('Publishing pitch: Lantern');
    const rust = await ptid('New game pitch – Rustwood');
    const out0 = await outCount();
    const r = await chatThreadActions({ actions: [
      { providerThreadId: lan.provider_thread_id, action: 'nem_igenyel', reason: 'Dani: ugyanúgy, mint ami nem igényel választ' },
      { providerThreadId: rust.provider_thread_id, action: 'spam', reason: 'Dani: rejtsd el, ha spam' },
      { providerThreadId: 'nincs-ilyen', action: 'spam', reason: 'teszt' },
    ] }, keyId);
    expect(r.results.map((x) => x.ok)).toEqual([true, true, false]);
    expect(await threadState(lan.provider_thread_id)).toMatchObject({ state: 'nem_igenyel', unread: false });
    expect(await activeDrafts(lan.provider_thread_id)).toBe(0);
    expect(await threadState(rust.provider_thread_id)).toMatchObject({ category: 'tajekoztato', spam_decided: 'spam', unread: false });
    expect(await gmailUnread(rust.provider_thread_id)).toBe(0);
    expect(await outCount()).toBe(out0);
    const logs = await q<{ details: { action: string; reason: string } }>(`SELECT details FROM audit_log WHERE action = 'chat_thread_action' ORDER BY id`);
    expect(logs.map((l) => l.details.action)).toEqual(['nem_igenyel', 'spam']);
    expect(logs[1].details.reason).toMatch(/spam/);
  });

  it('csak aktív admin kulcsával; kulcs nélkül 401; hibás formátum 400', async () => {
    const team = (await q1<{ id: string }>(`INSERT INTO users (email, name, role, password_hash, active) VALUES ('csapat@arctavia.games', 'Csapat', 'csapattag', 'x', true) RETURNING id`))!.id;
    const { id: teamKey } = await createIngestKey(team, 'teszt');
    const lan = await ptid('Publishing pitch: Lantern');
    await expect(chatThreadActions({ actions: [{ providerThreadId: lan.provider_thread_id, action: 'spam', reason: 'teszt' }] }, teamKey)).rejects.toThrow(/admin/);
    expect((await threadState(lan.provider_thread_id))!.state).toBe('valaszra_var');
    const noKey = await POST(new Request('http://x/api/ingest/thread-actions', { method: 'POST', body: '{}' }));
    expect(noKey.status).toBe(401);
    const { key } = await createIngestKey(uid, 'teszt2');
    const bad = await POST(new Request('http://x/api/ingest/thread-actions', { method: 'POST', headers: { authorization: `Bearer ${key}` }, body: JSON.stringify({ actions: [{ providerThreadId: 'x', action: 'torles', reason: 'abc' }] }) }));
    expect(bad.status).toBe(400);
  });
});
