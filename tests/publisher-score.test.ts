import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { setAiMode, setAIProviderForTests } from '@/lib/ai';
import { createIngestKey, ingestBriefing, pendingForChat, stripOtherPublisher } from '@/lib/ingest';
import { computeScore, computeTrust, DIMS, ingestScores, latestScore, scoresForChat, type Dim, type DimKey } from '@/lib/publisher-score';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/** V1.8 9. Publisher Score, 1. lépés (Dani, 2026-12-15; 60 alatt „A”: udvarias elutasító tervezet, ember hagyja jóvá). */
let uid = '';
let keyId = '';
beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  uid = (await q1<{ id: string }>(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`))!.id;
  setAIProviderForTests(null);
  await setAiMode('kulso');
  keyId = (await createIngestKey(uid, 'teszt')).id;
  await q(`UPDATE mail_threads SET is_pitch = true WHERE subject LIKE 'New game pitch – Rustwood%'`);
}, 30000);
afterEach(async () => { await setAiMode('api').catch(() => {}); setAIProviderForTests(null); });
afterAll(closePool);

const QUOTE = 'a turn-based tactics game for PC';            // szó szerint a Rustwood-levélben (scripts/seed.ts)
const all = (rating: number | null, quote = QUOTE) => Object.fromEntries(DIMS.map((d) => [d.key, { rating, quote: rating === null ? '' : quote, note: '' }])) as Record<DimKey, { rating: number | null; quote: string; note: string }>;
const dimsOf = (r: Partial<Record<DimKey, number | null>>, source: Dim['source'] = 'level') =>
  Object.fromEntries(DIMS.map((d) => [d.key, { rating: r[d.key] ?? null, quote: r[d.key] == null ? '' : 'x', source: r[d.key] == null ? null : source, note: '' }])) as Record<DimKey, Dim>;
const outCount = async () => (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM demo_mailbox WHERE direction = 'out'`))!.n;
async function rust() {
  const p = await scoresForChat();
  const t = p.threads.find((x) => /Rustwood/.test(x.subject));
  expect(t).toBeTruthy();
  return t!;
}

describe('Publisher Score – számítás (determinisztikus)', () => {
  it('Σ(pont/10 × súly); hiányzó szempont nem nulla, hanem min–max sáv; előszűrés a sáv alapján', () => {
    expect(DIMS.reduce((a, d) => a + d.weight, 0)).toBe(100);
    expect(computeScore(dimsOf({ piac: 8, minoseg: 7, wishlist: 6, csapat: 5, keszultseg: 9, megterules: 4, marketing: 10 }), 60))
      .toEqual({ scoreMin: 16 + 14 + 9 + 5 + 9 + 6 + 10, scoreMax: 69, complete: true, prescreen: 'atment' });
    const part = computeScore(dimsOf({ piac: 5 }), 60);                   // 10 pont ismert, 80 súly hiányzik
    expect(part).toEqual({ scoreMin: 10, scoreMax: 90, complete: false, prescreen: 'adat_kell' });
    expect(computeScore(dimsOf({ piac: 1, minoseg: 1, wishlist: 1, csapat: 1, keszultseg: 1, megterules: 1, marketing: 1 }), 60).prescreen).toBe('nem_ment_at');
    // a legjobb eset is a küszöb alatt → nem ment át, akkor is, ha egy szempont hiányzik
    expect(computeScore(dimsOf({ piac: 0, minoseg: 0, wishlist: 0, csapat: 0, keszultseg: 0, megterules: 0 }), 60)).toMatchObject({ scoreMin: 0, scoreMax: 10, prescreen: 'nem_ment_at' });
    expect(computeScore(dimsOf({ piac: 10, minoseg: 10, wishlist: 10, csapat: 10, keszultseg: 10, megterules: 10 }), 60)).toMatchObject({ scoreMin: 90, prescreen: 'atment' });
  });

  it('adatbizalom: lefedettség 40 + minőség 35 (saját adat 1, store 0,85, fejlesztői állítás 0,5) + frissesség 25 (ellentmondás −10)', () => {
    const full = { piac: 5, minoseg: 5, wishlist: 5, csapat: 5, keszultseg: 5, megterules: 5, marketing: 5 };
    expect(computeTrust(dimsOf(full, 'adat'), { storeAgeDays: 3, mailAgeDays: 1, conflicts: 0 })).toBe(100);
    expect(computeTrust(dimsOf(full, 'store'), { storeAgeDays: 3, mailAgeDays: 1, conflicts: 0 })).toBe(Math.round(40 + 35 * 0.85 + 25));
    expect(computeTrust(dimsOf(full, 'level'), { storeAgeDays: null, mailAgeDays: 1, conflicts: 0 })).toBe(Math.round(40 + 35 * 0.5 + 12));
    expect(computeTrust(dimsOf(full, 'adat'), { storeAgeDays: 3, mailAgeDays: 1, conflicts: 2 })).toBe(90);
    expect(computeTrust(dimsOf({}), { storeAgeDays: null, mailAgeDays: 400, conflicts: 0 })).toBe(0);
  });
});

