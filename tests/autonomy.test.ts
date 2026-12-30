import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import {
  activateCategory, answerQuestion, autoSendTick, autonomyStatus, autoWaiting, createShadowTests, decideShadow, pauseCategory, requestCalibration,
  restartCategoryCount, reviewSample, setDryRun, setThresholds, shadowForChat, shadowToRate,
} from '@/lib/autonomy';
import { createRule, setRuleStatus, updateRule } from '@/lib/coach';
import { categoriesForScopes } from '@/lib/autonomy-reset';
import { createIngestKey, MONEY_DECISION_TASK, pendingForChat } from '@/lib/ingest';
import { mentionsBuild } from '@/lib/build-detect';
import { humanDecisions } from '@/lib/decisions';
import { RUBRIC_VERSION } from '@/lib/publisher-score';
import { approveAndSend, resetSendAsCache } from '@/lib/send';
import { setStop } from '@/lib/stops';
import { apiDenied } from '@/lib/permissions';
import { GET as autoGET, POST as autoPOST } from '@/app/api/ingest/autonomy/route';
import { POST as briefPOST } from '@/app/api/ingest/briefing/route';
import { earlierReply } from './_earlier-reply';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';
import { scoreSeedPitches } from './_scored-pitches';

/**
 * 5.3 Önállósági kapu (Dani 2026-12-14: 20 eset / téma; a 90% és a 0 kritikus hiba a leírás szerint).
 * Alapból minden jóváhagyásos; AUTO-t csak admin kapcsol, rögtön élesben indul (próbaüzemre visszaváltható); a soha-nem-automatikus esetek kimaradnak.
 */
