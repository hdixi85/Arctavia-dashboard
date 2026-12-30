import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { activateCategory, autoSendTick, autoWaiting, setThresholds } from '@/lib/autonomy';
import { givesSteamOrQuestBuild, windowsOnlyBuild } from '@/lib/build-detect';
import { asksToSign } from '@/lib/draft-tags';
import { createIngestKey, ingestBriefing, pendingForChat } from '@/lib/ingest';
import { resetSendAsCache } from '@/lib/send';
import { earlierReply } from './_earlier-reply';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';
import { scoreSeedPitches } from './_scored-pitches';

/** Dani 2026-12-22: felvásárlás / jogok / finanszírozás Steam- vagy Quest-build nélkül → udvarias „előbb build” válasz magától; Windows-build nem elég. */
type U = { id: string; role: 'admin' | 'csapattag' };
let dani: U, keyId = '';
const OFFER = 'Hello, we offer the full acquisition of our project, including exclusive rights and an asset transfer agreement. The price is $20,000. We have a Windows build: https://drive.google.com/file/d/abc/view';
const ANSWER = 'Hi Mira,\n\nThank you for reaching out and for sharing your project. We only discuss business topics after our team has played the game. Unfortunately a standalone Windows build is not enough for our evaluation, so please send us a Steam key, Steam Playtest access or a Meta Quest release channel invite to info@arctavia.games once it is available. We will be happy to take a look then.\n\nBest regards,\nThe Arctavia Team';
beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  resetSendAsCache();
  await scoreSeedPitches();
  dani = (await q1<U>(`SELECT id, role FROM users WHERE email = 'dani@arctavia.games'`))!;
  keyId = (await createIngestKey(dani.id, 'teszt')).id;
  await setThresholds({ minCases: 20, minAcceptPct: 90, samplePct: 10, dailyLimit: 10, graceMinutes: 10 }, dani);
});
afterAll(closePool);

async function offer(text = OFFER) {
  const t = (await q1<{ id: string; ptid: string; last: string; mid: string; game_id: string | null }>(`SELECT t.id, t.provider_thread_id AS ptid, t.last_inbound_id AS mid, t.game_id,
      (SELECT provider_message_id FROM mail_messages WHERE id = t.last_inbound_id) AS last FROM mail_threads t WHERE t.subject ILIKE '%Publishing pitch: Lantern%'`))!;
  await q(`UPDATE mail_messages SET body_text = $2, attachments = '[]' WHERE thread_id = $1 AND direction = 'in'`, [t.id, text]);
  return t;
}
const send = async (t: { ptid: string; last: string }, extra: Record<string, unknown> = {}) => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const r = await ingestBriefing({ items: [{ providerThreadId: t.ptid, lastInboundMessageId: t.last, priority: 'kozepes', summary: 'Felvásárlási ajánlat.', suggestedAction: 'Válasz.', needsReply: true,
    waitingFor: '', reply: ANSWER, replyLang: 'en', isNewGame: false, metrics: [], warnings: [], autoCategory: 'build_elobb', tasks: [], ...extra } as any] }, keyId);
  await q(`UPDATE drafts SET updated_at = now() - interval '1 hour' WHERE status = 'aktiv'`);
  return r.results[0];
};
const why = async (id: string) => (await autoWaiting()).find((w) => w.threadId === id)?.reasons.map((x) => x.code) ?? null;
const cat = async (id: string) => (await q1<{ c: string | null }>(`SELECT auto_category AS c FROM drafts WHERE thread_id = $1 AND status = 'aktiv'`, [id]))?.c;

