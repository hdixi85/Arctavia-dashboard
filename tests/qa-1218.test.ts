import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { activateCategory, autoSendTick, autoWaiting, creatorAsksMoney, setThresholds, stripQuoted } from '@/lib/autonomy';
import { createIngestKey, ingestBriefing, pendingForChat } from '@/lib/ingest';
import { approveAndSend, preview, recoverStuckJobs, resetSendAsCache } from '@/lib/send';
import { threadAction } from '@/lib/inbox';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/**
 * QA 2026-12-18 (Dani: „átfogó QA … az automata e-mail küldést nézd meg a legeslegjobban”): az önálló küldés hibáinak javításai.
 */
type U = { id: string; role: 'admin' | 'csapattag' };
let dani: U, keyId = '', n = 0;
const key = () => `qa1218key${Date.now()}${n++}`;
beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  resetSendAsCache();
  dani = (await q1<U>(`SELECT id, role FROM users WHERE email = 'dani@arctavia.games'`))!;
  keyId = (await createIngestKey(dani.id, 'teszt')).id;
});
afterAll(closePool);

const thr = async (like: string) => (await q1<{ id: string; provider_thread_id: string; last_inbound: string; last_inbound_id: string; last_message_id: string }>(
  `SELECT t.id, t.provider_thread_id, t.last_inbound_id, t.last_message_id, (SELECT provider_message_id FROM mail_messages WHERE id = t.last_inbound_id) AS last_inbound
     FROM mail_threads t WHERE t.subject ILIKE $1`, [`%${like}%`]))!;
const draft = async (threadId: string) => q1<{ id: string; version: number; body: string; auto_category: string | null; edited: boolean }>(
  `SELECT id, version, body, auto_category, edited FROM drafts WHERE thread_id = $1 AND status = 'aktiv'`, [threadId]);
const REPLY = 'Hi Mira,\n\nThanks for the pitch. Could you share the Steam store link?\n\nBest regards,\nThe Arctavia Team';
const item = (t: { provider_thread_id: string; last_inbound: string }, extra: Record<string, unknown> = {}) => ({
  providerThreadId: t.provider_thread_id, lastInboundMessageId: t.last_inbound, priority: 'kozepes' as const, summary: 'Pitch.', suggestedAction: 'Válasz.', needsReply: true, waitingFor: '',
  reply: REPLY, replyLang: 'en', isNewGame: false, metrics: [], warnings: [], autoCategory: 'store_link' as const, ...extra });
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const ingest = (items: any[]) => ingestBriefing({ items }, keyId);

describe('A chat témája csak az általa írt szövegre kerülhet', () => {
  it('üres válasz → a meglévő tervezet NEM kap témát (a régi is törlődik)', async () => {
    const t = await thr('Publishing pitch: Lantern');
    const d0 = (await draft(t.id))!;
    await q(`UPDATE drafts SET auto_category = 'store_link' WHERE id = $1`, [d0.id]);
    const r = await ingest([item(t, { reply: '' })]);
    expect(r.results[0].ok).toBe(true);
    const d = (await draft(t.id))!;
    expect(d.body).toBe(d0.body);                       // a szöveg nem változott
    expect(d.auto_category).toBeNull();
  });

  it('„nem kell válasz” + téma: kézzel visszanyitott levelezésnél a megmaradt tervezet nem kap témát', async () => {
    const t = await thr('Publishing pitch: Lantern');
    await q(`UPDATE mail_threads SET state_overridden = true WHERE id = $1`, [t.id]);
    await ingest([item(t, { needsReply: false, reply: '' })]);
    expect((await draft(t.id))!.auto_category).toBeNull();
  });

  it('a chat átírja a tervezetet, de nem ad témát → a régi téma nem marad rajta', async () => {
    const t = await thr('Publishing pitch: Lantern');
    await ingest([item(t)]);
    expect((await draft(t.id))!.auto_category).toBe('store_link');
    await ingest([item(t, { reply: REPLY.replace('Steam store link', 'trailer'), autoCategory: undefined })]);
    const d = (await draft(t.id))!;
    expect(d.body).toContain('trailer');
    expect(d.auto_category).toBeNull();
  });

});