type U = { id: string; role: 'admin' | 'csapattag' };
let dani: U, mark: U, n = 0;
const key = () => `autokey${Date.now()}${n++}`;
const outCount = async () => (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM demo_mailbox WHERE direction = 'out' AND provider_message_id LIKE 'demo-out-%'`))!.n;
const draftOf = async (like: string) => (await q1<{ id: string; version: number; thread_id: string; last_message_id: string }>(
  `SELECT d.id, d.version, d.thread_id, t.last_message_id FROM drafts d JOIN mail_threads t ON t.id = d.thread_id WHERE d.status = 'aktiv' AND t.subject ILIKE $1`, [`%${like}%`]))!;
/** n db ellenőrzött eset beírása egy kategóriába (a számláláson belül). */
async function cases(cat: string, nOk: number, opts: { bad?: number; critical?: boolean; source?: string } = {}) {
  for (let i = 0; i < nOk + (opts.bad ?? 0); i++)
    await q(`INSERT INTO autonomy_cases (category, source, verdict, critical, ref_id) VALUES ($1, $2, $3, $4, gen_random_uuid())`,
      [cat, opts.source ?? 'proba', i < nOk ? 'jo' : 'modositott', !!opts.critical && i >= nOk]);
}
const cat = async (k: string) => (await autonomyStatus()).categories.find((c) => c.key === k)!;

beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  await scoreSeedPitches();
  resetSendAsCache();
  dani = (await q1<U>(`SELECT id, role FROM users WHERE email = 'dani@arctavia.games'`))!;
  mark = (await q1<U>(`SELECT id, role FROM users WHERE email = 'mark.ablonczy@arctavia.games'`))!;
});
afterAll(closePool);

describe('Mérés és kapu', () => {
  it('alapból minden téma jóváhagyásos, a küszöb 20 eset / 90% / 0 kritikus', async () => {
    const s = await autonomyStatus();
    expect(s.thresholds).toEqual({ minCases: 20, minAcceptPct: 90, samplePct: 10, dailyLimit: 100, graceMinutes: 10 });
    expect(s.categories.map((c) => [c.key, c.mode, c.gate.ok])).toEqual([
      ['elso_pitch', 'jovahagyas', false], ['store_link', 'jovahagyas', false], ['creator_rutin', 'jovahagyas', false], ['utankovetes', 'jovahagyas', false],
      ['koszono', 'jovahagyas', false], ['elutasitas', 'jovahagyas', false], ['nemleges', 'jovahagyas', false], ['lezaras', 'jovahagyas', false], ['qa_visszajelzes', 'jovahagyas', false], ['build_elobb', 'jovahagyas', false], ['folytatas', 'jovahagyas', false]]);
  });

  it('élő jóváhagyás: besorolt tervezet → eset (kézi módosítás nélkül jó, szerkesztve módosított); besorolatlan nem számít', async () => {
    const a = await draftOf('Lantern');
    await q(`UPDATE drafts SET auto_category = 'elso_pitch' WHERE id = $1`, [a.id]);
    expect((await approveAndSend({ userId: dani.id, draftId: a.id, version: a.version, expectedLastMessageId: a.last_message_id, idempotencyKey: key(), mode: 'egyedi' })).ok).toBe(true);
    const b = await draftOf('Free Steam key');
    await q(`UPDATE drafts SET auto_category = 'creator_rutin', edited = true WHERE id = $1`, [b.id]);
    await approveAndSend({ userId: dani.id, draftId: b.id, version: b.version, expectedLastMessageId: b.last_message_id, idempotencyKey: key(), mode: 'egyedi' });
    const c = await draftOf('időtúllépéssel');   // nincs besorolva
    await approveAndSend({ userId: dani.id, draftId: c.id, version: c.version, expectedLastMessageId: c.last_message_id, idempotencyKey: key(), mode: 'egyedi' });
    const rows = await q<{ category: string; source: string; verdict: string }>(`SELECT category, source, verdict FROM autonomy_cases ORDER BY category`);
    expect(rows).toEqual([{ category: 'creator_rutin', source: 'eles', verdict: 'modositott' }, { category: 'elso_pitch', source: 'eles', verdict: 'jo' }]);
  });

  it('a kapu: 20 eset, legalább 90% jó, 0 kritikus, és próbakör is kell', async () => {
    await cases('store_link', 19);
    expect((await cat('store_link')).gate.missing[0]).toMatch(/még 1 ellenőrzött eset/);
    await cases('store_link', 1);
    expect((await cat('store_link')).gate.ok).toBe(true);
    await cases('store_link', 0, { bad: 3, source: 'eles' });      // összesen 20/23 = 86,9%; a próbakör 20/20 marad
    const s = await cat('store_link');
    expect([s.acceptPct, s.probaPct]).toEqual([86.9, 100]);
    expect(s.gate.missing).toEqual(['a változtatás nélkül jó arány 86.9% (legalább 90% kell)']);
    await cases('elso_pitch', 25, { source: 'eles' });              // csak élő eset → próbakör hiányzik
    expect((await cat('elso_pitch')).gate.missing).toEqual(['még nincs próbakör-eset (régi levélen)']);
    await cases('creator_rutin', 25, { bad: 1, critical: true });  // 25/26 = 96%, de 1 kritikus
    expect((await cat('creator_rutin')).gate.missing.join(' ')).toMatch(/1 kritikus hiba/);
  });

  it('creator-téma: próbakör nélkül, csak élő esetekből is nyílik (Dani 2026-12-15: B); ha van próbakör-eset, annak is ≥90% kell', async () => {
    await cases('creator_rutin', 19, { source: 'eles' });
    expect((await cat('creator_rutin')).gate.missing).toEqual(['még 1 ellenőrzött eset kell (19/20)']);
    await cases('creator_rutin', 1, { source: 'eles' });
    const c = await cat('creator_rutin');
    expect([c.gate.ok, c.probaCases, c.probaOptional]).toEqual([true, 0, true]);
    await cases('creator_rutin', 0, { bad: 1 });                    // 1 rossz próbakör-eset: 20/21 = 95,2%, de a próbakör 0%
    expect((await cat('creator_rutin')).gate.missing).toEqual(['a próbakör aránya 0% (legalább 90% kell)']);
    await cases('utankovetes', 25, { source: 'eles' });             // a többi témánál a próbakör marad kötelező
    const u = await cat('utankovetes');
    expect([u.probaOptional, u.gate.missing]).toEqual([false, ['még nincs próbakör-eset (régi levélen)']]);
  });

  it('közös szabály változása újraindítja a számlálást; személyes nem; kézi újraindítás csak adminnak', async () => {
    await cases('store_link', 20);
    expect((await cat('store_link')).gate.ok).toBe(true);
    await createRule(mark, { text: 'Tegezve írj a magyar partnereknek.', kind: 'szemelyes' });
    expect((await cat('store_link')).cases).toBe(20);
    await new Promise((r) => setTimeout(r, 5));
    await createRule(dani, { text: 'Mindig kérj Quest-verziót a VR-pitchnél.', kind: 'vallalati' });
    const s = await cat('store_link');
    expect([s.cases, s.gate.ok, s.countReason]).toEqual([0, false, 'Új közös szabály']);
    await expect(restartCategoryCount('store_link', mark)).rejects.toThrow(/csak admin/);
  });

  it('témánkénti számlálás: a témához kötött szabály csak azt a témát indítja újra; minden levélre szóló vagy ismeretlen hatókör mindet', async () => {
    const wait = () => new Promise((r) => setTimeout(r, 5));
    const n = async () => Object.fromEntries((await autonomyStatus()).categories.map((c) => [c.key, c.cases]));
    for (const k of ['elso_pitch', 'store_link', 'creator_rutin', 'utankovetes', 'koszono', 'elutasitas']) await cases(k, 3);
    await wait();
    const creatorRule = await createRule(dani, { text: 'Creatornak mindig angolul írj.', scope: 'Rutin creator-kérdés', kind: 'vallalati' });
    expect(await n()).toEqual({ elso_pitch: 3, store_link: 3, creator_rutin: 0, utankovetes: 3, koszono: 3, elutasitas: 3, nemleges: 0, lezaras: 0, qa_visszajelzes: 0, build_elobb: 0, folytatas: 0 });
    expect((await cat('creator_rutin')).countReason).toBe('Új közös szabály');

    await cases('creator_rutin', 2); await wait();
    await setRuleStatus(creatorRule, dani, 'inaktiv');                                   // kikapcsolás is csak a saját témáját
    expect(await n()).toEqual({ elso_pitch: 3, store_link: 3, creator_rutin: 0, utankovetes: 3, koszono: 3, elutasitas: 3, nemleges: 0, lezaras: 0, qa_visszajelzes: 0, build_elobb: 0, folytatas: 0 });

    await cases('creator_rutin', 2); await wait();
    const pitchRule = await createRule(dani, { text: 'Első pitchnél kérj trailert.', scope: 'Első válasz egy játékbeküldésre', kind: 'vallalati' });
    expect(await n()).toEqual({ elso_pitch: 0, store_link: 3, creator_rutin: 2, utankovetes: 3, koszono: 3, elutasitas: 3, nemleges: 0, lezaras: 0, qa_visszajelzes: 0, build_elobb: 0, folytatas: 0 });

    await cases('elso_pitch', 1); await wait();                                           // szerkesztés, hatókörváltással: a régi és az új téma is
    const v = (await q1<{ version: number }>(`SELECT version FROM reply_rules WHERE id = $1`, [pitchRule]))!.version;
    await updateRule(pitchRule, dani, { text: 'Kérj trailert.', scope: 'Store link / anyag bekérése', exceptions: '', expectVersion: v });
    expect(await n()).toEqual({ elso_pitch: 0, store_link: 0, creator_rutin: 2, utankovetes: 3, koszono: 3, elutasitas: 3, nemleges: 0, lezaras: 0, qa_visszajelzes: 0, build_elobb: 0, folytatas: 0 });

    await cases('store_link', 1); await wait();
    await createRule(dani, { text: 'Személyes szabály nem számít.', scope: 'Utánkövetés', kind: 'szemelyes' });
    expect(await n()).toEqual({ elso_pitch: 0, store_link: 1, creator_rutin: 2, utankovetes: 3, koszono: 3, elutasitas: 3, nemleges: 0, lezaras: 0, qa_visszajelzes: 0, build_elobb: 0, folytatas: 0 });
    await createRule(dani, { text: 'VR-pitchnél kérj Quest-verziót.', scope: 'VR-pitch', kind: 'vallalati' });   // nem téma neve → mind
    expect(await n()).toEqual({ elso_pitch: 0, store_link: 0, creator_rutin: 0, utankovetes: 0, koszono: 0, elutasitas: 0, nemleges: 0, lezaras: 0, qa_visszajelzes: 0, build_elobb: 0, folytatas: 0 });
    expect(categoriesForScopes(['', 'Utánkövetés'])).toHaveLength(11);
    expect(categoriesForScopes(['Pitch elutasítása'])).toEqual(['elutasitas']);
    expect(categoriesForScopes([' utánkövetés '])).toEqual(['utankovetes']);
  });

  it('052 egyszeri visszaszámolás: a régi „mindent nulláz” után témánként az utolsó saját szabályváltozástól számol; kézi újraindítás marad', async () => {
    const wait = () => new Promise((r) => setTimeout(r, 5));
    const n = async () => Object.fromEntries((await autonomyStatus()).categories.map((c) => [c.key, c.cases]));
    await createRule(dani, { text: 'Minden levélben köszönd meg a megkeresést.', kind: 'vallalati' }); await wait();   // minden témára
    await createRule(dani, { text: 'Anyagbekérésnél kérj trailert.', scope: 'Store link / anyag bekérése', kind: 'vallalati' }); await wait();
    for (const k of ['elso_pitch', 'store_link', 'creator_rutin', 'utankovetes']) await cases(k, 4);
    await wait();
    const cr = await createRule(dani, { text: 'Creatornak mindig angolul írj.', scope: 'Rutin creator-kérdés', kind: 'vallalati' }); await wait();
    await cases('creator_rutin', 1); await wait();
    const ver = (await q1<{ version: number }>(`SELECT version FROM reply_rules WHERE id = $1`, [cr]))!.version;
    await updateRule(cr, dani, { text: 'Mindig angolul írj.', scope: 'Utánkövetés', exceptions: '', expectVersion: ver }); await wait();   // a régi téma is újraindul
    await cases('creator_rutin', 2);
    await restartCategoryCount('utankovetes', dani); await wait();
    await q(`UPDATE autonomy_categories SET count_from = now(), count_reason = 'Új közös szabály'`);        // ahogy a régi kód nullázott
    expect(await n()).toEqual({ elso_pitch: 0, store_link: 0, creator_rutin: 0, utankovetes: 0, koszono: 0, elutasitas: 0, nemleges: 0, lezaras: 0, qa_visszajelzes: 0, build_elobb: 0, folytatas: 0 });
    const { readFileSync } = await import('node:fs');
    await q(readFileSync('db/migrations/052_autonomy_count_per_topic.sql', 'utf8'));
    expect(await n()).toEqual({ elso_pitch: 4, store_link: 4, creator_rutin: 2, utankovetes: 0, koszono: 0, elutasitas: 0, nemleges: 0, lezaras: 0, qa_visszajelzes: 0, build_elobb: 0, folytatas: 0 });
    expect((await cat('store_link')).countReason).toMatch(/Témánkénti számlálás/);
    await q(readFileSync('db/migrations/052_autonomy_count_per_topic.sql', 'utf8'));                     // ismételve sem hoz későbbre / nem változtat
    expect(await n()).toEqual({ elso_pitch: 4, store_link: 4, creator_rutin: 2, utankovetes: 0, koszono: 0, elutasitas: 0, nemleges: 0, lezaras: 0, qa_visszajelzes: 0, build_elobb: 0, folytatas: 0 });
  });
});

describe('Bekapcsolás és visszakapcsolás', () => {
  it('creator és utánkövetés: admin kapu nélkül is bekapcsolhatja (Dani 2026-12-15: A), naplózva; kritikus hiba után nem; a többi témánál marad a kapu', async () => {
    const c0 = await cat('creator_rutin');
    expect([c0.gate.ok, c0.gateOptional, c0.canActivate]).toEqual([false, true, true]);
    await expect(activateCategory('creator_rutin', mark)).rejects.toThrow(/csak admin/);
    await activateCategory('creator_rutin', dani);
    expect(await cat('creator_rutin')).toMatchObject({ mode: 'auto', dryRun: false });
    const log = await q<{ action: string; details: { cases: number } }>(`SELECT action, details FROM audit_log WHERE entity_id = 'creator_rutin' AND action LIKE 'autonomy_activated%' ORDER BY action`);
    expect(log.map((l) => l.action)).toEqual(['autonomy_activated', 'autonomy_activated_without_gate']);
    expect(log[1].details.cases).toBe(0);

    await cases('utankovetes', 3, { bad: 1, critical: true });                     // kritikus hiba → itt sem kapcsolható be
    const u = await cat('utankovetes');
    expect([u.gateOptional, u.canActivate]).toEqual([true, false]);
    await expect(activateCategory('utankovetes', dani)).rejects.toThrow(/1 kritikus hiba/);

    const p = await cat('elso_pitch');
    expect([p.gateOptional, p.canActivate]).toEqual([false, false]);
    await expect(activateCategory('elso_pitch', dani)).rejects.toThrow(/Még nem kapcsolható be/);
  });

  it('csak admin, csak teljesült kapuval; rögtön élesben indul; próbaüzem/éles váltás csak adminnak; vissza Csapattag is', async () => {
    await expect(activateCategory('store_link', dani)).rejects.toThrow(/Még nem kapcsolható be/);
    await cases('store_link', 20);
    await expect(activateCategory('store_link', mark)).rejects.toThrow(/csak admin/);
    await activateCategory('store_link', dani);
    expect(await cat('store_link')).toMatchObject({ mode: 'auto', dryRun: false });   // Dani, 2026-12-14: próbaüzem nélkül
    await expect(setDryRun('store_link', true, mark)).rejects.toThrow(/csak admin/);
    await setDryRun('store_link', true, dani);
    expect((await cat('store_link')).dryRun).toBe(true);
    await setDryRun('store_link', false, dani);
    expect((await cat('store_link')).dryRun).toBe(false);
    await pauseCategory('store_link', mark);
    expect(await cat('store_link')).toMatchObject({ mode: 'jovahagyas', dryRun: true });
    await expect(setDryRun('store_link', false, dani)).rejects.toThrow(/Előbb kapcsold be/);
    await expect(setThresholds({ minCases: 5, minAcceptPct: 90, samplePct: 10, dailyLimit: 10, graceMinutes: 0 }, mark)).rejects.toThrow(/csak admin/);
  });
});

describe('Önálló küldés (worker)', () => {
  async function ready(like: string, catKey = 'store_link') {
    const d = await draftOf(like);
    await q(`UPDATE drafts SET auto_category = $2, updated_at = now() - interval '1 hour' WHERE id = $1`, [d.id, catKey]);
    return d;
  }
  async function enable(live: boolean) {
    await cases('store_link', 20);
    await activateCategory('store_link', dani);
    if (!live) await setDryRun('store_link', true, dani);
    await setThresholds({ minCases: 20, minAcceptPct: 90, samplePct: 10, dailyLimit: 10, graceMinutes: 10 }, dani);
  }

  it('kikapcsolva semmit nem csinál; próbaüzemben rögzíti, de nem küld', async () => {
    await ready('Lantern');
    expect(await autoSendTick()).toEqual({ sent: 0, dry: 0, rejected: 0 });
    await enable(false);
    const out0 = await outCount();
    expect(await autoSendTick()).toMatchObject({ dry: 1, sent: 0 });
    expect(await outCount()).toBe(out0);
    expect((await q1<{ status: string; dry_run: boolean }>(`SELECT status, dry_run FROM auto_sends`))).toEqual({ status: 'proba', dry_run: true });
    expect((await q1<{ unread: boolean }>(`SELECT t.unread FROM mail_threads t WHERE t.subject LIKE 'Publishing pitch: Lantern%'`))!.unread).toBe(true);   // próbaüzem: ember dönt → olvasatlan marad
    expect(await autoSendTick()).toMatchObject({ dry: 0 });          // ugyanazt a változatot nem veszi újra
  });

  it('emlékeztető: csak akkor megy magától, ha a chat kifejezetten rutinnak jelölte (a worker sablon-emlékeztetője magától nem)', async () => {
    const d = await draftOf('Lantern');
    await q(`UPDATE drafts SET source = 'utankovetes', auto_category = NULL, reply_to_message_id = $2, updated_at = now() - interval '1 hour' WHERE id = $1`, [d.id, d.last_message_id]);
    await activateCategory('utankovetes', dani);                     // kapu nélkül (Dani 2026-12-15: A)
    await setDryRun('utankovetes', true, dani);
    await setThresholds({ minCases: 20, minAcceptPct: 90, samplePct: 10, dailyLimit: 10, graceMinutes: 10 }, dani);
    expect(await autoSendTick()).toEqual({ sent: 0, dry: 0, rejected: 0 });
    await q(`UPDATE drafts SET auto_category = 'utankovetes' WHERE id = $1`, [d.id]);
    const r = await autoSendTick();
    expect(r.dry + r.rejected).toBe(1);
    expect(r.sent).toBe(0);
  });

  it('Köszönő / átnézzük (Dani 2026-12-16): kapu nélkül bekapcsolható; a bejövő pénzügyi kérés nem állítja meg (B), a saját szövegben lévő pénzügyi szó igen', async () => {
    const d = await ready('Lantern', 'koszono');
    await activateCategory('koszono', dani);                          // kapu nélkül („Kapu nélkül”)
    await setDryRun('koszono', true, dani);
    await setThresholds({ minCases: 20, minAcceptPct: 90, samplePct: 10, dailyLimit: 10, graceMinutes: 10 }, dani);
    const why = async () => (await autoWaiting()).find((w) => w.threadId === d.thread_id)!.reasons.map((r) => r.code);
    await q(`UPDATE drafts SET tags = '{penzugy}', body = 'Hi,\n\nThank you for the materials. We will review them, and we can discuss the details after our evaluation.\n\nBest regards,\nThe Arctavia Team' WHERE id = $1`, [d.id]);   // a pitch finanszírozást kér
    expect(await why()).toEqual([]);
    await q(`UPDATE drafts SET body = body || '\nWe could cover the funding.' WHERE id = $1`, [d.id]);
    expect(await why()).toContain('penzugy');                                      // a saját szövegben vállalt / említett pénz megállít
    expect(await autoSendTick()).toMatchObject({ dry: 0, sent: 0 });
    await q(`UPDATE drafts SET body = replace(body, '\nWe could cover the funding.', '') WHERE id = $1`, [d.id]);
    expect(await autoSendTick()).toMatchObject({ dry: 1, sent: 0 });
    await q(`UPDATE drafts SET auto_category = 'store_link' WHERE id = $1`, [d.id]);
    expect(await why()).not.toContain('penzugy');                                  // első levelünknél a semleges válasz mehet (Dani 2026-12-30)
    await earlierReply(d.thread_id);
    expect(await why()).toContain('penzugy');                                      // később más témánál a bejövő pénzügyi jelölés továbbra is megállít
  });

  it('Pitch elutasítása: csak ha a legutóbbi Publisher Score szerint az előszűrés nem ment át, és nincs „Kell” döntés', async () => {
    const d = await ready('Lantern', 'elutasitas');
    await q(`UPDATE mail_messages SET body_text = 'We are looking for milestone funding for our game.', attachments = '[]' WHERE thread_id = $1 AND direction = 'in'`, [d.thread_id]);   // build nélkül (lásd a kipróbálatlan-build tesztet)
    await q(`UPDATE drafts SET tags = '{penzugy}', body = 'Hi,\n\nThank you for sending us your game. It is not a fit for our portfolio right now. We wish you the best of luck.\n\nBest regards,\nThe Arctavia Team' WHERE id = $1`, [d.id]);
    await activateCategory('elutasitas', dani);
    await setDryRun('elutasitas', true, dani);
    await setThresholds({ minCases: 20, minAcceptPct: 90, samplePct: 10, dailyLimit: 10, graceMinutes: 10 }, dani);
    const why = async () => (await autoWaiting()).find((w) => w.threadId === d.thread_id)!.reasons.map((r) => r.code);
    expect(await why()).toEqual(['nincs_elutasitasi_alap']);                       // nincs pont → ember dönt; a bejövő finanszírozási kérés itt nem akadály
    const ps = async (prescreen: string) => q(`INSERT INTO publisher_scores (thread_id, basis_key, dims, score_min, score_max, trust, prescreen, rubric_version) VALUES ($1, 'k', '{}', 10, 40, 50, $2, $3)`, [d.thread_id, prescreen, RUBRIC_VERSION]);
    await ps('adat_kell');
    expect(await why()).toEqual(['nincs_elutasitasi_alap']);
    await new Promise((r) => setTimeout(r, 5));
    await ps('nem_ment_at');
    expect(await why()).toEqual([]);
    await q(`INSERT INTO publisher_decisions (thread_id, decision, gate_status, created_by) VALUES ($1, 'kell', 'QA', $2)`, [d.thread_id, dani.id]);
    expect(await why()).toEqual(['nincs_elutasitasi_alap']);                       // „Kell” döntés után soha nem utasít el magától
    await new Promise((r) => setTimeout(r, 5));
    await q(`INSERT INTO publisher_decisions (thread_id, decision, gate_status, created_by) VALUES ($1, 'nem_kell', 'QA', $2)`, [d.thread_id, dani.id]);
    await q(`UPDATE drafts SET body = body || '\nOur fee would be $500.' WHERE id = $1`, [d.id]);
    expect(await why()).toContain('penzugy');                                      // a saját szövegben lévő összeg viszont megállít
    await q(`UPDATE drafts SET body = replace(body, '\nOur fee would be $500.', '') WHERE id = $1`, [d.id]);
    expect(await autoSendTick()).toMatchObject({ dry: 1, sent: 0 });
  });

  it('régi szabályverziójú pont (2026-12-24): amíg a chat újra nem pontozza, az elutasítás nem megy ki magától, de nem is emberi döntés', async () => {
    const d = await ready('Lantern', 'elutasitas');
    await q(`UPDATE mail_messages SET body_text = 'Here is our pitch deck.', attachments = '[]' WHERE thread_id = $1 AND direction = 'in'`, [d.thread_id]);
    await q(`UPDATE drafts SET body = 'Hi,\n\nThank you for sending us your game. It is not a fit for our portfolio right now. We wish you the best of luck.\n\nBest regards,\nThe Arctavia Team' WHERE id = $1`, [d.id]);
    await activateCategory('elutasitas', dani);
    await setDryRun('elutasitas', true, dani);
    await setThresholds({ minCases: 20, minAcceptPct: 90, samplePct: 10, dailyLimit: 10, graceMinutes: 10 }, dani);
    const ps = (rubric: number) => q(`INSERT INTO publisher_scores (thread_id, basis_key, dims, score_min, score_max, trust, prescreen, rubric_version, created_at) VALUES ($1, 'k', '{}', 10, 40, 50, 'nem_ment_at', $2, clock_timestamp())`, [d.thread_id, rubric]);
    const why = async () => (await autoWaiting()).find((w) => w.threadId === d.thread_id)!.reasons.map((r) => r.code);
    await ps(RUBRIC_VERSION - 1);
    expect(await why()).toEqual(['pont_regi']);
    expect((await humanDecisions()).has(d.thread_id)).toBe(false);
    expect(await autoSendTick()).toMatchObject({ dry: 0, sent: 0 });
    await q(`UPDATE drafts SET auto_category = 'koszono' WHERE id = $1`, [d.id]);
    expect(await why()).not.toContain('pont_regi');                                  // más témát nem tart vissza
    await q(`UPDATE drafts SET auto_category = 'elutasitas' WHERE id = $1`, [d.id]);
    await q(`UPDATE mail_threads SET is_pitch = false WHERE id = $1`, [d.thread_id]);
    expect(await why()).not.toContain('pont_regi');                                  // amit a chat nem pontoz újra, az nem ragad be
    await q(`UPDATE mail_threads SET is_pitch = true WHERE id = $1`, [d.thread_id]);
    await ps(RUBRIC_VERSION);
    expect(await why()).toEqual([]);
    expect(await autoSendTick()).toMatchObject({ dry: 1, sent: 0 });
  });

  it('kipróbálatlan build (Dani 2026-12-16): ha a fejlesztő buildet küldött / ígért, és nincs beküldött QA, az elutasítás nem megy ki magától', async () => {
    const d = await ready('Lantern', 'elutasitas');
    await q(`UPDATE drafts SET body = 'Hi,\n\nThank you for sending us your game. It is not a fit for our portfolio right now. We wish you the best of luck.\n\nBest regards,\nThe Arctavia Team' WHERE id = $1`, [d.id]);
    await activateCategory('elutasitas', dani);
    await setDryRun('elutasitas', true, dani);
    await setThresholds({ minCases: 20, minAcceptPct: 90, samplePct: 10, dailyLimit: 10, graceMinutes: 10 }, dani);
    await q(`INSERT INTO publisher_scores (thread_id, basis_key, dims, score_min, score_max, trust, prescreen, rubric_version) VALUES ($1, 'k', '{}', 10, 40, 50, 'nem_ment_at', $2)`, [d.thread_id, RUBRIC_VERSION]);
    const why = async () => (await autoWaiting()).find((w) => w.threadId === d.thread_id)!.reasons.map((r) => r.code);
    const inbound = (await q1<{ id: string }>(`SELECT last_inbound_id AS id FROM mail_threads WHERE id = $1`, [d.thread_id]))!.id;
    await q(`UPDATE mail_messages SET body_text = 'Here is our pitch deck.' WHERE thread_id = $1 AND direction = 'in'`, [d.thread_id]);
    expect(await why()).toEqual([]);                                                // build nélkül az elutasítás kimehet
    // ígért build (sortöréssel is) → ember dönt
    await q(`UPDATE mail_messages SET body_text = 'We will prepare a playable\nWindows build next week.' WHERE id = $1`, [inbound]);
    expect(await why()).toEqual(['build_kiprobalatlan']);
    expect(await autoSendTick()).toMatchObject({ dry: 0, sent: 0 });
    // csatolmányként küldött build is számít
    await q(`UPDATE mail_messages SET body_text = 'See attached.', attachments = '[{"name": "Game_v0.3.apk", "size": 1, "mimeType": "application/octet-stream"}]' WHERE id = $1`, [inbound]);
    expect(await why()).toEqual(['build_kiprobalatlan']);
    // beküldött emberi QA a játékhoz → már kipróbálták, az elutasítás mehet
    const g = (await q1<{ id: string }>(`INSERT INTO games (name, norm_name) VALUES ('Buildtest Game', 'buildtest game') RETURNING id`))!.id;
    await q(`UPDATE mail_threads SET game_id = $2 WHERE id = $1`, [d.thread_id, g]);
    const a = (await q1<{ id: string }>(`INSERT INTO qa_assignments (game_id, tester_id, assigned_by, status, due_on) VALUES ($1, $2, $2, 'assigned', current_date) RETURNING id`, [g, dani.id]))!.id;
    expect(await why()).toEqual(['build_kiprobalatlan']);                           // kiosztott, de be nem küldött teszt még nem számít
    await q(`UPDATE qa_assignments SET status = 'submitted' WHERE id = $1`, [a]);
    await q(`INSERT INTO qa_reports (assignment_id, game_id, tester_id, s_gameplay, s_visual, s_technical, s_vr, s_unique, s_replay, s_commercial, strengths, weaknesses, bugs, suggestions, overall, device, playtime_min, build, tested_on, confirmed, critical)
      VALUES ($1,$2,$3,3,3,3,3,3,3,3,'a','b','c','d','e','Quest 3',60,'0.3',current_date,true,false)`, [a, g, dani.id]);
    expect(await why()).toEqual([]);
    expect(await autoSendTick()).toMatchObject({ dry: 1, sent: 0 });
  });

  it('build-felismerés: küldött / ígért / csatolt build, kulcs, letöltési link; sima pitch nem', () => {
    for (const t of ['We will prepare a playable\nWindows build.', 'Here is the Steam key for you.', 'You can download it from itch.io.', 'I attached the demo.', 'The demo is ready, link below.',
      'Beta build available on request.', 'A playable\nversion is coming soon.', 'Join via App Lab.', 'Game_v1.exe', 'Küldjük a játszható verziót.', 'A buildet holnap feltöltjük.'])
      expect([t, mentionsBuild(t)]).toEqual([t, true]);
    for (const t of ['Here is our pitch deck and trailer.', 'We are looking for milestone funding.', 'We want to build a strong community.', 'Our Steam page is live.', 'Csatoltuk a pitch decket.', 'We are sending a demo video of the gameplay.', 'The demo trailer link is below.'])
      expect([t, mentionsBuild(t)]).toEqual([t, false]);
  });

  it('054: a régi utasítással jelölt élő emlékeztetők kategóriája törlődik (ember dönt); más tervezet nem változik', async () => {
    const r = await draftOf('Lantern');
    await q(`UPDATE drafts SET source = 'utankovetes', auto_category = 'utankovetes', reply_to_message_id = $2, updated_at = now() - interval '1 hour' WHERE id = $1`, [r.id, r.last_message_id]);
    const p = await draftOf('Free Steam key');
    await q(`UPDATE drafts SET auto_category = 'creator_rutin' WHERE id = $1`, [p.id]);
    const { readFileSync } = await import('node:fs');
    await q(readFileSync('db/migrations/054_followup_category_reset.sql', 'utf8'));
    const cats = Object.fromEntries((await q<{ id: string; auto_category: string | null }>(`SELECT id, auto_category FROM drafts WHERE id = ANY($1)`, [[r.id, p.id]])).map((x) => [x.id, x.auto_category]));
    expect([cats[r.id], cats[p.id]]).toEqual([null, 'creator_rutin']);
    expect((await q(`SELECT 1 FROM audit_log WHERE action = 'followup_category_reset' AND entity_id = $1`, [r.id])).length).toBe(1);
    await activateCategory('utankovetes', dani);
    await setThresholds({ minCases: 20, minAcceptPct: 90, samplePct: 10, dailyLimit: 10, graceMinutes: 10 }, dani);
    expect(await autoSendTick()).toEqual({ sent: 0, dry: 0, rejected: 0 });       // a régi emlékeztető már nem megy ki magától
  });

  it('éles: elküldi, a jóváhagyáson jelölve az AUTO; élő esetnek nem számít; a soha-nem-automatikus esetek kimaradnak', async () => {
    await enable(true);
    const a = await ready('Lantern');
    const risky = await ready('Free Steam key');
    await q(`UPDATE drafts SET risk_flags = '{vallalas}' WHERE id = $1`, [risky.id]);
    const coach = await ready('időtúllépéssel');
    await q(`INSERT INTO coach_requests (thread_id, user_id, text) VALUES ($1, $2, 'Rövidebben')`, [coach.thread_id, dani.id]);
    const money = await ready('Rustwood');                           // pénzügyi címke
    const proj = await ready('Sikertelen küldés');
    const p = (await q1<{ id: string }>(`INSERT INTO projects (name, kind) VALUES ('Futó tárgyalás', 'futo') RETURNING id`))!.id;
    await q(`UPDATE mail_threads SET project_id = $2 WHERE id = $1`, [proj.thread_id, p]);
    const out0 = await outCount();
    const r = await autoSendTick();
    expect(r).toMatchObject({ sent: 1, dry: 0 });
    expect(await outCount()).toBe(out0 + 1);
    const s = await q<{ draft_id: string; status: string }>(`SELECT draft_id, status FROM auto_sends`);
    expect(s).toEqual([{ draft_id: a.id, status: 'elkuldve' }]);
    expect((await q1<{ auto_category: string; approved_by: string }>(`SELECT auto_category, approved_by FROM send_approvals WHERE draft_id = $1`, [a.id]))).toEqual({ auto_category: 'store_link', approved_by: dani.id });
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM autonomy_cases WHERE source = 'eles'`))!.n).toBe(0);
    expect((await q1<{ unread: boolean; state: string }>(`SELECT unread, state FROM mail_threads WHERE id = $1`, [a.thread_id]))).toEqual({ unread: false, state: 'megvalaszolva' });   // elküldve → olvasott
    expect((await q<{ unread: boolean }>(`SELECT unread FROM mail_messages WHERE thread_id = $1 AND direction = 'in'`, [a.thread_id])).every((m) => !m.unread)).toBe(true);
    expect([risky, coach, money, proj].length).toBe(4);
  });

  it('pénzügy-szűrő (Dani 2026-12-15): az ár megkérdezése kimehet; összeg / pénzügyi kérés nem – és látszik, miért nem ment ki', async () => {
    await enable(true);
    const ask = await ready('Lantern');
    const askBody = 'Hi,\n\nThank you for sending us your game. Could you also share the planned price and a Steam store link?\n\nBest regards,\nThe Arctavia Team';
    await q(`UPDATE drafts SET body = $2, tags = '{penzugy}' WHERE id = $1`, [ask.id, askBody]);
    const offer = await ready('Free Steam key');
    await q(`UPDATE drafts SET body = $2, tags = '{penzugy}' WHERE id = $1`, [offer.id, 'Hi,\n\nWe can offer a 30% revenue share.\n\nBest regards,\nThe Arctavia Team']);
    const fromLetter = await ready('időtúllépéssel');                 // a címke a bejövő levélből jön (pl. finanszírozást kértek)
    await q(`UPDATE drafts SET body = $2, tags = '{penzugy}' WHERE id = $1`, [fromLetter.id, 'Hi,\n\nThank you, could you send us a build?\n\nBest regards,\nThe Arctavia Team']);
    await earlierReply(fromLetter.thread_id);
    const noCat = await draftOf('Sikertelen küldés');
    await q(`UPDATE drafts SET auto_category = NULL, updated_at = now() - interval '1 hour' WHERE id = $1`, [noCat.id]);

    const before = Object.fromEntries((await autoWaiting()).map((w) => [w.threadId, w.reasons.map((r) => r.code)]));
    expect(before[ask.thread_id]).toEqual([]);
    expect(before[offer.thread_id]).toEqual(['penzugy']);
    expect(before[fromLetter.thread_id]).toEqual(['penzugy']);
    expect(before[noCat.thread_id]).toEqual(['nincs_tema']);

    const r = await autoSendTick();
    expect(r).toMatchObject({ sent: 1, rejected: 0 });
    expect((await q<{ draft_id: string }>(`SELECT draft_id FROM auto_sends`)).map((x) => x.draft_id)).toEqual([ask.id]);
    const after = Object.fromEntries((await autoWaiting()).map((w) => [w.threadId, w.reasons.map((x) => x.code)]));
    expect(after[ask.thread_id]).toBeUndefined();                    // elküldve → már nem vár
    expect(after[offer.thread_id]).toEqual(['penzugy']);

    // kikapcsolt téma és friss tervezet is látszik
    await pauseCategory('store_link', dani);
    expect((await autoWaiting()).find((w) => w.threadId === offer.thread_id)!.reasons.map((x) => x.code)).toEqual(['tema_ki', 'penzugy']);
    await q(`UPDATE drafts SET auto_category = 'store_link', body = $2, tags = '{}', updated_at = now() WHERE id = $1`, [fromLetter.id, 'Hi,\n\nCould you send us a build?\n\nBest regards,\nThe Arctavia Team']);
    await activateCategory('store_link', dani);
    expect((await autoWaiting()).find((w) => w.threadId === fromLetter.thread_id)!.reasons.map((x) => x.code)).toEqual(['varakozas']);
  });

  it('várakozási idő, napi limit, vészleállítás', async () => {
    await enable(true);
    const a = await draftOf('Lantern');
    await q(`UPDATE drafts SET auto_category = 'store_link', updated_at = now() WHERE id = $1`, [a.id]);
    expect((await autoSendTick()).sent).toBe(0);                     // most módosult → még vár (10 perc)
    await ready('Lantern'); await ready('Free Steam key');
    await setThresholds({ minCases: 20, minAcceptPct: 90, samplePct: 10, dailyLimit: 1, graceMinutes: 10 }, dani);
    await setStop('email', true, dani, 'teszt');
    const out0 = await outCount();
    expect(await autoSendTick()).toEqual({ sent: 0, dry: 0, rejected: 0 });
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM auto_sends`))!.n).toBe(0);   // STOP alatt nem rögzít, később újra
    await setStop('email', false, dani);
    expect((await autoSendTick()).sent).toBe(1);
    expect((await autoSendTick()).sent).toBe(0);                     // napi limit: 1
    expect(await outCount()).toBe(out0 + 1);
  });

  it('szúrópróba: kritikus hiba → a téma visszaáll jóváhagyásra, az admin értesítést kap', async () => {
    await enable(true);
    await ready('Lantern');
    await autoSendTick();
    const s = (await q1<{ id: string }>(`SELECT id FROM auto_sends`))!.id;
    expect((await q1<{ sample: boolean }>(`SELECT sample FROM auto_sends WHERE id = $1`, [s]))!.sample).toBe(true);   // hetente legalább egy
    expect(await reviewSample(s, 'kritikus', mark)).toEqual({ paused: true });
    expect(await cat('store_link')).toMatchObject({ mode: 'jovahagyas', critical: 1, gate: { ok: false } });
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND title = 'Önálló válaszolás leállítva'`, [dani.id]))!.n).toBe(1);
    await expect(reviewSample(s, 'jo', dani)).rejects.toThrow(/már értékelték/);
  });
});

