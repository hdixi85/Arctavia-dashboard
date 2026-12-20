import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { createFollowUps } from '@/lib/followup';
import { syncInbox } from '@/lib/inbox';
import { approveAndSend, preview, resetSendAsCache } from '@/lib/send';
import { createIngestKey, pendingForChat } from '@/lib/ingest';
import { ingestSentKinds, sentToClassify } from '@/lib/sent-kinds';
import { setAiMode } from '@/lib/ai';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';
import { scoreSeedPitches } from './_scored-pitches';

/**
 * Dani 2026-12-20 („Szinkronizálja le – olvassa a Gmail elküldötteket, értelmezze és kategorizálja”): a téma nélkül / a Gmailből küldött
 * levelünket a Claude sorolja be; elutasítás / köszönő után nincs emlékeztető, besorolásig (külső módban) legfeljebb 7 napot vár.
 */
type U = { id: string; role: 'admin' | 'csapattag' };
let dani: U, keyId = '';
const REJECT = 'Hi Mira,\n\nThank you for submitting Lantern. Unfortunately it is not the right fit for our publishing portfolio right now. We wish you the best of luck.\n\nBest regards,\nThe Arctavia Team';
beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  await scoreSeedPitches();
  resetSendAsCache();
  dani = (await q1<U>(`SELECT id, role FROM users WHERE email = 'dani@arctavia.games'`))!;
  keyId = (await createIngestKey(dani.id, 'teszt')).id;
});
afterEach(async () => { delete process.env.AI_PROVIDER; await setAiMode('api').catch(() => {}); });
afterAll(closePool);

/** A Lantern tervezetét TÉMA NÉLKÜL küldjük el (mintha kézzel / a Gmailből ment volna) – a fajtáját nem ismerjük. */
async function sendLanternUnknown(body: string) {
  const t = (await q1<{ id: string }>(`SELECT id FROM mail_threads WHERE subject ILIKE '%Publishing pitch: Lantern%'`))!;
  const d = (await q1<{ id: string }>(`SELECT id FROM drafts WHERE thread_id = $1 AND status = 'aktiv'`, [t.id]))!;
  await q(`UPDATE drafts SET auto_category = NULL, body = $2, tags = '{}' WHERE id = $1`, [d.id, body]);
  const v = (await q1<{ version: number }>(`SELECT version FROM drafts WHERE id = $1`, [d.id]))!.version;
  const pv = (await preview(d.id))!;
  const r = await approveAndSend({ userId: dani.id, draftId: d.id, version: v, expectedLastMessageId: pv.expectedLastMessageId, idempotencyKey: 'sk' + Date.now(), mode: 'egyedi' });
  expect(r.ok).toBe(true);
  await syncInbox();
  return (await q1<{ provider_message_id: string }>(`SELECT provider_message_id FROM mail_messages WHERE thread_id = $1 AND direction = 'out' ORDER BY sent_at DESC LIMIT 1`, [t.id]))!.provider_message_id;
}
const day = (n: number) => new Date(Date.now() + n * 864e5);

describe('Kimenő levelek besorolása', () => {
  it('a Claude listája tartalmazza; idézet nélkül / rossz idézettel nem fogadja el; elutasításként besorolva nincs emlékeztető', async () => {
    const pmid = await sendLanternUnknown(REJECT);
    const list = await sentToClassify();
    expect(list.map((x) => x.providerMessageId)).toContain(pmid);
    expect((await pendingForChat()).sentKinds.open).toBeGreaterThanOrEqual(1);
    const bad = await ingestSentKinds({ items: [{ providerMessageId: pmid, kind: 'elutasitas', quote: 'we would love to publish it' }] }, keyId);
    expect(bad.results[0].ok).toBe(false);
    const ok = await ingestSentKinds({ items: [{ providerMessageId: pmid, kind: 'elutasitas', quote: 'not the right fit for our publishing portfolio' }] }, keyId);
    expect(ok.results[0].ok).toBe(true);
    expect((await sentToClassify()).map((x) => x.providerMessageId)).not.toContain(pmid);
    expect((await createFollowUps(day(10))).created).toBe(0);
  });

  it('érdemi levél után marad az emlékeztető; külső módban a besorolásig legfeljebb 7 napot vár', async () => {
    process.env.AI_PROVIDER = 'anthropic';
    await setAiMode('kulso');
    await sendLanternUnknown('Hi Mira,\n\nThanks for the pitch. Could you send us the Steam store link and a playable Quest build?\n\nBest regards,\nThe Arctavia Team');
    expect((await createFollowUps(day(6))).created).toBe(0);           // még nincs besorolva – vár
    expect((await createFollowUps(day(10))).created).toBe(1);          // 7 nap után a régi szabály szerint
  });
});
