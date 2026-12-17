import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { setAiMode, setAIProviderForTests } from '@/lib/ai';
import { createIngestKey, ingestBriefing, pendingForChat, stripOtherPublisher } from '@/lib/ingest';
import { CHAT_DIM_KEYS, computeScore, computeTrust, DIMS, ingestScores, latestScore, scoresForChat, type ChatDimKey, type Dim, type DimKey } from '@/lib/publisher-score';
import { computeStaged, SUB_DEFS, type Sub } from '@/lib/ps-subs';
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
const all = (rating: number | null, quote = QUOTE) => Object.fromEntries(CHAT_DIM_KEYS.map((k) => [k, { rating, quote: rating === null ? '' : quote, note: '' }])) as Record<ChatDimKey, { rating: number | null; quote: string; note: string }>;
/** szempontok részpontokkal: minden részpont ugyanazzal a ponttal és forrással (null = nincs adat) */
const subDims = (r: Partial<Record<string, number | null>>, source: Dim['source'] = 'level') =>
  Object.fromEntries(DIMS.map((d) => [d.key, { rating: null, quote: '', source: null, note: '',
    subs: SUB_DEFS[d.key].map((x): Sub => ({ ...x, rating: r[x.key] ?? null, source: r[x.key] == null ? null : source, quote: '', note: '' })) }])) as Record<DimKey, Dim>;