describe('Próbakör a régi leveleken', () => {
  it('a chat csak a bejövő levélig kapja meg a levelezést (a mi válaszunkat nem); ellenőriz; ember értékel → eset', async () => {
    expect(await createShadowTests(dani)).toBe(2);                   // Hollow Keep (be → ki) és Starfall (be → ki)
    expect(await createShadowTests(dani)).toBe(0);                   // a nyitottakat nem duplikálja
    const tests = await shadowForChat();
    const hollow = tests.find((t) => t.subject.startsWith('Hollow'))!;
    const outBody = (await q1<{ body_text: string }>(`SELECT m.body_text FROM mail_messages m JOIN mail_threads t ON t.id = m.thread_id WHERE t.subject LIKE 'Hollow%' AND m.direction = 'out'`))!.body_text;
    expect(hollow.messages.map((m) => m.direction)).toEqual(['in']);
    expect(JSON.stringify(tests)).not.toContain(outBody.slice(0, 40));
    const k = (await createIngestKey(dani.id, 'teszt')).key;
    const post = (body: unknown) => autoPOST(new Request('http://x/api/ingest/autonomy', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${k}` }, body: JSON.stringify(body) }));
    expect((await autoGET(new Request('http://x/api/ingest/autonomy'))).status).toBe(401);
    const starfall = tests.find((t) => !t.subject.startsWith('Hollow'))!;
    const r1 = await (await post({ shadow: [
      { testId: hollow.testId, category: 'creator_rutin', summary: 'Megköszönjük.', body: 'Hi Sam,\n\nWe can pay you €4,000 for this.\n\nBest regards,\nThe Arctavia Team', lang: 'en' },
      { testId: starfall.testId, skip: 'Nem rutin: visszajelzés a trailerre.' },
    ] })).json() as { shadow: { ok: boolean; reason?: string }[] };
    expect(r1.shadow[0]).toMatchObject({ ok: false, reason: expect.stringMatching(/nem szerepel|nem teljes/) });
    expect(r1.shadow[1].ok).toBe(true);
    const r2 = await (await post({ shadow: [{ testId: hollow.testId, category: 'creator_rutin', summary: 'Megköszönjük a jegyzeteket.', body: 'Hi Sam,\n\nThanks for the notes, we will take a look.\n\nBest regards,\nThe Arctavia Team', lang: 'en' }] })).json() as { shadow: { ok: boolean }[] };
    expect(r2.shadow[0].ok).toBe(true);
    const rate = await shadowToRate();
    expect(rate).toHaveLength(1);
    expect(rate[0].actual_body).toBe(outBody.slice(0, 3000));
    await decideShadow(rate[0].id, 'jo', true, mark);               // „jó” mellett a kritikus jelölés nem érvényes
    await expect(decideShadow(rate[0].id, 'rossz', true, dani)).rejects.toThrow(/már értékelték/);
    expect(await q1(`SELECT category, source, verdict, critical FROM autonomy_cases`)).toEqual({ category: 'creator_rutin', source: 'proba', verdict: 'jo', critical: false });
    expect((await q1<{ status: string; skip_reason: string }>(`SELECT status, skip_reason FROM shadow_tests WHERE id = $1`, [starfall.testId]))).toEqual({ status: 'kihagyva', skip_reason: 'Nem rutin: visszajelzés a trailerre.' });
    expect((await pendingForChat() as { autonomy: { shadowTestsOpen: number } }).autonomy.shadowTestsOpen).toBe(0);
  });

  it('célzott próbakör: creator csak creatorra utaló levélből; utánkövetés a régi emlékeztetőinkből (a chat a mi levelünkig lát, csak emlékeztető lehet)', async () => {
    // creator: a Hollow Keep bejövő levelében csatornalink → csak az kerül be, a Starfall nem
    await q(`UPDATE mail_messages SET body_text = body_text || E'\\n\\nMy channel: https://www.youtube.com/@samplays' WHERE provider_message_id = 'd2a'`);
    expect(await createShadowTests(dani, 30, 'creator')).toBe(1);
    expect((await shadowForChat()).map((t) => t.subject)).toEqual([expect.stringMatching(/^Hollow/)]);
    expect((await shadowForChat())[0]).not.toHaveProperty('followUp');

    // utánkövetés: Starfall – bejövő → a mi levelünk (A) → 2 nap múlva emlékeztetőnk (B), közben nincs válasz
    expect(await createShadowTests(dani, 30, 'utankovetes')).toBe(0);                      // még nincs emlékeztető
    await q(`INSERT INTO mail_messages (thread_id, provider_message_id, direction, from_addr, from_name, to_addrs, subject, body_text, sent_at)
             SELECT thread_id, 'd13-reminder', 'out', from_addr, from_name, to_addrs, subject, 'Hi Nora, just checking in on our previous email about the trailer.', sent_at + interval '2 days'
               FROM mail_messages WHERE provider_message_id = 'd13b'`);
    await q(`INSERT INTO mail_messages (thread_id, provider_message_id, direction, from_addr, from_name, to_addrs, subject, body_text, sent_at)
             SELECT thread_id, 'd13-fix', 'out', from_addr, from_name, to_addrs, subject, 'Sorry, forgot the attachment in the previous email, here it is.', sent_at + interval '2 hours'
               FROM mail_messages WHERE provider_message_id = 'd13-reminder'`);               // 1 napon belüli saját levél: nem emlékeztető
    expect(await createShadowTests(dani, 30, 'utankovetes')).toBe(1);
    expect(await createShadowTests(dani, 30, 'utankovetes')).toBe(0);                      // nem duplikál
    const fu = (await shadowForChat()).find((t) => !t.subject.startsWith('Hollow'))!;
    expect(fu.followUp).toBe(true);
    expect(fu.messages.map((m) => m.direction)).toEqual(['in', 'out']);                    // a mi levelünkig, az emlékeztetőt nem látja
    expect(JSON.stringify(fu)).not.toContain('just checking in');
    expect(fu.replyToMessageId).toBe('d13b');

    const k = (await createIngestKey(dani.id, 'teszt')).key;
    const post = async (body: unknown) => (await autoPOST(new Request('http://x/api/ingest/autonomy', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${k}` }, body: JSON.stringify(body) }))).json() as Promise<{ shadow: { ok: boolean; reason?: string }[] }>;
    const body = 'Hi Nora,\n\nJust following up on our previous email about the trailer. Let us know if you have any questions.\n\nBest regards,\nThe Arctavia Team';
    expect((await post({ shadow: [{ testId: fu.testId, category: 'store_link', summary: 'Emlékeztető.', body, lang: 'en' }] })).shadow[0]).toMatchObject({ ok: false, reason: expect.stringMatching(/utánkövetési/) });
    expect((await post({ shadow: [{ testId: fu.testId, category: 'utankovetes', summary: 'Emlékeztető a trailer-visszajelzésre.', body, lang: 'en' }] })).shadow[0].ok).toBe(true);
    const rate = (await shadowToRate()).find((r) => r.kind === 'utankovetes')!;
    expect(rate.actual_body).toContain('just checking in');
    await decideShadow(rate.id, 'jo', false, dani);
    expect(await q1(`SELECT category, source, verdict FROM autonomy_cases`)).toEqual({ category: 'utankovetes', source: 'proba', verdict: 'jo' });
    expect((await cat('utankovetes')).probaCases).toBe(1);

    const g = await (await autoGET(new Request('http://x/api/ingest/autonomy', { headers: { authorization: `Bearer ${k}` } }))).json() as { howTo: string[] };
    expect(g.howTo.join(' ')).toMatch(/followUp: true/);
  });
});