describe('Felismerés', () => {
  it.each([
    'Here is a Steam key for you.', 'We have invited you to the Steam Playtest.', 'You now have access through the Quest release channel.', 'The APK is attached.', 'The Quest build is ready.',
  ])('átadott Steam- / Quest-build: %s', (s) => expect(givesSteamOrQuestBuild(s)).toBe(true));
  it.each([
    "We don't have a Steam key yet.", 'If a Steam build is essential, we could set it up.', 'I understand that a Steam build is your preferred method.', 'We are waiting on Valve for the Steam Playtest.',
    'We will send the Quest build later.', 'Here is the Windows build.', 'Our game will release on Steam.',
  ])('nem átadott: %s', (s) => expect(givesSteamOrQuestBuild(s)).toBe(false));
  it('csak Windows-build', () => {
    expect(windowsOnlyBuild(OFFER)).toBe(true);
    expect(windowsOnlyBuild('Our playable demo is ready to download.')).toBe(false);       // nem derül ki, milyen
    expect(windowsOnlyBuild('Windows build attached. Here is a Steam key too.')).toBe(false);
  });
  it.each(['Please sign the attached agreement.', 'Could you sign our NDA first?', 'We attached the contract.', 'Our term sheet is below.', 'Kérjük, írják alá – aláírás után küldjük.'])('aláírandó: %s', (s) => expect(asksToSign(s)).toBe(true));
  it.each([OFFER, 'We are open to a publishing agreement.', 'Players sign up for the beta.', 'The rights are included.'])('nem aláírandó: %s', (s) => expect(asksToSign(s)).toBe(false));
});

