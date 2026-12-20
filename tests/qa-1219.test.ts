import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { activateCategory, autoSendTick, setThresholds } from '@/lib/autonomy';
import { createIngestKey, ingestBriefing } from '@/lib/ingest';
import { resetSendAsCache } from '@/lib/send';
import { incompleteParts } from '@/lib/placeholders';
import { moneyOffer } from '@/lib/draft-tags';
import { addCreator } from '@/lib/creators';
import { linkThreadsPending } from '@/lib/games';
import { setMailProviderForTests } from '@/lib/mail';
import { createOutreachDrafts, recoverStuckOutreach } from '@/lib/outreach';
import { spendYt, ytQuota } from '@/lib/influencers/discovery';
import { callTool } from '@/lib/mcp/tools';
import { buildFacts } from '@/lib/monthly-report';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';
import { scoreSeedPitches } from './_scored-pitches';

/** Teljes rendszerteszt, 1. kör (2026-12-19, Dani: „teljes teszt az egész rendszerre, bugjavítás és optimalizálás”): a levélfolyamat javításai. */

describe('kitöltetlen sablonrész: nagybetűs sablon-főnév, üres vonal, <név>', () => {
  it('ezek kitöltetlenek (nem mehet ki)', () => {
    for (const s of ['Thanks for sending [Game Title]!', 'Hi [Developer],', 'Best, [Studio]', 'on [Platform]', 'see [Steam Page]', 'about [Game]', 'Hi ___,', 'Hi <name>,'])
      expect(incompleteParts(s).length, s).toBeGreaterThan(0);
  });
  it('ezek rendben vannak (tárgy-címke, e-mail-cím, sima szöveg)', () => {
    for (const s of ['Re: [Pitch] Lantern Drift', '[EXTERNAL] Hello', 'Our [Meta Quest] page', 'Mark <mark.ablonczy@arctavia.games>', 'Thanks for the trailer, it looks great.'])
      expect(incompleteParts(s), s).toEqual([]);
  });
});

describe('pénzügyi ajánlat a válaszunkban', () => {
  it('kiírt pénznem, költség, bevételmegosztás, fizetés-ígéret, „30k” → pénzügy', () => {
    for (const s of ['We can pay you 5000 dollars.', 'We can offer a 70/30 split.', 'We would cover the porting costs.', 'We offer 30k.', 'A revenue split is possible.', 'We will pay for the port.'])
      expect(moneyOffer(s), s).toBe(true);
  });
  it('hétköznapi mondatok nem pénzügyek', () => {
    for (const s of ['We will review your game and get back to you.', 'The split-screen co-op looks great.', 'Runs in 4K on PC.', 'Please pay attention to the build notes.', 'Could you send the 12/18 build?'])
      expect(moneyOffer(s), s).toBe(false);
  });
});