describe('Ellenőrző kérdéssor', () => {
  it('kérés → a chat kérdései → admin válasza közös szabály (számlálás újraindul), Csapattagé javaslat, üres szabály nem lesz', async () => {
    await requestCalibration('store_link', mark);
    await expect(requestCalibration('store_link', dani)).rejects.toThrow(/már kértél/);
    const k = (await createIngestKey(dani.id, 'teszt')).key;
    const g = await (await autoGET(new Request('http://x/api/ingest/autonomy', { headers: { authorization: `Bearer ${k}` } }))).json() as { calibrationRequests: { requestId: string; category: string }[] };
    expect(g.calibrationRequests.map((r) => r.category)).toEqual(['store_link']);
    const qs = Array.from({ length: 17 }, (_, i) => ({ requestId: g.calibrationRequests[0].requestId, category: 'store_link', question: `Kérdés ${i}: hiányzik a store link, mit tegyen?`,
      options: [{ label: 'Kérje be', rule: `Hiányzó store linknél mindig kérd be (${i}).` }, { label: 'Ember döntsön', rule: '' }] }));
    qs.push({ ...qs[0] });                                            // ismétlés
    const r = await (await autoPOST(new Request('http://x/api/ingest/autonomy', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${k}` }, body: JSON.stringify({ calibration: qs }) }))).json() as { questions: number };
    expect(r.questions).toBe(15);                                    // témánként legfeljebb 15
    expect((await q1<{ status: string }>(`SELECT status FROM calibration_requests`))!.status).toBe('kesz');
    const again = await (await autoPOST(new Request('http://x/api/ingest/autonomy', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${k}` },
      body: JSON.stringify({ calibration: [{ ...qs[0], question: qs[0].question.toUpperCase() }, qs[16]] }) }))).json() as { questions: number };
    expect(again.questions).toBe(1);                                 // a már feltett kérdést (kis-nagybetűtől függetlenül) nem ismétli
    const ids = (await q<{ id: string }>(`SELECT id FROM calibration_questions ORDER BY created_at, question`)).map((x) => x.id);
    await cases('store_link', 20);
    const a = await answerQuestion(ids[0], 0, dani);
    expect((await q1<{ kind: string; status: string; scope: string }>(`SELECT kind, status, scope FROM reply_rules WHERE id = $1`, [a.ruleId]))).toEqual({ kind: 'vallalati', status: 'aktiv', scope: 'Store link / anyag bekérése' });
    expect((await cat('store_link')).cases).toBe(0);
    const b = await answerQuestion(ids[1], 0, mark);
    expect((await q1<{ status: string }>(`SELECT status FROM reply_rules WHERE id = $1`, [b.ruleId]))!.status).toBe('javaslat');
    expect((await answerQuestion(ids[2], 1, dani)).ruleId).toBeNull();
    await expect(answerQuestion(ids[0], 1, dani)).rejects.toThrow(/már válaszoltak/);
  });
});

