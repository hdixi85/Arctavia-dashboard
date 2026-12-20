import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { activateCategory, autoSendTick, autoWaiting, setDryRun, setThresholds } from '@/lib/autonomy';
import { createIngestKey } from '@/lib/ingest';
import { resetSendAsCache } from '@/lib/send';
import { POST as briefPOST } from '@/app/api/ingest/briefing/route';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';
import { scoreSeedPitches } from './_scored-pitches';

/**
 * 2026-12-17 (kódátnézés): az önálló küldés biztonsági hézagai.
 * - kézzel átírt tervezet soha nem megy ki magától (akkor sem, ha a chat témát adott);
 * - ha a chat szövege nem került a tervezetbe, a témája sem kerül rá;
 * - átmeneti küldési hiba (pl. a Gmail épp nem elérhető) nem zárja ki véglegesen a tervezetet;
 * - későbbre tett levelezés emlékeztetője nem megy ki;
 * - ha közben válaszoltunk, a chat nem nyitja újra a levelezést.
 */
type U = { id: string; role: 'admin' | 'csapattag' };
let dani: U;
const draftOf = async (like: string) => (await q1<{ id: string; version: number; thread_id: string; last_message_id: string; provider_thread_id: string; last_inbound: string }>(
  `SELECT d.id, d.version, d.thread_id, t.last_message_id, t.provider_thread_id, (SELECT provider_message_id FROM mail_messages WHERE id = t.last_inbound_id) AS last_inbound
     FROM drafts d JOIN mail_threads t ON t.id = d.thread_id WHERE d.status = 'aktiv' AND t.subject ILIKE $1`, [`%${like}%`]))!;
const why = async (threadId: string) => (await autoWaiting()).find((w) => w.threadId === threadId)?.reasons.map((r) => r.code) ?? null;
async function liveStoreLink() {
  await activateCategory('koszono', dani);                         // kapu nélkül bekapcsolható téma
  await setDryRun('koszono', true, dani);
  await setThresholds({ minCases: 20, minAcceptPct: 90, samplePct: 10, dailyLimit: 10, graceMinutes: 10 }, dani);
}
const REPLY = 'Hi Mira,\n\nThank you for the materials. We will review them and get back to you.\n\nBest regards,\nThe Arctavia Team';

beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  await scoreSeedPitches();
  resetSendAsCache();
  dani = (await q1<U>(`SELECT id, role FROM users WHERE email = 'dani@arctavia.games'`))!;
});
afterAll(closePool);

