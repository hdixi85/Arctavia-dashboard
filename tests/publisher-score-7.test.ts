import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { setAiMode } from '@/lib/ai';
import { createIngestKey } from '@/lib/ingest';
import { buildState, windowsBuildSentence } from '@/lib/build-detect';
import {
  CHAT_DIM_KEYS, CHAT_INPUT_VERSION, derive, effectiveAnchors, DEFAULT_SETTINGS, ingestScores, latestScore, limitOf, psBriefs, rescoreDue, SettingsIn, RUBRIC_VERSION, scoresForChat,
  type ChatDimKey, type DeriveCtx, type Dim,
} from '@/lib/publisher-score';
import { finishCal, type PeerData, type StoreCalibration } from '@/lib/ps-data';
import { computeStaged, stageMini, stageShown, stageText, SUB_DEFS, type Sub } from '@/lib/ps-subs';
import { DIMS } from '@/lib/publisher-score';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/** Publisher Score 7. szabályverzió (Dani 2026-12-25): „PC-mérce 6000, VR-mérce 100, az új súlyaim …, arányos pont, ha legalább a fele ismert, határ 45. Az elutasítás szabálya ne változzon.” */
afterAll(closePool);
const emptyCal = (): StoreCalibration => finishCal({ games: [], ratios: [], ratioMin: null, ratioMed: null, ratioMax: null, reviewsMedian: null, netUsdMedian: null, unitsMedian: null, realized: null });
const cal = { steam: emptyCal(), quest: emptyCal() };
const none = Object.fromEntries(CHAT_DIM_KEYS.map((k) => [k, { rating: null, quote: '', source: null, note: '' }])) as Record<ChatDimKey, Dim>;
const ctx = (o: Partial<DeriveCtx> = {}): DeriveCtx => ({ model: 'premium', profile: 'premium', peers: [], game: null, claims: { priceUsd: null, wishlist: null, mau: null, payerPct: null, arppuMonthlyUsd: null }, cal,
  anchors: effectiveAnchors(DEFAULT_SETTINGS, cal), qa: null, finance: null, capacityHoursMonth: 2, ...o });
const peers = (n: number, store: 'steam' | 'quest' = 'steam'): PeerData[] => ['1', '2', '3'].map((id) => ({ store, id, name: `P${id}`, reviews: n, positivePct: null, listUsd: null, free: false, releaseOn: null, fetchedAt: '', ageYears: 1 }));
const sub = (r: ReturnType<typeof derive>, key: string) => Object.values(r.dims).flatMap((d) => d.subs ?? []).find((x) => x.key === key)!;
const dimsOf = (ratings: Record<string, number | null>) => Object.fromEntries(DIMS.map((d) => [d.key, { rating: null, subs: SUB_DEFS[d.key].map((s): Sub => ({ ...s, rating: ratings[s.key] ?? null, source: null, quote: '', note: '' })) }]));