describe('adatbázis', () => {
  type U = { id: string; role: 'admin' | 'csapattag' };
  let dani: U, keyId = '';
  beforeEach(async () => {
    await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await migrate(false);
    await seed(false);
    resetSendAsCache();
    dani = (await q1<U>(`SELECT id, role FROM users WHERE email = 'dani@arctavia.games'`))!;
    keyId = (await createIngestKey(dani.id, 'teszt')).id;
  });
  afterEach(() => setMailProviderForTests(undefined));
  afterAll(closePool);

  it('creator-megkeresés: a megszakadt küldés (újraindulás) ellenőrizendő lesz, majd visszaellenőrizve – újra soha nem küldi', async () => {
    await linkThreadsPending(50);
    const gameId = (await q1<{ id: string }>(`SELECT id FROM games WHERE name = 'Lantern Drift'`))!.id;
    const c = await addCreator({ url: 'https://www.youtube.com/@stuck', name: 'stuck', followers: 1000, focus: ['vr'], businessEmail: 'biz@stuck.example', emailSource: 'https://www.youtube.com/@stuck/about' }, dani.id);
    await createOutreachDrafts([c.id], gameId, 'bemutatkozas', 'arctavia', null, dani.id, { mode: 'sablon' });
    const d = (await q1<{ id: string }>(`SELECT id FROM outreach_drafts`))!;
    await q(`UPDATE outreach_drafts SET status = 'kuldes_alatt', updated_at = now() - interval '5 minutes' WHERE id = $1`, [d.id]);
    expect(await recoverStuckOutreach()).toEqual({ moved: 0, reconciled: 0 });          // 15 percen belül még küldhet
    await q(`UPDATE outreach_drafts SET updated_at = now() - interval '20 minutes' WHERE id = $1`, [d.id]);
    expect((await recoverStuckOutreach()).moved).toBe(1);
    expect((await q1<{ status: string }>(`SELECT status FROM outreach_drafts WHERE id = $1`, [d.id]))!.status).toBe('ellenorizendo');
    await q(`UPDATE outreach_drafts SET updated_at = now() - interval '6 minutes' WHERE id = $1`, [d.id]);
    expect((await recoverStuckOutreach()).reconciled).toBe(1);
    const after = (await q1<{ status: string }>(`SELECT status FROM outreach_drafts WHERE id = $1`, [d.id]))!;
    expect(after.status).toBe('sikertelen');                                          // nem találta az elküldöttek között → újra sorba állítható, nem küldte el
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM demo_mailbox WHERE direction = 'out' AND headers->>'X-Arctavia-Send-Id' LIKE 'outreach-%'`))!.n).toBe(0);
  });

  it('önálló küldés: a próbaüzem nem fogyasztja az éles napi limitet', async () => {
    await scoreSeedPitches();
    const t = (await q1<{ id: string; provider_thread_id: string; last_inbound: string }>(`SELECT t.id, t.provider_thread_id, (SELECT provider_message_id FROM mail_messages WHERE id = t.last_inbound_id) AS last_inbound
      FROM mail_threads t WHERE t.subject ILIKE '%Publishing pitch: Lantern%'`))!;
    await ingestBriefing({ items: [{ providerThreadId: t.provider_thread_id, lastInboundMessageId: t.last_inbound, priority: 'kozepes', summary: 'Pitch.', suggestedAction: 'Válasz.', needsReply: true, waitingFor: '',
      reply: 'Hi Mira,\n\nThanks for the pitch. Could you share the Steam store link?\n\nBest regards,\nThe Arctavia Team', replyLang: 'en', isNewGame: false, metrics: [], warnings: [], autoCategory: 'store_link' }] }, keyId);
    await q(`INSERT INTO autonomy_cases (category, source, verdict, ref_id) SELECT 'store_link', 'proba', 'jo', gen_random_uuid() FROM generate_series(1, 20)`);
    await activateCategory('store_link', dani);
    await setThresholds({ minCases: 20, minAcceptPct: 90, samplePct: 10, dailyLimit: 1, graceMinutes: 10 }, dani);
    await q(`UPDATE drafts SET updated_at = now() - interval '1 hour', ready_at = now() - interval '1 hour' WHERE thread_id = $1 AND status = 'aktiv'`, [t.id]);
    // ma már volt egy próbaüzemes „küldés” (másik témában)
    await q(`INSERT INTO auto_sends (category, draft_id, draft_version, thread_id, dry_run, status, message, body, to_addrs) SELECT 'koszono', d.id, 999, d.thread_id, true, 'proba', 'x', 'x', '{}' FROM drafts d LIMIT 1`);
    const res = await autoSendTick();
    expect(res.sent).toBe(1);
  });

  it('YouTube-keret: párhuzamos könyvelésnél sem vész el növelés', async () => {
    const now = new Date();
    await Promise.all(Array.from({ length: 20 }, () => spendYt(now, { searches: 1, units: 100 })));
    expect(await ytQuota(now)).toMatchObject({ searches: 20, units: 2000 });
  });

  it('Claude-csatlakozó: belső levelezés azonosítóval sem kérhető le', async () => {
    const t = (await q1<{ id: string }>(`SELECT id FROM mail_threads LIMIT 1`))!;
    await q(`UPDATE mail_threads SET internal = true WHERE id = $1`, [t.id]);
    const r = await callTool('levelezes', { id: t.id }, { id: dani.id, name: 'Dani', role: 'admin', grantId: 'x' });
    expect(r).toMatchObject({ ok: true, data: { hiba: 'Nincs ilyen levelezés.' } });
  });

  it('havi elemzés: a hónap csak akkor lezárt, ha a Steam-adat a hónap végéig megjött', async () => {
    await q(`INSERT INTO steam_fin_runs (kind, started_at, finished_at, ok) VALUES ('sync', '2026-11-01 05:00:00+00', '2026-11-01 05:00:00+00', true)`);
    await q(`INSERT INTO steam_fin_dates (date, date_text, status) VALUES ('2026-10-05', '2026/10/05', 'done')`);
    // utolsó letöltés okt. 31-én (csendes-óceáni idő) → teljes adat csak okt. 30-ig
    const f = await buildFacts('2026-10-01', new Date('2026-11-02T08:00:00Z'));
    expect(f.monthComplete).toBe(false);
    expect(f.coverage.steamCompleteUntil).toBe('2026-10-30');
    await q(`INSERT INTO steam_fin_runs (kind, started_at, finished_at, ok) VALUES ('sync', '2026-11-02 05:00:00+00', '2026-11-02 05:00:00+00', true)`);
    expect((await buildFacts('2026-10-01', new Date('2026-11-02T08:00:00Z'))).monthComplete).toBe(true);
  });
});