const allSubs = (v: number) => Object.fromEntries(Object.values(SUB_DEFS).flat().map((x) => [x.key, v]));
/** a beküldött játék Steam-adata a levelezés store-ellenőrzésében (a többi mező a valódi SteamData szerint) */
async function setSteam(threadId: string, o: Record<string, unknown>) {
  const steam = { appId: 4242, name: 'Rustwood Tactics', url: 'https://store.steampowered.com/app/4242/', fetchedAt: new Date().toISOString(), price: null, free: false,
    releaseDate: 'Coming soon', comingSoon: true, genres: ['Strategy'], vr: false, reviews: null, screenshot: null, headerImage: null, trailer: null, developers: ['Quiet Fox'], ...o };
  await q(`UPDATE mail_threads SET store_check = $2 WHERE id = $1`, [threadId, JSON.stringify({ key: 'k-' + Math.random(), at: new Date().toISOString(), verdict: 'bizonytalan', reason: '', similar: [],
    items: [{ store: 'steam', url: steam.url, steam }] })]);
}
const rustId = async () => (await q1<{ id: string }>(`SELECT id FROM mail_threads WHERE subject LIKE 'New game pitch – Rustwood%'`))!.id;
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
  it('súlyok (Dani 2026-12-16: „Jó így”) = a részpontok összege; Σ(pont/10 × pontérték); hiányzó részpont nem nulla, hanem sáv', () => {
    expect(DIMS.reduce((a, d) => a + d.weight, 0)).toBe(100);
    expect(Object.fromEntries(DIMS.map((d) => [d.key, d.weight]))).toEqual({ piac: 15, minoseg: 20, wishlist: 10, megterules: 15, platform: 10, csapat: 10, keszultseg: 10, marketing: 10 });
    for (const d of DIMS) expect(SUB_DEFS[d.key].reduce((a, x) => a + x.points, 0)).toBe(d.weight);
    // az első szűrésben elérhető pont: minden, kivéve az emberi tesztet (14) és a pesszimista forgatókönyvet (3)
    expect(computeStaged(subDims({}), DIMS, 1, 40)).toMatchObject({ scoreMin: 0, scoreMax: 100, stageMin: 0, stageMax: 83, available: 83, complete: false, prescreen: 'adat_kell' });
    expect(computeStaged(subDims({}), DIMS, 2, 60)).toMatchObject({ stageMax: 97, available: 97 });
    expect(computeStaged(subDims(allSubs(10)), DIMS, 1, 40)).toMatchObject({ scoreMin: 100, scoreMax: 100, stageMin: 83, complete: true, prescreen: 'atment' });
    const half = computeStaged(subDims(allSubs(5)), DIMS, 1, 40);
    expect(half).toMatchObject({ scoreMin: 50, stageMin: 41.5, stageMax: 41.5, prescreen: 'atment' });
    expect(computeStaged(subDims(allSubs(5)), DIMS, 2, 60).prescreen).toBe('nem_ment_at');      // 48,5 a 97-ből < 60
    // a legjobb eset is a küszöb alatt → nem ment át, akkor is, ha hiányzik részpont
    const low = { ...allSubs(0), platform: null, trend: null };                              // 14 pont nyitott az első lépcsőben
    expect(computeStaged(subDims(low), DIMS, 1, 40)).toMatchObject({ stageMin: 0, stageMax: 14, prescreen: 'nem_ment_at' });
    expect(computeStaged(subDims(low), DIMS, 1, 14).prescreen).toBe('adat_kell');
    // felülbírált szempont egészében számít (minden lépcsőben)
    const ov = subDims({});
    ov.minoseg = { ...ov.minoseg, rating: 10, overridden: { from: null, reason: 'x', by: 'u', at: '' } };
    expect(computeStaged(ov, DIMS, 1, 40)).toMatchObject({ stageMin: 20, available: 83 - 6 + 20 });
    // általános számítás (Automation Score): Σ(pont/10 × súly), sáv
    const list = [{ key: 'a', weight: 60 }, { key: 'b', weight: 40 }];
    expect(computeScore({ a: { rating: 5 }, b: { rating: null } }, 50, list)).toEqual({ scoreMin: 30, scoreMax: 70, complete: false, prescreen: 'adat_kell' });
    expect(computeScore({ a: { rating: 10 }, b: { rating: 5 } }, 50, list)).toEqual({ scoreMin: 80, scoreMax: 80, complete: true, prescreen: 'atment' });
  });

  it('adatbizalom: lefedettség 40 + minőség 35 (saját adat 1, store 0,85, fejlesztői állítás 0,5) + frissesség 25 (ellentmondás −10) – részpontonként', () => {
    expect(computeTrust(subDims(allSubs(5), 'adat'), { storeAgeDays: 3, mailAgeDays: 1, conflicts: 0 })).toBe(100);
    expect(computeTrust(subDims(allSubs(5), 'store'), { storeAgeDays: 3, mailAgeDays: 1, conflicts: 0 })).toBe(Math.round(40 + 35 * 0.85 + 25));
    expect(computeTrust(subDims(allSubs(5), 'level'), { storeAgeDays: null, mailAgeDays: 1, conflicts: 0 })).toBe(Math.round(40 + 35 * 0.5 + 12));
    expect(computeTrust(subDims(allSubs(5), 'adat'), { storeAgeDays: 3, mailAgeDays: 1, conflicts: 2 })).toBe(90);
    expect(computeTrust(subDims({}), { storeAgeDays: null, mailAgeDays: 400, conflicts: 0 })).toBe(0);
    // csak a platform (10 pont) ismert, adatból: lefedettség 4 + minőség 35
    expect(computeTrust(subDims({ platform: 10 }, 'adat'), { storeAgeDays: null, mailAgeDays: 400, conflicts: 0 })).toBe(39);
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
    // 4: a chat piac-pontja a „hasonló játékok szintje” részpontot tölti (7 pont): 6/10 × 7 = 4,2; minden más részpont nyitott
    expect(r.results[0]).toMatchObject({ ok: true, scoreMin: 4.2, scoreMax: 97.2, prescreen: 'adat_kell', dropped: 1 });
    const s = (await latestScore(t.threadId))!;
    expect(s.dims.piac).toMatchObject({ rating: 6, source: 'level' });
    expect(s.dims.piac.subs!.find((x) => x.key === 'hasonlok_ertekeles')).toMatchObject({ rating: 6, source: 'level', quote: QUOTE });
    expect(JSON.stringify(s.dims.piac)).not.toContain('25000');
    expect(s.facts.stage).toEqual({ stage: 1, stageMin: 4.2, stageMax: 83 - 7 + 4.2, available: 83, threshold: 45 });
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
    // a fejlesztő állítása (levél) független igazolás nélkül legfeljebb 7 pont → 9 helyett 7; a chat 7 részpontot tölt (36 pont): 0,7 × 36 = 25,2
    expect((await latestScore(t.threadId))!).toMatchObject({ scoreMin: 25.2, scoreMax: 25.2 + 64, complete: false, prescreen: 'adat_kell' });
    expect((await latestScore(t.threadId))!.dims.csapat).toMatchObject({ rating: 7, capped: true });
    expect((await latestScore(t.threadId))!.dims.csapat.subs!.find((x) => x.key === 'tapasztalat')).toMatchObject({ rating: 7, capped: true, source: 'level' });
  });

  it('az első szűrés küszöbe alatt (Dani: „A”, „40 / 60 / 80”): a chat elutasító tervezetet kap feladatul; prioritás alacsony; a meglévő tervezet újraírásra visszakerül', async () => {
    // csak PC, a Steamen „hamarosan” dátum nélkül, se trailer, se kép – a chat mindenre 1-et ad
    await setSteam(await rustId(), {});
    const t = await rust();
    // van már (anyagbekérő) tervezete és összefoglalója
    const p0 = await pendingForChat();
    const th0 = p0.threads.find((x) => x.providerThreadId === t.providerThreadId);
    expect(th0).toBeTruthy();
    await ingestBriefing({ items: [{ providerThreadId: t.providerThreadId, lastInboundMessageId: th0!.lastInboundMessageId!, priority: 'kozepes', summary: 'Új pitch.', suggestedAction: 'Kérd be az anyagot.',
      needsReply: true, waitingFor: 'Ránk.', reply: 'Hi Theo,\n\nThank you for sharing Rustwood Tactics. Could you send us the store link?\n\nBest regards,\nThe Arctavia Team', replyLang: 'en', isNewGame: true, metrics: [], warnings: [],
      autoCategory: 'elso_pitch' }] }, keyId);
    expect((await pendingForChat()).threads.some((x) => x.providerThreadId === t.providerThreadId)).toBe(false);
    const one = { rating: 1, quote: QUOTE, note: '' };
    await ingestScores({ scores: [{ providerThreadId: t.providerThreadId, basisKey: t.basisKey, gameName: 'Rustwood Tactics', dims: all(1), subs: { utem: one, kozosseg: one, penzugyi_kockazat: one },
      pros: [], risks: ['Gyenge illeszkedés.'], conflicts: [] }] }, keyId);
    const p = await pendingForChat();
    const th = p.threads.find((x) => x.providerThreadId === t.providerThreadId);
    expect(th).toBeTruthy();                                                                         // a régi (anyagbekérő) tervezet újraírásra visszakerül
    // kézzel: chat 43 pont × 0,1 = 4,3; platform PC 6; bolti állapot (dátum nélkül) 4 × 0,3 = 1,2; anyagok (semmi) 2 × 0,4 = 0,8 → 12,3.
    // Az első lépcsőben nyitott: arány 4 + trend 4 + korábbi játékok 5 + válaszidő 3 + build 4 + creatorok 3 = 23 → legjobb eset 35,3 < 45 (Dani 2026-12-17: első szűrés 45).
    expect(th!.publisherScore).toMatchObject({ prescreen: 'nem_ment_at', scoreMin: 12.3, stage: 1, stageMin: 12.3, stageMax: 35.3, threshold: 45 });
    expect((await latestScore(t.threadId))!.dims.platform).toMatchObject({ rating: 6, source: 'store' });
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
    await ingestScores({ scores: [{ providerThreadId: t.providerThreadId, basisKey: t.basisKey, gameName: '', dims: all(5), pros: [], risks: [], conflicts: [] }] }, keyId);
    expect(await send()).toBe('Kérd be az anyagot.');                                              // 18–82: a sáv felső vége 85 alatt
    await q(`UPDATE publisher_scores SET score_max = 85 WHERE thread_id = $1`, [t.threadId]);
    expect(await send()).toBe('Kérd be az anyagot. Más kiadóval is tárgyal.');
    expect((await pendingForChat()).rules.some((r) => /Más kiadóval is tárgyal.*scoreMax ≥ 85/.test(r))).toBe(true);
  });
});