describe('Közben új levél jött', () => {
  it('régi lastInboundMessageId → elutasítva, a tervezet és az összefoglaló nem változik; hiányzó azonosító → elutasítva', async () => {
    const t = await thr('Publishing pitch: Lantern');
    const d0 = (await draft(t.id))!;
    const r = await ingest([item(t, { lastInboundMessageId: 'regi-level-azonosito' })]);
    expect(r.results[0]).toMatchObject({ ok: false });
    expect((await draft(t.id))!.body).toBe(d0.body);
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM briefing_items WHERE thread_id = $1 AND source = 'chat'`, [t.id]))!.n).toBe(0);
    const r2 = await ingest([item(t, { lastInboundMessageId: undefined })]);
    expect(r2.results[0]).toMatchObject({ ok: false });
    expect(r2.results[0].reason).toMatch(/lastInboundMessageId/);
  });
});

describe('Küldés előtti újraellenőrzés (zár alatt)', () => {
  it('kikapcsolt téma / eltérő téma / elrejtett levelezés → AUTO_CHANGED, nem megy ki; a worker nem rögzíti „megpróbálta”-ként', async () => {
    const t = await thr('Publishing pitch: Lantern');
    const d = (await draft(t.id))!;
    await q(`UPDATE drafts SET auto_category = 'store_link' WHERE id = $1`, [d.id]);
    const pv = (await preview(d.id))!;
    const r = await approveAndSend({ userId: dani.id, draftId: d.id, version: d.version, expectedLastMessageId: pv.expectedLastMessageId, idempotencyKey: key(), mode: 'koteg', auto: 'store_link' });
    expect(r).toMatchObject({ ok: false, code: 'AUTO_CHANGED' });      // a téma nincs bekapcsolva
    // bekapcsolva, de a levelezést közben elrejtették
    await q(`INSERT INTO autonomy_cases (category, source, verdict, ref_id) SELECT 'store_link', 'proba', 'jo', gen_random_uuid() FROM generate_series(1, 20)`);
    await activateCategory('store_link', dani);
    await q(`UPDATE mail_threads SET hidden_at = now() WHERE id = $1`, [t.id]);
    const r2 = await approveAndSend({ userId: dani.id, draftId: d.id, version: d.version, expectedLastMessageId: pv.expectedLastMessageId, idempotencyKey: key(), mode: 'koteg', auto: 'store_link' });
    expect(r2).toMatchObject({ ok: false, code: 'AUTO_CHANGED' });
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM send_approvals WHERE draft_id = $1`, [d.id]))!.n).toBe(0);
  });

  it('a worker: ha a jóváhagyás közben ütközik (ember épp jóváhagyta), nem rögzít önálló küldést', async () => {
    const t = await thr('Publishing pitch: Lantern');
    const d = (await draft(t.id))!;
    await q(`INSERT INTO autonomy_cases (category, source, verdict, ref_id) SELECT 'store_link', 'proba', 'jo', gen_random_uuid() FROM generate_series(1, 20)`);
    await activateCategory('store_link', dani);
    await setThresholds({ minCases: 20, minAcceptPct: 90, samplePct: 10, dailyLimit: 10, graceMinutes: 10 }, dani);
    await q(`UPDATE drafts SET auto_category = 'store_link', updated_at = now() - interval '1 hour' WHERE id = $1`, [d.id]);
    // a téma közben törlődik (a chat újraírta) – a worker kiolvasása után; itt: a jelölés a jóváhagyás előtt eltér
    await q(`UPDATE drafts SET auto_category = 'elso_pitch' WHERE id = $1`, [d.id]);
    const res = await autoSendTick();
    expect(res.sent).toBe(0);
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM auto_sends`))!.n).toBe(0);
  });
});

describe('Pénzügy és jogi szűrő', () => {
  it('creator-kérdés: a creator díja a bejövő levélben megállítja; első pitchnél (Dani 2026-12-16) nem', async () => {
    const t = await thr('Publishing pitch: Lantern');
    const d = (await draft(t.id))!;
    await q(`INSERT INTO autonomy_cases (category, source, verdict, ref_id) SELECT k, 'proba', 'jo', gen_random_uuid() FROM unnest(ARRAY['creator_rutin','elso_pitch']) k, generate_series(1, 20)`);
    await activateCategory('creator_rutin', dani);
    await activateCategory('elso_pitch', dani);
    await q(`UPDATE drafts SET body = $2, tags = '{}', auto_category = 'creator_rutin', updated_at = now() - interval '1 hour' WHERE id = $1`, [d.id, REPLY]);
    await q(`UPDATE mail_messages SET body_text = 'Our rate is $500 per video. Can you send a key?' WHERE id = $1`, [t.last_inbound_id]);
    const why = async () => (await autoWaiting()).find((w) => w.threadId === t.id)?.reasons.map((r) => r.code) ?? [];
    expect(await why()).toContain('penzugy');
    await q(`UPDATE drafts SET auto_category = 'elso_pitch' WHERE id = $1`, [d.id]);
    expect(await why()).not.toContain('penzugy');
    // médiakit: százalék és nézettség nem díjkérés
    await q(`UPDATE drafts SET auto_category = 'creator_rutin' WHERE id = $1`, [d.id]);
    await q(`UPDATE mail_messages SET body_text = 'Media kit: 120k subscribers, 65% US audience, engagement rate 5.2%. Could I get a key?' WHERE id = $1`, [t.last_inbound_id]);
    expect(await why()).not.toContain('penzugy');
    expect(creatorAsksMoney('Our rate card: 300 USD per Short')).toBe(true);
    expect(creatorAsksMoney('Sponsored video possible')).toBe(true);
    expect(creatorAsksMoney('I love the gameplay, 65% of my viewers play VR')).toBe(false);
  });

  it('jogi szó csak az idézett (régi) részben → nem állít meg; a partner saját szövegében → megállít', async () => {
    const quoted = 'Thanks, here is the trailer.\n\nOn Mon, 15 Dec 2026 at 10:00, Arctavia <info@arctavia.games> wrote:\n> We cannot sign an NDA at this stage.\n> Best';
    expect(stripQuoted(quoted)).toBe('Thanks, here is the trailer.\n');
    expect(stripQuoted('Line one\n> quoted contract\nLine two')).toBe('Line one\nLine two');
    expect(stripQuoted('Hi\nOn Mon, Dec 15, 2026 at 10:00 AM Arctavia <info@arctavia.games>\nwrote:\n> NDA')).toBe('Hi');
    // a partner idézet alá írt saját válasza megmarad (abban az NDA megállít)
    expect(stripQuoted('On Mon, Arctavia <info@arctavia.games> wrote:\n> Could you send the build?\nSure – but we need an NDA signed first.')).toContain('NDA');
    expect(stripQuoted('Szia,\nKovács Péter <p@x.hu> írta:\n> régi szöveg')).toBe('Szia,');
    const t = await thr('Publishing pitch: Lantern');
    const d = (await draft(t.id))!;
    await q(`UPDATE drafts SET body = $2, tags = '{}', auto_category = 'store_link', updated_at = now() - interval '1 hour' WHERE id = $1`, [d.id, REPLY]);
    const why = async () => (await autoWaiting()).find((w) => w.threadId === t.id)?.reasons.map((r) => r.code) ?? [];
    await q(`UPDATE mail_messages SET body_text = $2 WHERE id = $1`, [t.last_inbound_id, quoted]);
    expect(await why()).not.toContain('jogi');
    await q(`UPDATE mail_messages SET body_text = 'We would like to sign an NDA before sending the build.' WHERE id = $1`, [t.last_inbound_id]);
    expect(await why()).toContain('jogi');
  });
});

describe('Beragadt küldés', () => {
  it('„küldés alatt” maradt (újraindulás) → ellenőrzés alatt → visszaellenőrizve; „ellenőrzés alatt” → visszaellenőrizve, ha elment', async () => {
    const t = await thr('időtúllépéssel');                              // a demó-postafiók időtúllépést jelez, de a levél elmegy
    const d = (await draft(t.id))!;
    const pv = (await preview(d.id))!;
    const r = await approveAndSend({ userId: dani.id, draftId: d.id, version: d.version, expectedLastMessageId: pv.expectedLastMessageId, idempotencyKey: key(), mode: 'egyedi' });
    expect(r.status).toBe('ellenorzes_alatt');
    expect(await recoverStuckJobs()).toEqual({ moved: 0, reconciled: 0, notStarted: 0, resumed: 0 });   // még friss
    await q(`UPDATE send_jobs SET updated_at = now() - interval '10 minutes'`);
    expect(await recoverStuckJobs()).toEqual({ moved: 0, reconciled: 1, notStarted: 0, resumed: 0 });
    expect((await q1<{ status: string }>(`SELECT status FROM send_jobs`))!.status).toBe('elkuldve');
    // „küldés alatt” beragadt feladat
    await q(`UPDATE send_jobs SET status = 'kuldes_alatt', updated_at = now() - interval '20 minutes'`);
    const s = await recoverStuckJobs();
    expect(s.moved).toBe(1);
    expect((await q1<{ status: string }>(`SELECT status FROM send_jobs`))!.status).toBe('ellenorzes_alatt');
  });

  it('2026-12-20: „sorban” maradt (a küldés el sem indult) → ha semmi nem változott, egyszer újrapróbálja ugyanazt a jóváhagyott levelet; ha változott vagy vészleállítás van: sikertelen, nem küld', async () => {
    const t = await thr('Publishing pitch: Lantern');
    const d = (await draft(t.id))!;
    const pv = (await preview(d.id))!;
    const r = await approveAndSend({ userId: dani.id, draftId: d.id, version: d.version, expectedLastMessageId: pv.expectedLastMessageId, idempotencyKey: key(), mode: 'egyedi' });
    expect(r.status).toBe('elkuldve');
    const outs = async () => (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM demo_mailbox WHERE direction = 'out'`))!.n;
    // a jóváhagyás után megszakadt feladatot utánozzuk: a tervezet, a levelezés és a küldés visszaállítva a küldés előtti állapotra
    const stuck = async () => {
      await q(`UPDATE drafts SET status = 'aktiv' WHERE id = $1`, [d.id]);
      await q(`DELETE FROM mail_messages WHERE thread_id = $1 AND direction = 'out' AND created_at > now() - interval '1 hour'`, [t.id]);
      await q(`UPDATE mail_threads SET last_message_id = (SELECT thread_last_message_id FROM send_approvals LIMIT 1), state = 'valaszra_var' WHERE id = $1`, [t.id]);
      await q(`UPDATE send_jobs SET status = 'sorban', provider_message_id = NULL, updated_at = now() - interval '5 minutes'`);
      await q(`DELETE FROM demo_mailbox WHERE direction = 'out' AND headers->>'X-Arctavia-Send-Id' = (SELECT marker FROM send_jobs LIMIT 1)`);   // a valóságban el sem ment
    };
    // 1) semmi nem változott → egyszer újra elküldi (ugyanaz a jóváhagyott szöveg)
    await stuck();
    const out0 = await outs();
    expect((await recoverStuckJobs()).resumed).toBe(0);                   // még friss – a kérés épp küldheti
    await q(`UPDATE send_jobs SET updated_at = now() - interval '20 minutes'`);
    expect(await recoverStuckJobs()).toMatchObject({ resumed: 1, notStarted: 0 });
    expect((await q1<{ status: string }>(`SELECT status FROM send_jobs`))!.status).toBe('elkuldve');
    expect(await outs()).toBe(out0 + 1);
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'send_resumed'`))!.n).toBe(1);
    expect(await recoverStuckJobs()).toMatchObject({ resumed: 0, notStarted: 0 });   // csak egyszer
    // 2) közben új levél jött a levelezésbe → nem küldi, „sikertelen”, újra jóvá kell hagyni
    await stuck();
    await q(`UPDATE send_jobs SET updated_at = now() - interval '20 minutes'`);
    await q(`UPDATE mail_threads SET last_message_id = (SELECT id FROM mail_messages WHERE thread_id = $1 AND id <> (SELECT thread_last_message_id FROM send_approvals LIMIT 1) LIMIT 1) WHERE id = $1`, [t.id]);
    const out1 = await outs();
    expect(await recoverStuckJobs()).toMatchObject({ resumed: 0, notStarted: 1 });
    const j = (await q1<{ status: string; last_error: string }>(`SELECT status, last_error FROM send_jobs`))!;
    expect(j.status).toBe('sikertelen');
    expect(j.last_error).toContain('el sem indult');
    expect(await outs()).toBe(out1);
    // 3) vészleállítás → nem küldi
    await stuck();
    await q(`UPDATE send_jobs SET updated_at = now() - interval '20 minutes'`);
    await q(`INSERT INTO app_settings (key, value, updated_at) VALUES ('stops', '{"email":{"on":true,"by":null,"at":null,"reason":"teszt"}}', now())
             ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`);
    expect(await recoverStuckJobs()).toMatchObject({ resumed: 0, notStarted: 1 });
    expect((await q1<{ last_error: string }>(`SELECT last_error FROM send_jobs`))!.last_error).toContain('vészleállítva');
    expect(await outs()).toBe(out1);
  });
});

describe('Visszakerül a chathez / visszasorolás', () => {
  it('a chat válasza nem volt teljes, de van (sablon-) tervezet → a következő körben újra megkapja', async () => {
    const t = await thr('Publishing pitch: Lantern');
    await ingest([item(t, { reply: 'Hi Mira,\n\nWe can meet on [date].\n\nBest regards,\nThe Arctavia Team' })]);
    expect((await draft(t.id))).not.toBeNull();
    expect((await pendingForChat()).threads.some((x) => x.providerThreadId === t.provider_thread_id)).toBe(true);
    await ingest([item(t)]);                                            // most teljes
    expect((await pendingForChat()).threads.some((x) => x.providerThreadId === t.provider_thread_id)).toBe(false);
  });

  it('„Visszasorolom”: a visszaállított tervezet nem megy ki magától (a téma törlődik)', async () => {
    const t = await thr('Publishing pitch: Lantern');
    await ingest([item(t)]);
    expect((await draft(t.id))!.auto_category).toBe('store_link');
    await threadAction(t.id, { type: 'nem_igenyel' } as never, dani.id);
    await threadAction(t.id, { type: 'visszasorol' } as never, dani.id);
    const d = (await draft(t.id))!;
    expect(d).not.toBeNull();
    expect(d.auto_category).toBeNull();
  });
});

describe('Dani 2026-12-18 döntései (1A, 2A, 5A)', () => {
  it('2A: új téma „Udvarias nemleges válasz” – alapból KI, kapu nélkül bekapcsolható, magától kimegy, utána nincs emlékeztető', async () => {
    expect((await q1<{ mode: string }>(`SELECT mode FROM autonomy_categories WHERE key = 'nemleges'`))!.mode).toBe('jovahagyas');
    const t = await thr('Publishing pitch: Lantern');
    const body = 'Hi Mira,\n\nThank you for reaching out. We are not looking for external services at the moment, so we will have to pass. We wish you all the best.\n\nBest regards,\nThe Arctavia Team';
    const r = await ingest([item(t, { reply: body, autoCategory: 'nemleges' })]);
    expect(r.results[0].ok).toBe(true);
    expect((await draft(t.id))!.auto_category).toBe('nemleges');
    const why = async () => (await autoWaiting()).find((w) => w.threadId === t.id)?.reasons.map((x) => x.code) ?? [];
    expect(await why()).toContain('tema_ki');
    await activateCategory('nemleges', dani);                                  // kapu nélkül (nincs eset)
    await setThresholds({ minCases: 20, minAcceptPct: 90, samplePct: 10, dailyLimit: 10, graceMinutes: 10 }, dani);
    await q(`UPDATE drafts SET updated_at = now() - interval '1 hour' WHERE thread_id = $1 AND status = 'aktiv'`, [t.id]);
    expect(await why()).toEqual([]);
    const res = await autoSendTick();
    expect(res.sent).toBe(1);
    const { createFollowUps } = await import('@/lib/followup');
    expect((await createFollowUps(new Date(Date.now() + 10 * 864e5))).created).toBe(0);   // nemleges válasz után nincs emlékeztető
  });

  it('1A: a chat utasítása szerint NDA / szerződés → ember dönt (a köszönő / elutasítás leírásából kikerült az NDA)', async () => {
    const p = await pendingForChat() as unknown as { rules: string[]; autoCategories: { key: string; when: string }[] };
    expect(p.rules.join(' ')).toMatch(/NDA, kizárólagosság[^.]*autoCategory = null, ember dönt/);
    expect(p.rules.join(' ')).not.toMatch(/NDA-t vagy feltételeket kér/);
    for (const c of p.autoCategories.filter((x) => x.key === 'koszono' || x.key === 'elutasitas')) expect(c.when).not.toMatch(/NDA/);
    expect(p.autoCategories.map((c) => c.key)).toContain('nemleges');
  });
});

describe('Dani 2026-12-18: 6A', () => {
  it('első pitch + pénzkérés: anyagbekérő válasz magától, a pénzügyi döntés feladat-javaslatként megmarad (ha a chat kihagyja, az app veszi fel)', async () => {
    const t = await thr('Publishing pitch: Lantern');
    await q(`UPDATE mail_messages SET body_text = 'We are looking for milestone funding of $40,000. Here is our pitch deck.' WHERE id = $1`, [t.last_inbound_id]);
    const body = 'Hi Mira,\n\nThank you for submitting your game. We can talk about the details after our evaluation. Could you share the Steam store link and a gameplay video?\n\nBest regards,\nThe Arctavia Team';
    await ingest([item(t, { reply: body, autoCategory: 'elso_pitch', tasks: [] })]);
    expect((await draft(t.id))!.auto_category).toBe('elso_pitch');
    const s = await q<{ kind: string }>(`SELECT kind FROM task_suggestions WHERE thread_id = $1`, [t.id]);
    expect(s.map((x) => x.kind)).toEqual(['dontes_elokeszites']);
  });
});

describe('Dani 2026-12-18: elakadt levelezés lezárása („lezaras”)', () => {
  const mail = async (ptid: string, id: string, dir: 'in' | 'out', body: string, hoursAgo: number) => {
    const from = dir === 'in' ? 'mira@lantern.example' : 'info@arctavia.games', to = dir === 'in' ? '{info@arctavia.games}' : '{mira@lantern.example}';
    await q(`INSERT INTO demo_mailbox (provider_message_id, provider_thread_id, direction, from_addr, from_name, to_addrs, cc_addrs, subject, body_text, headers, sent_at, unread)
      VALUES ($2, $1, $3, $4, 'X', $5, '{}', 'Re: Lantern', $6, '{}', now() - make_interval(hours => $7), $8)`, [ptid, id, dir, from, to, body, hoursAgo, dir === 'in']);
  };
  const ASK1 = 'Could you send us a Steam key or a Meta Quest build of Lantern?';
  const ASK2 = 'Just checking in: we still need a Steam key or a Quest build to evaluate Lantern.';
  const CLOSE = 'Hi Mira,\n\nThank you for keeping us updated. Unfortunately we cannot take Lantern further at the moment. If a playable version becomes available later, we will be glad to take a look.\n\nBest regards,\nThe Arctavia Team';
  async function stalled() {
    const t0 = await thr('Publishing pitch: Lantern');
    const { syncInbox } = await import('@/lib/inbox');
    await mail(t0.provider_thread_id, 'lz-out-1', 'out', ASK1, 50);
    await mail(t0.provider_thread_id, 'lz-in-1', 'in', 'Thanks, we are working on it.', 40);
    await mail(t0.provider_thread_id, 'lz-out-2', 'out', ASK2, 30);
    await mail(t0.provider_thread_id, 'lz-in-2', 'in', 'Here are some new screenshots of the ocean level.', 1);
    await syncInbox();
    // a minta első levele buildet + kulcsot küld – az elakadt eset az, amikor ilyen nem jött
    await q(`UPDATE mail_messages SET body_text = 'Hello, we are pitching Lantern Drift, a co-op exploration game for Quest.' WHERE direction = 'in' AND provider_message_id NOT LIKE 'lz-%'
      AND thread_id = (SELECT id FROM mail_threads WHERE subject ILIKE '%Publishing pitch: Lantern%')`);
    return thr('Publishing pitch: Lantern');
  }
  const why = async (threadId: string) => (await autoWaiting()).find((w) => w.threadId === threadId)?.reasons.map((x) => x.code) ?? [];

  it('legalább 3 partnerlevél + 2 idézet a mi kéréseinkből → lezaras téma, bekapcsolva magától kimegy, utána nincs emlékeztető', async () => {
    const t = await stalled();
    expect((await pendingForChat()).threads.find((x) => x.providerThreadId === t.provider_thread_id)?.partnerMessages).toBeGreaterThanOrEqual(3);
    const r = await ingest([item(t, { reply: CLOSE, autoCategory: 'lezaras', closing: { kind: 'nem_halad', evidence: [ASK1, ASK2] } })]);
    expect(r.results[0]).toMatchObject({ ok: true });
    expect((await draft(t.id))!.auto_category).toBe('lezaras');
    expect(await why(t.id)).toContain('tema_ki');
    await activateCategory('lezaras', dani);
    await setThresholds({ minCases: 20, minAcceptPct: 90, samplePct: 10, dailyLimit: 10, graceMinutes: 10 }, dani);
    await q(`UPDATE drafts SET updated_at = now() - interval '1 hour' WHERE thread_id = $1 AND status = 'aktiv'`, [t.id]);
    expect(await why(t.id)).toEqual([]);
    // „Kell” döntés / átment előszűrés → ember dönt
    await q(`INSERT INTO publisher_scores (thread_id, basis_key, dims, score_min, score_max, trust, prescreen) VALUES ($1, 'k', '{}', 60, 80, 50, 'atment')`, [t.id]);
    expect(await why(t.id)).toContain('lezaras_feltetel');
    await q(`DELETE FROM publisher_scores WHERE thread_id = $1`, [t.id]);
    // ha a partner buildet küldött / ígért, és még senki nem próbálta ki → ember dönt (4A)
    await q(`UPDATE mail_messages SET body_text = 'Playable build: https://brightmoth.example/build' WHERE provider_message_id = 'lz-in-1'`);
    expect(await why(t.id)).toContain('lezaras_feltetel');
    await q(`UPDATE mail_messages SET body_text = 'Thanks, we are working on it.' WHERE provider_message_id = 'lz-in-1'`);
    expect((await autoSendTick()).sent).toBe(1);
    const { createFollowUps } = await import('@/lib/followup');
    expect((await createFollowUps(new Date(Date.now() + 10 * 864e5))).created).toBe(0);
  });

  it('kevés partnerlevél, nem szó szerinti idézet vagy hiányzó indoklás → nincs téma (ember dönt), és megmondja, miért', async () => {
    const t0 = await thr('Publishing pitch: Lantern');
    const r0 = await ingest([item(t0, { reply: CLOSE, autoCategory: 'lezaras', closing: { kind: 'nem_halad', evidence: [ASK1, ASK2] } })]);
    expect(r0.results[0].reason).toMatch(/legalább 3 partnerlevél/);
    expect((await draft(t0.id))!.auto_category).toBeNull();
    const t = await stalled();
    const r1 = await ingest([item(t, { reply: CLOSE, autoCategory: 'lezaras', closing: { kind: 'nem_halad', evidence: [ASK1, 'We asked for the build three times already.'] } })]);
    expect(r1.results[0].reason).toMatch(/idézet/);
    expect((await draft(t.id))!.auto_category).toBeNull();
    const r2 = await ingest([item(t, { reply: CLOSE + ' ', autoCategory: 'lezaras' })]);
    expect(r2.results[0].reason).toMatch(/closing/);
    expect((await draft(t.id))!.auto_category).toBeNull();
  });
});