describe('Önálló küldés', () => {
  it('jogi szó és összeg a bejövő levélben sem állítja meg; bekapcsolva kimegy, döntési feladat és emlékeztető nélkül', async () => {
    const t = await offer();
    const p = (await pendingForChat()) as unknown as { threads: { providerThreadId: string; steamOrQuestBuild: boolean }[]; rules: string[] };
    expect(p.rules.join('\n')).toContain('Windows-buildet');
    expect(p.rules.join('\n')).toContain('qaThreads, ha open > 0');
    expect(p.threads.find((x) => x.providerThreadId === t.ptid)?.steamOrQuestBuild ?? false).toBe(false);
    expect((await send(t)).ok).toBe(true);
    expect(await why(t.id)).toEqual(['tema_ki']);                                           // amíg nincs bekapcsolva, ember küldi
    expect((await autoSendTick()).sent).toBe(0);
    await activateCategory('build_elobb', dani);
    await q(`UPDATE drafts SET tags = '{penzugy}' WHERE thread_id = $1 AND status = 'aktiv'`, [t.id]);   // a bejövő levél pénzügyi jelölése nem állítja meg
    expect(await why(t.id)).toEqual([]);
    expect(await q(`SELECT 1 FROM task_suggestions WHERE thread_id = $1 AND kind = 'dontes_elokeszites'`, [t.id])).toHaveLength(0);
    expect((await autoSendTick()).sent).toBe(1);
    const { createFollowUps } = await import('@/lib/followup');
    await createFollowUps(new Date(Date.now() + 10 * 864e5));
    expect(await q(`SELECT 1 FROM drafts WHERE thread_id = $1 AND status = 'aktiv'`, [t.id])).toHaveLength(0);
  });

  it('más témában a jogi szó továbbra is megállítja', async () => {
    const t = await offer();
    await send(t, { autoCategory: 'elso_pitch' });
    expect(await why(t.id)).not.toContain('jogi');                                          // első levelünk, semleges válasz (Dani 2026-12-30)
    await earlierReply(t.id);
    expect(await why(t.id)).toContain('jogi');
  });

  it.each([
    ['Steam-kulcsot adott', async () => { await offer(OFFER + ' Here is a Steam key for you.'); }],
    ['APK a mellékletben', async (id: string) => { await q(`UPDATE mail_messages SET attachments = '[{"name":"game.apk"}]' WHERE thread_id = $1 AND direction = 'in'`, [id]); }],
    ['„Kell” döntés', async (id: string) => { await q(`INSERT INTO publisher_decisions (thread_id, decision, gate_status, created_by) VALUES ($1, 'kell', 'nyitott', $2)`, [id, dani.id]); }],
  ])('ember dönt: %s', async (_n, change) => {
    await activateCategory('build_elobb', dani);
    const t = await offer();
    await send(t);
    expect(await why(t.id)).toEqual([]);
    await change(t.id);
    expect(await why(t.id)).toContain('build_elobb_feltetel');
    expect((await autoSendTick()).sent).toBe(0);
  });

  it('ember dönt: aláírandó szerződés / NDA, illetve pénz, jogi szó vagy hiányzó build-kérés a mi válaszunkban', async () => {
    await activateCategory('build_elobb', dani);
    const t = await offer(OFFER + ' Please sign our NDA first.');
    await send(t);
    expect(await why(t.id)).toEqual(['jogi']);
    await offer();
    const body = async (b: string) => { await q(`UPDATE drafts SET body = $2 WHERE thread_id = $1 AND status = 'aktiv'`, [t.id, b]); return why(t.id); };
    expect(await body(ANSWER)).toEqual([]);
    expect(await body(ANSWER.replace('We will be', 'We can offer $5,000. We will be'))).toContain('penzugy');
    expect(await body(ANSWER.replace('We will be', 'We can sign a contract. We will be'))).toContain('jogi');
    expect(await body('Hi Mira,\n\nThank you, we will be in touch.\n\nBest regards,\nThe Arctavia Team')).toEqual(['build_elobb_feltetel']);
  });

  it('két elküldött ilyen levél után a harmadik már ember elé kerül', async () => {
    await activateCategory('build_elobb', dani);
    const t = await offer();
    for (const n of [1, 2]) {
      await send(t);
      expect([n, await why(t.id)]).toEqual([n, []]);
      expect((await autoSendTick()).sent).toBe(1);
      // a partner újra ír
      await q(`UPDATE mail_threads SET state = 'valaszra_var' WHERE id = $1`, [t.id]);
      const m = await q1<{ id: string }>(`INSERT INTO mail_messages (thread_id, provider_message_id, direction, from_addr, from_name, to_addrs, sent_at, subject, body_text)
        SELECT thread_id, $2, 'in', from_addr, from_name, to_addrs, now() + make_interval(mins => $3), subject, $4 FROM mail_messages WHERE id = $1 RETURNING id`, [t.mid, `be-in-${n}`, n, `Round ${n}: we would still like to sell the project.`]);
      await q(`UPDATE mail_threads SET last_inbound_id = $2, last_message_id = $2 WHERE id = $1`, [t.id, m!.id]);
      t.last = `be-in-${n}`;
    }
    await send(t, { reply: ANSWER.replace('Thank you for', 'Thanks again for') });
    expect(await why(t.id)).toEqual(['build_elobb_feltetel']);
  });

  it('nem átment játék: Windows-buildnél a téma megmarad (nem elutasítás)', async () => {
    const t = await offer();
    await q(`INSERT INTO publisher_scores (thread_id, basis_key, dims, score_min, score_max, trust, prescreen) VALUES ($1, 'k', '{}', 10, 30, 50, 'nem_ment_at')`, [t.id]);
    await send(t);
    expect(await cat(t.id)).toBe('build_elobb');
  });
});

describe('Bekapcsolás az élesítéskor (112)', () => {
  it('csak akkor indul magától, ha a köszönő témát egy aktív admin már élesben bekapcsolta', async () => {
    const mode = async () => (await q1<{ mode: string; dry_run: boolean; changed_by: string | null }>(`SELECT mode, dry_run, changed_by FROM autonomy_categories WHERE key = 'build_elobb'`))!;
    const sql = (await import('fs')).readFileSync('db/migrations/112_auto_build_elobb.sql', 'utf8');
    expect((await mode()).mode).toBe('jovahagyas');
    await q(`UPDATE autonomy_categories SET mode = 'auto', dry_run = true, changed_by = $1 WHERE key = 'koszono'`, [dani.id]);
    await q(`DELETE FROM autonomy_categories WHERE key = 'folytatas'`);                      // a 112 idején még nem volt
    await pool().query(sql);
    expect((await mode()).mode).toBe('jovahagyas');                                          // próbaüzemből nem
    await q(`UPDATE autonomy_categories SET dry_run = false WHERE key = 'koszono'`);
    await pool().query(sql);
    expect(await mode()).toEqual({ mode: 'auto', dry_run: false, changed_by: dani.id });
  });
});