describe('piac-mérce: PC 6000, VR 100 – saját eladási adat nélkül is', () => {
  const plat = (t: 'vr' | 'pc') => ({ store: [t], level: [], quote: '' }) as DeriveCtx['platforms'];
  it('a mércével egyező érték 5 pont, a duplája 7,5 → 8; VR-nél a VR-, minden másnál (ismeretlen platformnál is) a PC-mérce', () => {
    expect(sub(derive(none, ctx({ peers: peers(6000), platforms: plat('pc') })), 'hasonlok_ertekeles')).toMatchObject({ rating: 5, source: 'adat' });
    expect(sub(derive(none, ctx({ peers: peers(12000), platforms: plat('pc') })), 'hasonlok_ertekeles').rating).toBe(8);
    expect(sub(derive(none, ctx({ peers: peers(6000) })), 'hasonlok_ertekeles').rating).toBe(5);
    expect(sub(derive(none, ctx({ peers: peers(100), platforms: plat('vr') })), 'hasonlok_ertekeles').rating).toBe(5);
    expect(sub(derive(none, ctx({ peers: peers(100), platforms: plat('pc') })), 'hasonlok_ertekeles').rating).toBe(0);
    expect(sub(derive(none, ctx({ peers: peers(100, 'quest') })), 'hasonlok_ertekeles').rating).toBe(5);        // a Quest-bolt játékai VR-játékok
    expect(derive(none, ctx({ peers: peers(6000) })).facts.piac).toMatchObject({ derived: true, peerMedianReviews: 6000 });
  });
  it('az admin átírhatja; a saját közönség és a korábbi játékok mércéje nem változott (saját adat nélkül nincs pont)', () => {
    const a = effectiveAnchors({ ...DEFAULT_SETTINGS, anchors: { ...DEFAULT_SETTINGS.anchors, peersPc: 3000 } }, cal);
    expect(a).toMatchObject({ peersPc: 3000, peersVr: 100, reviewsSteam: null, reviewsQuest: null });
    expect(sub(derive(none, ctx({ peers: peers(3000), anchors: a })), 'hasonlok_ertekeles').rating).toBe(5);
    expect(sub(derive(none, ctx({ devGames: [{ name: 'A', id: '1', reviews: 300 }] })), 'korabbi_jatekok').rating).toBeNull();
  });
});

describe('arányos első szűrés', () => {
  // platform 10 + piac (12 + 7 + 6) + első benyomás 6 = 41 pont ismert a 79-ből (a fele 39,5)
  const known = (r: number) => ({ platform: r, hasonlok_ertekeles: r, hasonlok_arany: r, trend: r, elso_benyomas: r });
  it('ha legalább a pontok fele ismert, az ismert rész arányosan is átviheti; alatta „adat kell”', () => {
    // 6-os átlag: 24,6 / 41 × 79 = 47,4 ≥ 45 → átment (a legrosszabb eset csak 24,6 volna)
    expect(computeStaged(dimsOf(known(6)), DIMS, 1, 45)).toMatchObject({ stageMin: 24.6, prop: 47.4, prescreen: 'atment' });
    // 5-ös átlag: 39,5 < 45 → nem megy át, de nem is elutasítás
    expect(computeStaged(dimsOf(known(5)), DIMS, 1, 45)).toMatchObject({ prop: 39.5, prescreen: 'adat_kell' });
    // 35 pont ismert (a fele alatt): hiába 10-es minden, nincs arányos pont
    expect(computeStaged(dimsOf({ ...known(10), elso_benyomas: null }), DIMS, 1, 45)).toMatchObject({ stageMin: 35, prop: null, prescreen: 'adat_kell' });
  });
  it('az elutasítás szabálya változatlan: csak ha a legjobb eset sem éri el a küszöböt', () => {
    // 1-es átlag: 4,1 + 38 nyitott = 42,1 < 45 → nem ment át; 2-es: 8,2 + 38 = 46,2 → adat kell
    expect(computeStaged(dimsOf(known(1)), DIMS, 1, 45)).toMatchObject({ stageMax: 42.1, prescreen: 'nem_ment_at' });
    expect(computeStaged(dimsOf(known(2)), DIMS, 1, 45)).toMatchObject({ stageMax: 46.2, prescreen: 'adat_kell' });
  });
  it('csak az első szűrésnél arányos – a félúti ellenőrzésnél nem', () => {
    const d = dimsOf({ ...known(8), qa: 8 });                                             // 60 pont ismert a 98-ból, 48 megszerezve
    expect(computeStaged(d, DIMS, 2, 60)).toMatchObject({ stageMin: 48, prop: null, prescreen: 'adat_kell' });
  });
  it('a kijelzett szám az arányos pont; nem mutat küszöböt elérő számot annak, aki nem érte el; régi pontnál a várható pont marad', () => {
    const st = { stage: 1 as const, stageMin: 24.6, stageMax: 62.6, available: 79, threshold: 45 };
    expect(stageText({ ...st, prop: 47.4 })).toBe('Első szűrés: 47 / 79, küszöb 45');
    expect(stageMini({ ...st, prop: 47.4 })).toBe('szűrés 47/79');
    expect(stageShown({ ...st, prop: 44.6 })).toBe(44);
    expect(stageShown({ ...st, prop: null })).toBe(44);                                   // (24,6 + 62,6) / 2 = 43,6
    expect(stageShown(st)).toBe(44);
  });
});

