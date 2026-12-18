import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { setAiMode, setAIProviderForTests } from '@/lib/ai';
import { createFollowUps } from '@/lib/followup';
import { syncInbox } from '@/lib/inbox';
import { approveAndSend, preview, resetSendAsCache } from '@/lib/send';
import { autoWaiting } from '@/lib/autonomy';
import { createIngestKey, ingestBriefing, pendingForChat } from '@/lib/ingest';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/**
 * Hibajavítás (Dani 2026-12-18: „hogy hogy most ennyi válaszra váró van?”): a hétfői elutasító / lezáró leveleinkre emlékeztető-tervezet
 * készült, és a chat nem tudta lezárni őket – mind Danira várt. Most: ha a chat szerint nem kell emlékeztető (needsReply = false),
 * az emlékeztető elvetett, a levelezés „Nem igényel választ” lesz, levél nem megy ki, és új emlékeztető sem készül.
 */
let uid = '';
beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  resetSendAsCache();
  setAIProviderForTests(null);
  await setAiMode('kulso');
  uid = (await q1<{ id: string }>(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`))!.id;
});
afterEach(async () => { await setAiMode('api').catch(() => {}); setAIProviderForTests(null); });
afterAll(closePool);

const LATER = () => new Date(Date.now() + 10 * 864e5);
const thr = async () => (await q1<{ id: string; provider_thread_id: string; state: string }>(`SELECT id, provider_thread_id, state FROM mail_threads WHERE subject ILIKE '%Publishing pitch: Lantern%'`))!;
const outCount = async () => (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM demo_mailbox WHERE direction = 'out'`))!.n;
const activeDraft = async (threadId: string) => q1<{ id: string; source: string; status: string }>(`SELECT id, source, status FROM drafts WHERE thread_id = $1 AND status = 'aktiv'`, [threadId]);

/** a Lanternre elküldünk egy elutasító levelet (téma nélkül, ahogy hétfőn), és 10 nappal később lefut az emlékeztető-készítés */
async function rejectionThenFollowUp() {
  const t = await thr();
  const d = (await activeDraft(t.id))!;
  await q(`UPDATE drafts SET auto_category = NULL, tags = '{}', body = $2 WHERE id = $1`,
    [d.id, 'Hi Mira,\n\nThank you for reaching out. We will have to pass for now. We wish you all the best.\n\nBest regards,\nThe Arctavia Team']);
  const v = (await q1<{ version: number }>(`SELECT version FROM drafts WHERE id = $1`, [d.id]))!.version;
  const pv = (await preview(d.id))!;
  const r = await approveAndSend({ userId: uid, draftId: d.id, version: v, expectedLastMessageId: pv.expectedLastMessageId, idempotencyKey: 'fnn'.padEnd(24, 'x'), mode: 'egyedi' });
  expect(r, JSON.stringify(r)).toMatchObject({ ok: true });
  await syncInbox();
  expect((await createFollowUps(LATER())).created).toBe(1);
  const fu = (await activeDraft(t.id))!;
  expect(fu.source).toBe('utankovetes');
  const p = (await pendingForChat()).threads.find((x) => x.providerThreadId === t.provider_thread_id)!;
  expect(p.followUp).toBe(true);
  return { t, fu, p };
}

const base = { priority: 'alacsony' as const, summary: 'Elutasítottuk a pitchet.', waitingFor: '', reply: '', replyLang: 'en', isNewGame: false, metrics: [], warnings: [] };

describe('Emlékeztető, ha a chat szerint nem kell', () => {
  it('az emlékeztető elvetett, a levelezés „Nem igényel választ”, nem vár Danira, levél nem megy ki, új emlékeztető nem készül', async () => {
    const { t, fu, p } = await rejectionThenFollowUp();
    expect((await autoWaiting()).some((w) => w.threadId === t.id)).toBe(true);          // eddig: Danira várt
    const out0 = await outCount();
    const { id: keyId } = await createIngestKey(uid, 'teszt');
    const r = await ingestBriefing({ items: [{ ...base, providerThreadId: t.provider_thread_id, lastInboundMessageId: p.lastInboundMessageId!,
      needsReply: false, suggestedAction: 'Emlékeztető nem kell: elutasítottuk a pitchet.' }] }, keyId);
    expect(r.results[0]).toMatchObject({ ok: true, noReply: true });
    expect((await q1<{ status: string }>(`SELECT status FROM drafts WHERE id = $1`, [fu.id]))!.status).toBe('elvetve');
    expect((await thr()).state).toBe('nem_igenyel');
    expect((await autoWaiting()).some((w) => w.threadId === t.id)).toBe(false);
    expect((await pendingForChat()).threads.some((x) => x.providerThreadId === t.provider_thread_id)).toBe(false);
    expect(await outCount()).toBe(out0);
    expect((await createFollowUps(LATER())).created).toBe(0);
  });

  it('ha a chat bizonytalan (needsReply = true, téma nélkül), az emlékeztető marad, és Danira vár', async () => {
    const { t, fu, p } = await rejectionThenFollowUp();
    const { id: keyId } = await createIngestKey(uid, 'teszt');
    await ingestBriefing({ items: [{ ...base, providerThreadId: t.provider_thread_id, lastInboundMessageId: p.lastInboundMessageId!, needsReply: true,
      suggestedAction: 'Emlékeztető valószínűleg nem kell – te döntesz.', reply: 'Hi Mira,\n\nJust following up on our last email.\n\nBest regards,\nThe Arctavia Team' }] }, keyId);
    expect((await activeDraft(t.id))?.id).toBe(fu.id);
    expect((await thr()).state).toBe('valaszra_var');
    expect((await autoWaiting()).some((w) => w.threadId === t.id)).toBe(true);
  });

  it('kézzel átírt emlékeztetőhöz nem nyúl', async () => {
    const { t, fu, p } = await rejectionThenFollowUp();
    await q(`UPDATE drafts SET edited = true WHERE id = $1`, [fu.id]);
    const { id: keyId } = await createIngestKey(uid, 'teszt');
    await ingestBriefing({ items: [{ ...base, providerThreadId: t.provider_thread_id, lastInboundMessageId: p.lastInboundMessageId!,
      needsReply: false, suggestedAction: 'Emlékeztető nem kell: elutasítottuk.' }] }, keyId);
    expect((await activeDraft(t.id))?.id).toBe(fu.id);
    expect((await thr()).state).toBe('valaszra_var');
  });
});