describe('Publisher Score – a chat pontoz, az app ellenőriz', () => {
  it('a pontozandó játékbeküldés a chatnek megy (levelek a context-ben); idézet nélküli / kitalált idézetű szempont „nincs adat”; szám az indoklásban csak idézettel', async () => {
    const t = await rust();
    expect(t.context).toContain(QUOTE);
    expect((await pendingForChat()).publisherScores.open).toBeGreaterThan(0);
    const dims = all(null);
    dims.piac = { rating: 6, quote: QUOTE, note: 'A taktikai zsánerben 25000 eladás a medián.' };   // a 25000 nincs az idézetben → kivesszük
    dims.marketing = { rating: 9, quote: 'the best VR game of the year', note: '' };               // nincs ilyen mondat a levélben → nincs adat
    const out0 = await outCount();
    const r = await ingestScores({ scores: [{ providerThreadId: t.providerThreadId, basisKey: t.basisKey, gameName: 'Rustwood Tactics', dims, pros: [], risks: [], conflicts: [] }] }, keyId);
    expect(r.results[0]).toMatchObject({ ok: true, scoreMin: 12, scoreMax: 92, prescreen: 'adat_kell', dropped: 1 });
    const s = (await latestScore(t.threadId))!;
    expect(s.dims.piac).toMatchObject({ rating: 6, source: 'level' });
    expect(s.dims.piac.note).not.toContain('25000');
    expect(s.dims.marketing.rating).toBeNull();
    expect(s.final).toBe(false);
    expect(await outCount()).toBe(out0);                                                           // levél nem megy ki
    expect((await scoresForChat()).threads.some((x) => x.threadId === t.threadId)).toBe(false);   // nem kéri újra, amíg nincs új levél
  });

  it('közben új levél jött (más basisKey) → elutasítva; az előzmény megmarad (új értékelés új sor)', async () => {
    const t = await rust();
    const bad = await ingestScores({ scores: [{ providerThreadId: t.providerThreadId, basisKey: 'regi-alap-123', gameName: '', dims: all(5), pros: [], risks: [], conflicts: [] }] }, keyId);
    expect(bad.results[0].ok).toBe(false);
    await ingestScores({ scores: [{ providerThreadId: t.providerThreadId, basisKey: t.basisKey, gameName: '', dims: all(5), pros: [], risks: [], conflicts: [] }] }, keyId);
    await ingestScores({ scores: [{ providerThreadId: t.providerThreadId, basisKey: t.basisKey, gameName: '', dims: all(9), pros: [], risks: [], conflicts: [] }] }, keyId);
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM publisher_scores WHERE thread_id = $1`, [t.threadId]))!.n).toBe(2);
    // 2. lépés: a fejlesztő állítása (levél) független igazolás nélkül legfeljebb 7 pont → 9 helyett 7 minden szempontnál
    expect((await latestScore(t.threadId))!).toMatchObject({ scoreMin: 70, scoreMax: 70, complete: true, prescreen: 'atment' });
    expect((await latestScore(t.threadId))!.dims.csapat).toMatchObject({ rating: 7, capped: true });
  });

  it('60 alatt (Dani: „A”): a chat elutasító tervezetet kap feladatul; a tervezet soha nem AUTO, prioritás alacsony; a meglévő tervezet újraírásra visszakerül', async () => {
    const t = await rust();
    // van már (anyagbekérő) tervezete és összefoglalója
    const p0 = await pendingForChat();
    const th0 = p0.threads.find((x) => x.providerThreadId === t.providerThreadId);
    expect(th0).toBeTruthy();
    await ingestBriefing({ items: [{ providerThreadId: t.providerThreadId, lastInboundMessageId: th0!.lastInboundMessageId!, priority: 'kozepes', summary: 'Új pitch.', suggestedAction: 'Kérd be az anyagot.',
      needsReply: true, waitingFor: 'Ránk.', reply: 'Hi Theo,\n\nThank you for sharing Rustwood Tactics. Could you send us the store link?\n\nBest regards,\nThe Arctavia Team', replyLang: 'en', isNewGame: true, metrics: [], warnings: [],
      autoCategory: 'elso_pitch' }] }, keyId);
    expect((await pendingForChat()).threads.some((x) => x.providerThreadId === t.providerThreadId)).toBe(false);
    await ingestScores({ scores: [{ providerThreadId: t.providerThreadId, basisKey: t.basisKey, gameName: 'Rustwood Tactics', dims: all(1), pros: [], risks: ['Gyenge illeszkedés.'], conflicts: [] }] }, keyId);
    const p = await pendingForChat();
    const th = p.threads.find((x) => x.providerThreadId === t.providerThreadId);
    expect(th).toBeTruthy();                                                                         // a régi (anyagbekérő) tervezet újraírásra visszakerül
    expect(th!.publisherScore).toMatchObject({ prescreen: 'nem_ment_at', scoreMin: 10, scoreMax: 10 });
    expect(p.rules.some((r) => /UDVARIAS ELUTASÍTÁS/.test(r))).toBe(true);
    const out0 = await outCount();
    await ingestBriefing({ items: [{ providerThreadId: t.providerThreadId, lastInboundMessageId: th!.lastInboundMessageId!, priority: 'magas', summary: 'Nem illik a portfólióba.', suggestedAction: 'Elutasítás – te hagyod jóvá.',
      needsReply: true, waitingFor: 'Ránk.', reply: 'Hi Theo,\n\nThank you for sending us Rustwood Tactics. After reviewing it, it is not a fit for our publishing portfolio right now. We wish you the best of luck with the game.\n\nBest regards,\nThe Arctavia Team',
      replyLang: 'en', isNewGame: true, metrics: [], warnings: [], autoCategory: 'elso_pitch' }] }, keyId);
    const d = (await q1<{ auto_category: string | null; body: string }>(`SELECT auto_category, body FROM drafts WHERE thread_id = $1 AND status = 'aktiv'`, [t.threadId]))!;
    expect(d.body).toContain('not a fit');
    expect(d.auto_category).toBeNull();                                                              // más téma nem adható – ember hagyja jóvá
    // Dani 2026-12-16: az elutasítás saját témát kaphat („Pitch elutasítása”), de csak ilyen szálon
    await ingestBriefing({ items: [{ providerThreadId: t.providerThreadId, lastInboundMessageId: th!.lastInboundMessageId!, priority: 'magas', summary: 'Nem illik a portfólióba.', suggestedAction: 'Elutasítás.',
      needsReply: true, waitingFor: 'Ránk.', reply: 'Hi Theo,\n\nThank you for sending us Rustwood Tactics. After reviewing it, it is not a fit for our publishing portfolio right now. We wish you the best of luck with the game.\n\nBest regards,\nThe Arctavia Team',
      replyLang: 'en', isNewGame: true, metrics: [], warnings: [], autoCategory: 'elutasitas' }] }, keyId);
    expect((await q1<{ auto_category: string | null }>(`SELECT auto_category FROM drafts WHERE thread_id = $1 AND status = 'aktiv'`, [t.threadId]))!.auto_category).toBe('elutasitas');
    const item = (await q1<{ data: { priority: string } }>(`SELECT data FROM briefing_items WHERE thread_id = $1 ORDER BY created_at DESC LIMIT 1`, [t.threadId]))!.data;
    expect(item.priority).toBe('alacsony');
    expect(await outCount()).toBe(out0);
    expect((await pendingForChat()).threads.some((x) => x.providerThreadId === t.providerThreadId)).toBe(false);
  });

  it('átment / adat kell játéknál a chat által adott kategória marad', async () => {
    const t = await rust();
    await ingestScores({ scores: [{ providerThreadId: t.providerThreadId, basisKey: t.basisKey, gameName: '', dims: all(9), pros: [], risks: [], conflicts: [] }] }, keyId);
    const th = (await pendingForChat()).threads.find((x) => x.providerThreadId === t.providerThreadId);
    expect(th).toBeTruthy();
    await ingestBriefing({ items: [{ providerThreadId: t.providerThreadId, lastInboundMessageId: th!.lastInboundMessageId!, priority: 'kozepes', summary: 'Új pitch.', suggestedAction: 'Kérd be az anyagot.',
      needsReply: true, waitingFor: 'Ránk.', reply: 'Hi Theo,\n\nThank you for sharing Rustwood Tactics. Could you send us the store link?\n\nBest regards,\nThe Arctavia Team', replyLang: 'en', isNewGame: true, metrics: [], warnings: [],
      autoCategory: 'elso_pitch' }] }, keyId);
    expect((await q1<{ auto_category: string | null }>(`SELECT auto_category FROM drafts WHERE thread_id = $1 AND status = 'aktiv'`, [t.threadId]))!.auto_category).toBe('elso_pitch');
    // elutasítás téma csak előszűrésen nem átment szálon adható
    await ingestBriefing({ items: [{ providerThreadId: t.providerThreadId, lastInboundMessageId: th!.lastInboundMessageId!, priority: 'kozepes', summary: 'Új pitch.', suggestedAction: 'Elutasítás.',
      needsReply: true, waitingFor: 'Ránk.', reply: 'Hi Theo,\n\nThank you for sharing Rustwood Tactics. It is not a fit for our portfolio right now. Best of luck!\n\nBest regards,\nThe Arctavia Team', replyLang: 'en', isNewGame: true, metrics: [], warnings: [],
      autoCategory: 'elutasitas' }] }, keyId);
    expect((await q1<{ auto_category: string | null }>(`SELECT auto_category FROM drafts WHERE thread_id = $1 AND status = 'aktiv'`, [t.threadId]))!.auto_category).toBeNull();
  });

  it('41. szabály (Dani 2026-12-16: „B”): „Más kiadóval is tárgyal.” csak ha a sáv felső vége ≥ 85', async () => {
    const ai = { suggestedAction: 'Kérd be az anyagot. Más kiadóval is tárgyal.', warnings: [{ text: 'Más kiadóval is tárgyal', quote: 'x' }, { text: 'Határidő', quote: 'y' }] };
    expect(stripOtherPublisher(ai, 85)).toEqual(ai);
    expect(stripOtherPublisher(ai, 84.9)).toEqual({ suggestedAction: 'Kérd be az anyagot.', warnings: [{ text: 'Határidő', quote: 'y' }] });
    expect(stripOtherPublisher(ai, null).suggestedAction).toBe('Kérd be az anyagot.');
    expect(stripOtherPublisher({ suggestedAction: '„Más kiadóval is tárgyal.”', warnings: [] }, 10).suggestedAction).toBe('');

    const t = await rust();
    const send = async () => {
      const th: { lastInboundMessageId: string | null } = (await pendingForChat()).threads.find((x) => x.providerThreadId === t.providerThreadId)
        ?? (await q1<{ m: string }>(`SELECT provider_message_id AS m FROM mail_messages WHERE thread_id = $1 AND direction = 'in' ORDER BY sent_at DESC LIMIT 1`, [t.threadId]).then((r) => ({ lastInboundMessageId: r!.m })));
      await ingestBriefing({ items: [{ providerThreadId: t.providerThreadId, lastInboundMessageId: th.lastInboundMessageId!, priority: 'kozepes', summary: 'Új pitch.', suggestedAction: 'Kérd be az anyagot. Más kiadóval is tárgyal.',
        needsReply: true, waitingFor: 'Ránk.', reply: 'Hi Theo,\n\nThank you for sharing Rustwood Tactics. Could you send us the store link?\n\nBest regards,\nThe Arctavia Team', replyLang: 'en', isNewGame: true, metrics: [], warnings: [] }] }, keyId);
      return (await q1<{ data: { suggestedAction: string } }>(`SELECT data FROM briefing_items WHERE thread_id = $1 ORDER BY created_at DESC LIMIT 1`, [t.threadId]))!.data.suggestedAction;
    };
    expect(await send()).toBe('Kérd be az anyagot.');                                              // nincs pontszám
    await ingestScores({ scores: [{ providerThreadId: t.providerThreadId, basisKey: t.basisKey, gameName: '', dims: all(9), pros: [], risks: [], conflicts: [] }] }, keyId);
    expect(await send()).toBe('Kérd be az anyagot.');                                              // 70 (a fejlesztő állítása legfeljebb 7)
    await q(`UPDATE publisher_scores SET score_max = 85 WHERE thread_id = $1`, [t.threadId]);
    expect(await send()).toBe('Kérd be az anyagot. Más kiadóval is tárgyal.');
    expect((await pendingForChat()).rules.some((r) => /Más kiadóval is tárgyal.*scoreMax ≥ 85/.test(r))).toBe(true);
  });
});