describe('nem VR-játék: első szűrés 50, elutasítás továbbra is csak 45 alatt (Dani 2026-12-25)', () => {
  const known = (r: number) => ({ platform: r, hasonlok_ertekeles: r, hasonlok_arany: r, trend: r, elso_benyomas: r });
  it('45 és 50 között: VR-nek elég, nem VR-nek „adat kell” – nem elutasítás', () => {
    expect(computeStaged(dimsOf(known(6)), DIMS, 1, 45, 45)).toMatchObject({ prop: 47.4, prescreen: 'atment' });
    expect(computeStaged(dimsOf(known(6)), DIMS, 1, 50, 45)).toMatchObject({ prop: 47.4, threshold: 50, prescreen: 'adat_kell' });
    expect(computeStaged(dimsOf(known(7)), DIMS, 1, 50, 45)).toMatchObject({ prop: 55.3, prescreen: 'atment' });
  });
  it('a legjobb eset 45 és 50 között: nem elutasítás; 45 alatt igen', () => {
    expect(computeStaged(dimsOf(known(2)), DIMS, 1, 50, 45)).toMatchObject({ stageMax: 46.2, prescreen: 'adat_kell' });
    expect(computeStaged(dimsOf(known(1)), DIMS, 1, 50, 45)).toMatchObject({ stageMax: 42.1, prescreen: 'nem_ment_at' });
  });
  it('minden VR számít (a PC-s is); ismeretlen platform külön; az admin felülbírálása dönt', () => {
    expect(limitOf(['pc', 'vr'])).toBe('vr');
    expect(limitOf(['pc'])).toBe('nem_vr');
    expect(limitOf([])).toBe('ismeretlen');
    const ov = { from: null, reason: 'x', by: 'x', at: 'x' } as unknown as Dim['overridden'];
    expect(limitOf([], { rating: 10, overridden: ov })).toBe('vr');
    expect(limitOf(['vr'], { rating: 6, overridden: ov })).toBe('nem_vr');
    expect(limitOf(['pc'], { rating: 10 })).toBe('nem_vr');                               // felülbírálás nélkül a platform-adat dönt
  });
  it('beállítás: alapból 50, nem lehet alacsonyabb a VR-határnál és magasabb a félúti ellenőrzésnél', () => {
    expect(DEFAULT_SETTINGS.prescreenNonVr).toBe(50);
    expect(SettingsIn.safeParse({ ...DEFAULT_SETTINGS, prescreenNonVr: 44 }).success).toBe(false);
    expect(SettingsIn.safeParse({ ...DEFAULT_SETTINGS, prescreenNonVr: 61 }).success).toBe(false);
    expect(SettingsIn.safeParse({ ...DEFAULT_SETTINGS, prescreenNonVr: 45 }).success).toBe(true);
  });
});