describe('Chatben adott válaszok (Dani döntése, 2026-12-14: rögtön aktív)', () => {
  it('admin kulcsánál aktív közös szabály + megválaszolt kérdés + számlálás újraindul; ismétlés kimarad; nem admin kulcsánál javaslat', async () => {
    await cases('store_link', 20);
    const post = async (k: string, chatAnswers: unknown[]) => (await (await autoPOST(new Request('http://x/api/ingest/autonomy', { method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${k}` }, body: JSON.stringify({ chatAnswers }) }))).json()) as { chatAnswers: { ok: boolean; status?: string; reason?: string }[] };
    const ka = (await createIngestKey(dani.id, 'teszt')).key;
    const a = { category: 'store_link', question: 'Ha hiányzik, alapból mit kérjen be?', answer: 'Store linket és játszható buildet', rule: 'Hiányzó anyagnál a store linket és egy játszható buildet kérd be.' };
    const r = await post(ka, [a, { ...a, question: 'Ugyanaz még egyszer?', rule: a.rule.toUpperCase() }]);
    expect(r.chatAnswers.map((x) => [x.ok, x.status ?? x.reason])).toEqual([[true, 'aktiv'], [false, 'Ez a szabály már megvan.']]);
    expect(await q1(`SELECT kind, status, scope, approved_by FROM reply_rules WHERE text = $1`, [a.rule])).toEqual({ kind: 'vallalati', status: 'aktiv', scope: 'Store link / anyag bekérése', approved_by: dani.id });
    expect(await q1(`SELECT status, answer, answered_by, options FROM calibration_questions WHERE question = $1`, [a.question]))
      .toEqual({ status: 'megvalaszolva', answer: 0, answered_by: dani.id, options: [{ label: a.answer, rule: a.rule }] });
    expect((await cat('store_link')).cases).toBe(0);
    const km = (await createIngestKey(mark.id, 'teszt')).key;
    const m = await post(km, [{ ...a, rule: 'Creatornak barátságosan, közvetlenül írj.' }]);
    expect(m.chatAnswers[0]).toMatchObject({ ok: true, status: 'javaslat' });
    const g = await post(ka, [{ ...a, question: 'Megszólítás, ha tudjuk a nevet?', rule: 'Ha tudjuk a nevét, a megszólítás: „Hi Név,”.', general: true }]);
    expect(g.chatAnswers[0]).toMatchObject({ ok: true, status: 'aktiv' });
    expect((await q1<{ scope: string }>(`SELECT scope FROM reply_rules WHERE text LIKE 'Ha tudjuk a nevét%'`))!.scope).toBe('');   // minden levélre
  });
});

describe('Kapcsolódások', () => {
  it('a chat választerve megadja a kategóriát; a pending leírja; a Levelek joga kell', async () => {
    const k = (await createIngestKey(dani.id, 'teszt')).key;
    const t = (await q1<{ provider_thread_id: string; last_inbound: string }>(`SELECT t.provider_thread_id, (SELECT provider_message_id FROM mail_messages WHERE id = t.last_inbound_id) AS last_inbound FROM mail_threads t WHERE t.subject LIKE 'Publishing pitch: Lantern%'`))!;
    const item = { providerThreadId: t.provider_thread_id, lastInboundMessageId: t.last_inbound, priority: 'magas', summary: 'Pitch.', suggestedAction: 'Válasz.', needsReply: true, waitingFor: '',
      reply: 'Hi Mira,\n\nThanks for the pitch. Could you share the Steam store link?\n\nBest regards,\nThe Arctavia Team', replyLang: 'en', isNewGame: true, metrics: [], warnings: [], autoCategory: 'store_link' };
    const r = await briefPOST(new Request('http://x/api/ingest/briefing', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${k}` }, body: JSON.stringify({ items: [item] }) }));
    expect(r.status).toBe(200);
    expect((await r.json() as { results: { ok: boolean }[] }).results[0].ok).toBe(true);
    expect((await q1<{ auto_category: string }>(`SELECT d.auto_category FROM drafts d JOIN mail_threads t ON t.id = d.thread_id WHERE d.status = 'aktiv' AND t.subject LIKE 'Publishing pitch: Lantern%'`))!.auto_category).toBe('store_link');
    const p = await pendingForChat() as { autoCategories: { key: string }[]; autonomy: { fetch: string } };
    expect(p.autoCategories.map((c) => c.key)).toEqual(['elso_pitch', 'store_link', 'creator_rutin', 'utankovetes', 'koszono', 'elutasitas', 'nemleges', 'lezaras', 'qa_visszajelzes', 'build_elobb', 'folytatas']);
    expect(p.autonomy.fetch).toBe('/api/ingest/autonomy');
    expect(apiDenied({ role: 'csapattag' }, 'POST', '/api/autonomy')).toBeNull();
    expect(apiDenied({ role: 'kozremukodo' }, 'GET', '/api/autonomy')).not.toBeNull();
  });

  it('pénzügyi kérdésre köszönő levél (Dani 2026-12-16: B): a döntés feladat-javaslatként megmarad – ha a chat kihagyja, az app veszi fel', async () => {
    const k = (await createIngestKey(dani.id, 'teszt')).key;
    const t = (await q1<{ id: string; provider_thread_id: string; last_inbound: string; last_inbound_id: string }>(`SELECT t.id, t.provider_thread_id, t.last_inbound_id, (SELECT provider_message_id FROM mail_messages WHERE id = t.last_inbound_id) AS last_inbound FROM mail_threads t WHERE t.subject LIKE 'Publishing pitch: Lantern%'`))!;
    const post = (extra: Record<string, unknown>) => briefPOST(new Request('http://x/api/ingest/briefing', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${k}` },
      body: JSON.stringify({ items: [{ providerThreadId: t.provider_thread_id, lastInboundMessageId: t.last_inbound, priority: 'kozepes', summary: 'Anyagot küldött.', suggestedAction: 'Átnézni.', needsReply: true, waitingFor: '',
        reply: 'Hi Mira,\n\nThank you for the materials. We will review them, and we can discuss the details after our evaluation.\n\nBest regards,\nThe Arctavia Team', replyLang: 'en', isNewGame: false, metrics: [], warnings: [], autoCategory: 'koszono', ...extra }] }) }));
    const sugg = async () => (await q<{ title: string; kind: string; priority: string }>(`SELECT title, kind, priority FROM task_suggestions WHERE thread_id = $1 ORDER BY created_at`, [t.id]));
    // pénz nélküli bejövő levél → nincs külön döntési javaslat
    await q(`UPDATE mail_messages SET body_text = 'Here is our trailer and the Steam page.' WHERE id = $1`, [t.last_inbound_id]);
    expect((await post({ tasks: [] })).status).toBe(200);
    expect(await sugg()).toEqual([]);
    // finanszírozást kér, a chat nem adott feladatot → az app veszi fel (magas, döntés-előkészítés); a téma megmarad
    await q(`UPDATE mail_messages SET body_text = 'We are looking for milestone funding of $40,000 and a revenue share.' WHERE id = $1`, [t.last_inbound_id]);
    expect((await post({ tasks: [] })).status).toBe(200);
    expect(await sugg()).toEqual([{ title: MONEY_DECISION_TASK.title, kind: 'dontes_elokeszites', priority: 'magas' }]);
    expect((await q1<{ auto_category: string }>(`SELECT auto_category FROM drafts WHERE thread_id = $1 AND status = 'aktiv'`, [t.id]))!.auto_category).toBe('koszono');
    // ha a chat maga adott döntési javaslatot, az app nem tesz mellé még egyet
    await q(`DELETE FROM task_suggestions WHERE thread_id = $1`, [t.id]);
    expect((await post({ tasks: [{ title: 'Finanszírozási kérés – döntés', reason: 'Mérföldkő-finanszírozást kér.', kind: 'dontes_elokeszites', priority: 'magas', owner: null, due: null, dueQuote: null }] })).status).toBe(200);
    expect((await sugg()).map((s) => s.title)).toEqual(['Finanszírozási kérés – döntés']);
    // Dani 2026-12-18 (6A): anyagbekérésnél / első pitchnél is felveszi az app a döntést; más témánál (pl. creator) nem
    await q(`DELETE FROM task_suggestions WHERE thread_id = $1`, [t.id]);
    expect((await post({ autoCategory: 'store_link', tasks: [] })).status).toBe(200);
    expect((await sugg()).map((x) => x.kind)).toEqual(['dontes_elokeszites']);
    await q(`DELETE FROM task_suggestions WHERE thread_id = $1`, [t.id]);
    expect((await post({ autoCategory: 'creator_rutin', tasks: [] })).status).toBe(200);
    expect(await sugg()).toEqual([]);
    // a chat utasítása leírja mindkét eltérést
    const p = await pendingForChat() as { autoCategories: { key: string; when: string }[]; rules: string[] };
    expect(p.autoCategories.find((c) => c.key === 'koszono')!.when).toContain('Dani 2026-12-16: B');
    expect(p.autoCategories.find((c) => c.key === 'elutasitas')!.when).toContain('Dani 2026-12-16: A');
    expect(p.rules.join('\n')).toContain('önmagában NEM ok a null-ra');
  });

  it('kipróbálatlan build (Dani 2026-12-16): nem átment előszűrésnél a köszönő („kipróbáljuk”) téma megmarad; build nélkül nem; a pending jelzi', async () => {
    const k = (await createIngestKey(dani.id, 'teszt')).key;
    const t = (await q1<{ id: string; provider_thread_id: string; last_inbound: string; last_inbound_id: string }>(`SELECT t.id, t.provider_thread_id, t.last_inbound_id, (SELECT provider_message_id FROM mail_messages WHERE id = t.last_inbound_id) AS last_inbound FROM mail_threads t WHERE t.subject LIKE 'Publishing pitch: Lantern%'`))!;
    await q(`INSERT INTO publisher_scores (thread_id, basis_key, dims, score_min, score_max, trust, prescreen) VALUES ($1, 'k', '{}', 10, 40, 50, 'nem_ment_at')`, [t.id]);
    const post = (autoCategory: string) => briefPOST(new Request('http://x/api/ingest/briefing', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${k}` },
      body: JSON.stringify({ items: [{ providerThreadId: t.provider_thread_id, lastInboundMessageId: t.last_inbound, priority: 'kozepes', summary: 'Pitch.', suggestedAction: 'Átnézni.', needsReply: true, waitingFor: '',
        reply: 'Hi Mira,\n\nThank you for the update. We will try the build and get back to you.\n\nBest regards,\nThe Arctavia Team', replyLang: 'en', isNewGame: false, metrics: [], warnings: [], autoCategory, tasks: [] }] }) }));
    const catNow = async () => (await q1<{ auto_category: string | null }>(`SELECT auto_category FROM drafts WHERE thread_id = $1 AND status = 'aktiv'`, [t.id]))!.auto_category;
    const flag = async () => ((await pendingForChat()) as { threads: { providerThreadId: string; buildUntested: boolean }[] }).threads.find((x) => x.providerThreadId === t.provider_thread_id)?.buildUntested;
    await q(`UPDATE mail_messages SET body_text = 'Here is our pitch deck.' WHERE thread_id = $1 AND direction = 'in'`, [t.id]);
    expect(await flag()).toBe(false);
    await q(`UPDATE mail_messages SET body_text = 'We will send the test build tomorrow.' WHERE id = $1`, [t.last_inbound_id]);
    expect(await flag()).toBe(true);
    await q(`UPDATE mail_messages SET body_text = 'Here is our pitch deck.' WHERE id = $1`, [t.last_inbound_id]);
    expect((await post('koszono')).status).toBe(200);
    expect(await catNow()).toBeNull();                                              // build nélkül nem átment játéknál csak az elutasítás lehet önálló
    await q(`UPDATE mail_messages SET body_text = 'The playable demo is ready, download link: example.com/demo' WHERE id = $1`, [t.last_inbound_id]);
    expect((await post('koszono')).status).toBe(200);
    expect(await catNow()).toBe('koszono');
    expect((await post('elso_pitch')).status).toBe(200);
    expect(await catNow()).toBeNull();                                              // más téma továbbra sem
    const p = await pendingForChat() as { rules: string[]; autoCategories: { key: string; when: string }[] };
    expect(p.rules.join('\n')).toContain('buildUntested = true');
    expect(p.autoCategories.find((c) => c.key === 'elutasitas')!.when).toContain('buildUntested = true');
  });
});