describe('önálló küldés – biztonság', () => {
  it('kézzel átírt tervezet: témával sem megy ki magától („kezi”)', async () => {
    const d = await draftOf('Lantern');
    await liveStoreLink();
    await q(`UPDATE drafts SET auto_category = 'koszono', body = $2, tags = '{}', updated_at = now() - interval '1 hour' WHERE id = $1`, [d.id, REPLY]);
    expect(await why(d.thread_id)).toEqual([]);
    await q(`UPDATE drafts SET edited = true WHERE id = $1`, [d.id]);
    expect(await why(d.thread_id)).toEqual(['kezi']);
    expect(await autoSendTick()).toEqual({ sent: 0, dry: 0, rejected: 0 });
  });

  it('a chat témája nem kerül a kézzel átírt tervezetre (a chat szövege sem került bele)', async () => {
    const d = await draftOf('Lantern');
    await q(`UPDATE drafts SET edited = true, body = 'Hi Mira, let us set up a call next week. Dani', auto_category = NULL WHERE id = $1`, [d.id]);
    const k = (await createIngestKey(dani.id, 'teszt')).key;
    const res = await briefPOST(new Request('http://x/api/ingest/briefing', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${k}` },
      body: JSON.stringify({ items: [{ providerThreadId: d.provider_thread_id, lastInboundMessageId: d.last_inbound, priority: 'kozepes', summary: 'Anyagot küldött.', suggestedAction: 'Átnézni.',
        needsReply: true, waitingFor: '', reply: REPLY, replyLang: 'en', isNewGame: false, metrics: [], warnings: [], autoCategory: 'koszono' }] }) }));
    expect(res.status).toBe(200);
    const now = (await q1<{ body: string; auto_category: string | null }>(`SELECT body, auto_category FROM drafts WHERE id = $1`, [d.id]))!;
    expect(now).toEqual({ body: 'Hi Mira, let us set up a call next week. Dani', auto_category: null });
  });

  it('átmeneti küldési hiba (pl. a feladói fiók épp nem érhető el): nem rögzíti „megpróbálta”-ként, a következő körben újra próbálja', async () => {
    const d = await draftOf('Lantern');
    await activateCategory('koszono', dani);                        // élesben
    await setThresholds({ minCases: 20, minAcceptPct: 90, samplePct: 10, dailyLimit: 10, graceMinutes: 10 }, dani);
    await q(`UPDATE drafts SET auto_category = 'koszono', body = $2, tags = '{}', updated_at = now() - interval '1 hour' WHERE id = $1`, [d.id, REPLY]);
    await q(`INSERT INTO app_settings (key, value) VALUES ('mail_from_address', '"rossz-cim"') ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`);
    resetSendAsCache();
    expect(await autoSendTick()).toEqual({ sent: 0, dry: 0, rejected: 0 });
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM auto_sends`))!.n).toBe(0);
    expect(await why(d.thread_id)).toEqual([]);                    // nem „mar_megprobalta”
    await q(`DELETE FROM app_settings WHERE key = 'mail_from_address'`);
    resetSendAsCache();
    expect((await autoSendTick()).sent).toBe(1);
  });

  it('későbbre tett levelezés emlékeztetője nem megy ki magától; a lezárté sem', async () => {
    const d = await draftOf('Lantern');
    await activateCategory('utankovetes', dani);
    await setDryRun('utankovetes', true, dani);
    await setThresholds({ minCases: 20, minAcceptPct: 90, samplePct: 10, dailyLimit: 10, graceMinutes: 10 }, dani);
    await q(`UPDATE drafts SET source = 'utankovetes', auto_category = 'utankovetes', reply_to_message_id = $2, updated_at = now() - interval '1 hour' WHERE id = $1`, [d.id, d.last_message_id]);
    for (const st of ['kesobbre', 'nem_igenyel']) {
      await q(`UPDATE mail_threads SET state = $2 WHERE id = $1`, [d.thread_id, st]);
      expect([st, await why(d.thread_id)]).toEqual([st, null]);     // nincs is a várakozók között
      expect(await autoSendTick()).toEqual({ sent: 0, dry: 0, rejected: 0 });
    }
    await q(`UPDATE mail_threads SET state = 'megvalaszolva' WHERE id = $1`, [d.thread_id]);
    expect(await why(d.thread_id)).not.toBeNull();                   // a „mi írtunk utoljára” emlékeztető továbbra is
  });

  it('ha amíg a chat dolgozott, válaszoltunk: a chat nem nyitja újra a levelezést, és nem ír új tervezetet', async () => {
    const d = await draftOf('Lantern');
    await q(`UPDATE drafts SET status = 'elvetve' WHERE id = $1`, [d.id]);
    // a mi válaszunk lett az utolsó levél (pl. a Gmailből)
    const out = await q1<{ id: string }>(`INSERT INTO mail_messages (thread_id, provider_message_id, direction, from_addr, from_name, to_addrs, cc_addrs, subject, body_text, sent_at)
      VALUES ($1, 'kezi-valasz-1', 'out', 'info@arctavia.games', 'Arctavia', '{}', '{}', 'Re', 'Thanks!', now()) RETURNING id`, [d.thread_id]);
    await q(`UPDATE mail_threads SET last_message_id = $2, state = 'megvalaszolva' WHERE id = $1`, [d.thread_id, out!.id]);
    const k = (await createIngestKey(dani.id, 'teszt')).key;
    const res = await briefPOST(new Request('http://x/api/ingest/briefing', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${k}` },
      body: JSON.stringify({ items: [{ providerThreadId: d.provider_thread_id, lastInboundMessageId: d.last_inbound, priority: 'kozepes', summary: 'x', suggestedAction: 'x',
        needsReply: true, waitingFor: '', reply: REPLY, replyLang: 'en', isNewGame: false, metrics: [], warnings: [], autoCategory: 'koszono' }] }) }));
    expect(res.status).toBe(200);
    expect((await q1<{ state: string }>(`SELECT state FROM mail_threads WHERE id = $1`, [d.thread_id]))!.state).toBe('megvalaszolva');
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM drafts WHERE thread_id = $1 AND status = 'aktiv'`, [d.thread_id]))!.n).toBe(0);
  });
});

describe('„Visszasorolom” után nem marad beragadva', () => {
  it('a „Nem igényel választ” javaslat törlődik, a visszaállított tervezet nem „nem_kell_valasz”', async () => {
    const { threadAction } = await import('@/lib/inbox');
    const d = await draftOf('Lantern');
    await q(`UPDATE mail_threads SET state = 'nem_igenyel', no_reply_suggested = true WHERE id = $1`, [d.thread_id]);
    await q(`UPDATE drafts SET status = 'elvetve' WHERE id = $1`, [d.id]);
    await threadAction(d.thread_id, { type: 'visszasorol' }, dani.id);
    expect((await q1<{ no_reply_suggested: boolean; state: string }>(`SELECT no_reply_suggested, state FROM mail_threads WHERE id = $1`, [d.thread_id]))).toEqual({ no_reply_suggested: false, state: 'valaszra_var' });
    expect(await why(d.thread_id)).not.toContain('nem_kell_valasz');
  });
});