describe('build: csak Windows-build = 0 pont', () => {
  it('pontozás', () => {
    expect(sub(derive(none, ctx({ build: 'windows' })), 'build')).toMatchObject({ rating: 0, points: 6, source: 'level' });
    expect(sub(derive(none, ctx({ build: 'van' })), 'build').rating).toBe(6);
    expect(sub(derive(none, ctx({ build: null })), 'build').rating).toBeNull();
  });
  it('mondat-felismerés: Windows- / PC-build igen; tagadás, Steam- / Quest-mondat és a puszta platform-említés nem', () => {
    for (const s of ['Here is the updated Windows build: Download', 'First playable prototype (Windows, approximately 109 MB):', 'Extract the ZIP and launch game_demo.exe.', 'The PC build is ready, and I can provide access.'])
      expect([s, windowsBuildSentence(s)]).toEqual([s, true]);
    for (const s of ['There is no standalone playable .exe build yet.', 'The Windows playtest build is open on Steam.', 'Hardware: Windows PC plus a phone.', 'Our playable demo is ready to download.', 'The game targets Windows and Quest. We can share a playable build.'])
      expect([s, windowsBuildSentence(s)]).toEqual([s, false]);
  });
});

describe('adatbázissal', () => {
  let uid = '', keyId = '';
  const QUOTE = 'a turn-based tactics game for PC';
  beforeEach(async () => {
    await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await migrate(false);
    await seed(false);
    uid = (await q1<{ id: string }>(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`))!.id;
    await setAiMode('kulso');
    keyId = (await createIngestKey(uid, 'teszt')).id;
    await q(`UPDATE mail_threads SET is_pitch = true WHERE subject LIKE 'New game pitch – Rustwood%'`);
  }, 30000);
  const rust = async () => (await scoresForChat()).threads.find((x) => /Rustwood/.test(x.subject))!;
  const inbound = (thread: string, id: string, body: string, attachments: unknown[] = []) => q(`INSERT INTO mail_messages (thread_id, provider_message_id, direction, from_addr, body_text, sent_at, attachments)
    VALUES ($1, $2, 'in', 'theo@quietfox.example', $3, now(), $4)`, [thread, id, body, JSON.stringify(attachments)]);

  it('build a levelezésből: csak Windows → „windows”; ha Steam-kulcs vagy .apk is jött → „van”; idézett szöveg nem számít', async () => {
    const id = (await rust()).threadId;
    await q(`UPDATE mail_messages SET body_text = 'Hello, we are making a game.', attachments = '[]' WHERE thread_id = $1 AND direction = 'in'`, [id]);
    expect(await buildState(id)).toBeNull();
    await inbound(id, 'b1', 'Thanks!\n\nOn Mon, Dani wrote:\n> Do you have a Windows build?');
    expect(await buildState(id)).not.toBe('windows');
    await inbound(id, 'b2', 'I have prepared a Windows evaluation build for you, download link below.');
    expect(await buildState(id)).toBe('windows');
    await inbound(id, 'b3', 'Here is the headset version.', [{ name: 'game.apk' }]);
    expect(await buildState(id)).toBe('van');
  });

  it('a mentett pontban a platform szerinti küszöb van; a listák az arányos (döntő) pontot kapják; a 121-es migráció után az app magától újraszámol', async () => {
    const t = await rust();
    const dims = Object.fromEntries(CHAT_DIM_KEYS.map((k) => [k, { rating: 6, quote: QUOTE, note: '' }]));
    const send = async (platforms: unknown) => { const x = await rust() ?? t;
      await ingestScores({ scores: [{ providerThreadId: x.providerThreadId, basisKey: x.basisKey, gameName: '', dims, platforms } as never] }, keyId);
      return (await latestScore(t.threadId))!; };
    await q(`UPDATE mail_threads SET store_check = NULL WHERE id = $1`, [t.threadId]);
    await q(`UPDATE mail_messages SET body_text = body_text || ' It is a VR game for Meta Quest.' WHERE thread_id = $1 AND direction = 'in'`, [t.threadId]);
    expect((await send(null)).facts?.stage).toMatchObject({ stage: 1, threshold: 50, limit: 'ismeretlen' });
    const st = (await latestScore(t.threadId))!.facts!.stage!;
    expect(st.prop).not.toBeUndefined();
    expect((await psBriefs([t.threadId])).get(t.threadId)!.stage).toMatchObject({ threshold: 50, limit: 'ismeretlen', prop: st.prop });
    // régi (közös 45-ös) pont → a migráció jelzése után új sor, 50-es küszöbbel, a chat nélkül
    await q(`UPDATE app_settings SET updated_at = now() - interval '2 hours'`);
    await q(`UPDATE publisher_scores SET facts = jsonb_set(facts #- '{stage,limit}', '{stage,threshold}', '45'), created_at = now() - interval '1 hour', rescored_at = NULL WHERE thread_id = $1`, [t.threadId]);
    expect(await rescoreDue(10)).toBe(0);
    const fs = await import('node:fs');
    await q(fs.readFileSync('db/migrations/121_ps_nonvr_limit.sql', 'utf8'));
    expect(await rescoreDue(10)).toBe(1);
    expect((await latestScore(t.threadId))!.facts?.stage).toMatchObject({ threshold: 50, limit: 'ismeretlen' });
    expect(await rescoreDue(10)).toBe(0);
    // a mentésnél is a közös 45 az elutasítás határa: elérhetetlenül magas nem VR-határnál (95 > 79) sem lesz elutasítás
    await q(`INSERT INTO app_settings (key, value) VALUES ('publisher_score.settings', $1)`, [JSON.stringify({ prescreen: 45, prescreenNonVr: 95, midpoint: 95, final: 95 })]);
    expect(await rescoreDue(10)).toBe(1);
    expect(await latestScore(t.threadId)).toMatchObject({ prescreen: 'adat_kell', facts: { stage: { threshold: 95 } } });
    await q(`DELETE FROM app_settings WHERE key = 'publisher_score.settings'`);
    // VR-játék: marad 45
    await q(`DELETE FROM publisher_scores WHERE thread_id = $1`, [t.threadId]);
    expect((await send({ list: ['quest'], quote: 'It is a VR game for Meta Quest.' })).facts?.stage).toMatchObject({ threshold: 45, limit: 'vr' });
  });

  it('a 6. verziós pontot az app maga számolja újra a 7. szabály szerint – a chat nem kapja meg még egyszer; az 5.-et igen', async () => {
    const t = await rust();
    const dims = Object.fromEntries(CHAT_DIM_KEYS.map((k) => [k, { rating: 5, quote: QUOTE, note: '' }]));
    await ingestScores({ scores: [{ providerThreadId: t.providerThreadId, basisKey: t.basisKey, gameName: '', dims } as never] }, keyId);
    const old = async (v: number) => { await q(`UPDATE app_settings SET updated_at = now() - interval '2 hours'`);
      await q(`DELETE FROM publisher_scores WHERE thread_id = $1 AND id <> (SELECT id FROM publisher_scores WHERE thread_id = $1 ORDER BY created_at DESC LIMIT 1)`, [t.threadId]);
      await q(`UPDATE publisher_scores SET rubric_version = $2, created_at = now() - interval '1 hour', rescored_at = NULL WHERE thread_id = $1`, [t.threadId, v]); };
    const due = async () => (await scoresForChat()).threads.some((x) => x.threadId === t.threadId);
    const signal = () => q(`UPDATE app_settings SET updated_at = now() WHERE key = 'publisher_score.recalc'`);
    expect(CHAT_INPUT_VERSION).toBe(6);
    await old(6);
    expect(await due()).toBe(false);
    await signal();                                                                     // a 120-as migráció jelzése
    expect(await rescoreDue(10)).toBe(1);                                               // azonos részpontoknál is új sor, mert a szabályverzió változott
    expect((await latestScore(t.threadId))!.rubricVersion).toBe(RUBRIC_VERSION);
    expect(await rescoreDue(10)).toBe(0);
    expect(await due()).toBe(false);
    await old(5);
    await signal();
    await rescoreDue(10);
    expect((await latestScore(t.threadId))!.rubricVersion).toBe(5);
    expect(await due()).toBe(true);
  });
});
