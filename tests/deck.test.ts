import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { chooseCreator, creatorDeck, droppedCreators, undoCreator } from '@/lib/creator-deck';
import { chooseGame, droppedGames, gameDeck, undoGame } from '@/lib/deck';
import { createGame } from '@/lib/games';
import { leadChoiceTick, REJECT_DELAY_MIN } from '@/lib/lead-choice';
import { ingestOutreach } from '@/lib/outreach-requests';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';
import { scoreSeedPitches } from './_scored-pitches';

/** Húzogatós válogatás (Dani 2026-12-31): jobbra érdekel, balra eldobva; visszavonás a levelet is leállítja; az Eldobottakból újra választható. */
let dani: { id: string; role: string }, game = '', rid = '';
const LETTER = 'Hi,\n\nWe are Arctavia Games, and we would love to show you Holdfény Kapitány, our sailing adventure. Would you like to take a look at it?\n\nBest regards,\nArctavia Games\narctavia.games';
const result = async (name: string, score: number, extra: { email?: string; creator?: string } = {}) => {
  const s = (await q1<{ id: string }>(`INSERT INTO influencer_searches (hardware, channels, status, label) VALUES ('vr', '{youtube}', 'kesz', 'próba') RETURNING id`))!.id, h = name.toLowerCase().replace(/\W/g, '');
  return (await q1<{ id: string }>(`INSERT INTO influencer_results (search_id, channel, name, url, norm_key, followers, score, relevance, contacts, creator_id) VALUES ($1, 'youtube', $2, $3, $4, 24500, $5, $6, $7, $8) RETURNING id`,
    [s, name, `https://www.youtube.com/@${h}`, h, score, JSON.stringify([{ title: 'Quest teszt', url: 'https://www.youtube.com/watch?v=abcdefghijk' }]), JSON.stringify(extra.email ? [{ kind: 'email', value: extra.email, source: 'https://pelda.example/kapcsolat' }] : []), extra.creator ?? null]))!.id;
};
const names = async () => (await creatorDeck()).cards.map((c) => c.name);
const req = () => q1<{ id: string; status: string; draft_id: string | null }>(`SELECT id, status, draft_id FROM outreach_requests ORDER BY created_at DESC LIMIT 1`);
beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false); await seed(false);
  dani = (await q1<{ id: string; role: string }>(`SELECT id, role FROM users WHERE email = 'dani@arctavia.games'`))!;
  game = await createGame({ name: 'Holdfény Kapitány', origin: 'kezi', platforms: ['Quest'], vr: true });
  await q(`DELETE FROM influencer_results`);
  rid = await result('VR Minta Csatorna', 80, { email: 'hello@minta.example' }); await result('Próba Pilóta', 60);
}, 30000);
afterAll(closePool);

describe('creatorok', () => {
  it('a jobb pontú elöl, videóval; a listán lévő nem kerül elő; ugyanaz a profil két keresésből egyszer', async () => {
    await result('VR Minta Csatorna', 80);
    const d = await creatorDeck();
    expect(d.cards.map((c) => c.name)).toEqual(['VR Minta Csatorna', 'Próba Pilóta']); expect(d.total).toBe(2);
    expect(d.cards[0].videos).toHaveLength(1); expect(d.cards[0].hasEmail).toBe(true); expect(d.cards[1].hasEmail).toBe(false);
  });
  it('balra: eldobva, levél és tiltás nélkül; új keresésben sem jön elő; „Mégis érdekel” után a Claude írja', async () => {
    await chooseCreator(rid, 'nem', null, dani.id);
    await result('VR Minta Csatorna', 90);
    expect(await names()).toEqual(['Próba Pilóta']);
    expect((await droppedCreators()).map((x) => x.name)).toEqual(['VR Minta Csatorna']);
    expect(await req()).toBeNull();
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM creators WHERE blocked`))!.n).toBe(0);
    await expect(chooseCreator(rid, 'erdekel', null, dani.id)).rejects.toThrow('melyik játékhoz');
    expect((await droppedCreators())).toHaveLength(1);                                       // hibánál az eldobott megmarad
    await chooseCreator(rid, 'erdekel', game, dani.id);
    expect(await droppedCreators()).toEqual([]); expect((await req())!.status).toBe('chatre_var');
  });
  it('jobbra, majd visszavonás a levél megírása előtt: a kérés leáll, a creator lekerül a listáról, a kártya visszajön', async () => {
    const before = (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM creators`))!.n;
    await chooseCreator(rid, 'erdekel', game, dani.id);
    expect(await names()).toEqual(['Próba Pilóta']);
    await expect(chooseCreator(rid, 'nem', null, dani.id)).rejects.toThrow('már döntöttél');
    await undoCreator(rid, dani.id);
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM outreach_requests WHERE status = 'chatre_var'`))!.n).toBe(0);
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM creators`))!.n).toBe(before);
    expect(await names()).toContain('VR Minta Csatorna');
    await chooseCreator(rid, 'erdekel', game, dani.id);                                       // újra választható
    expect((await req())!.status).toBe('chatre_var');
  });
  it('kész levélnél a visszavonás a levelet is leállítja; kiment levélnél már nem lehet', async () => {
    await chooseCreator(rid, 'erdekel', game, dani.id);
    expect((await ingestOutreach([{ requestId: (await req())!.id, subject: 'Holdfény Kapitány', body: LETTER, skip: false, reason: '' }])).results[0].ok).toBe(true);
    const d = (await req())!.draft_id!, st = () => q1<{ status: string; auto_send_at: string | null }>(`SELECT status, auto_send_at FROM outreach_drafts WHERE id = $1`, [d]);
    await q(`UPDATE outreach_drafts SET status = 'kuldes_alatt' WHERE id = $1`, [d]);
    await expect(undoCreator(rid, dani.id)).rejects.toThrow('Már nem vonható vissza');
    expect(await names()).not.toContain('VR Minta Csatorna');
    await q(`UPDATE outreach_drafts SET status = 'sorban', auto_send_at = now() WHERE id = $1`, [d]);
    await undoCreator(rid, dani.id);
    const left = await st(); if (left) expect(left).toMatchObject({ status: 'elvetve', auto_send_at: null });
    expect(await names()).toContain('VR Minta Csatorna');
  });
  it('a már korábban listázott creatort a visszavonás nem törli', async () => {
    const c = (await q1<{ id: string }>(`INSERT INTO creators (name, norm_name, created_at) VALUES ('VR Minta Csatorna', 'vr minta csatorna', now() - interval '9 days') RETURNING id`))!.id;
    await chooseCreator(rid, 'erdekel', game, dani.id); await undoCreator(rid, dani.id);
    expect(await q1(`SELECT id FROM creators WHERE id = $1`, [c])).not.toBeNull();
  });
});

describe('levélben jött játék', () => {
  it('balra: a levél 1 óráig vár; visszavonva újra a pakliban; az Eldobottakból „Mégis érdekel”; Csapattag nem látja', async () => {
    await scoreSeedPitches();
    // a szűrőn még nem átment, de pontozott beküldés: erről kell dönteni
    await q(`UPDATE publisher_scores SET prescreen = 'adat_kell'`);
    for (const t of await q<{ id: string }>(`SELECT t.id FROM mail_threads t JOIN publisher_scores s ON s.thread_id = t.id WHERE t.is_pitch AND t.state = 'valaszra_var' AND t.category = 'normal' AND t.hidden_at IS NULL AND t.project_id IS NULL AND NOT t.internal LIMIT 2`)) {
      const g = await createGame({ name: `Beküldött ${t.id.slice(0, 4)}`, origin: 'pitch', platforms: ['Quest'], vr: true });
      await q(`UPDATE mail_threads SET game_id = $2 WHERE id = $1`, [t.id, g]);
    }
    const cards = (await gameDeck(dani)).cards.filter((c) => c.kind === 'lead');
    if (!cards.length) throw new Error('nincs levélben jött játék a pakliban');
    const c = cards[0];
    expect(REJECT_DELAY_MIN).toBe(60);
    expect((await gameDeck({ id: dani.id, role: 'csapattag' })).cards.some((x) => x.kind === 'lead')).toBe(false);
    await chooseGame('lead', c.id, 'nem_erdekel', dani);
    expect((await gameDeck(dani)).cards.map((x) => x.id)).not.toContain(c.id);
    const w = await q1<{ m: number | null; status: string }>(`SELECT extract(epoch FROM execute_at - now()) / 60 AS m, status FROM lead_choices WHERE thread_id = $1`, [c.id]);
    if (w!.status === 'varakozik') expect(Number(w!.m)).toBeGreaterThan(58);
    expect((await leadChoiceTick()).sent).toBe(0);
    await undoGame('lead', c.id, dani);
    expect((await gameDeck(dani)).cards.map((x) => x.id)).toContain(c.id);
    await chooseGame('lead', c.id, 'nem_erdekel', dani);
    const d = (await droppedGames(dani)).find((x) => x.id === c.id)!;
    expect(d).toMatchObject({ kind: 'lead', sent: false });
    await chooseGame('lead', c.id, 'erdekel', dani, true);
    expect((await droppedGames(dani)).some((x) => x.id === c.id)).toBe(false);
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM lead_choices WHERE thread_id = $1 AND choice = 'elutasit' AND status <> 'visszavonva'`, [c.id]))!.n).toBe(0);
    // ha a levél már kiment, az Eldobottak kiírja
    await q(`UPDATE lead_choices SET status = 'visszavonva' WHERE thread_id = $1`, [c.id]);
    await chooseGame('lead', c.id, 'nem_erdekel', dani); await q(`UPDATE lead_choices SET status = 'elkuldve', result = 'Elutasítva – a levél kiment' WHERE thread_id = $1 AND choice = 'elutasit' AND status <> 'visszavonva'`, [c.id]);
    expect((await droppedGames(dani)).find((x) => x.id === c.id)).toMatchObject({ sent: true, text: 'elutasító levél már kiment' });
    await chooseGame('lead', c.id, 'erdekel', dani, true);
    expect((await droppedGames(dani)).some((x) => x.id === c.id)).toBe(false);
  });
});

describe('talált játék', () => {
  it('jobbra: a Claude írja a megkeresést; visszavonva a kérés leáll; balra: levél nem készül; Csapattag jobbra húzása nem indít levelet', async () => {
    const g = await createGame({ name: 'Ködváros Futár', origin: 'scout', platforms: ['Quest'], vr: true });
    await q(`UPDATE games SET stage = 'felderitve', scout_decision = NULL WHERE id = $1`, [g]);
    await q(`INSERT INTO publisher_scores (game_id, basis_key, game_name, dims, facts, score_min, score_max, prescreen, trust, rubric_version) VALUES ($1, 'p', 'Ködváros Futár', '{}', '{"stage":{"stage":1,"stageMin":78,"stageMax":79,"available":79,"threshold":45,"prop":99,"limit":"vr","proof":"video"}}', 40, 70, 'atment', 60, 7)`, [g]);
    await q(`UPDATE games SET store_check = '{"items":[{"store":"sidequest","url":"https://sidequestvr.com/app/1","sq":{"description":"Gyors futárjáték egy ködös városban.","genres":[],"developers":[],"publishers":[],"hardware":[]}}]}' WHERE id = $1`, [g]);
    expect((await gameDeck(dani)).cards.find((c) => c.id === g)?.about).toBe('Gyors futárjáték egy ködös városban.');
    expect((await gameDeck(dani)).cards.find((c) => c.id === g)?.badges).toContain('Várható pont: 55');
    const inDeck = async () => (await gameDeck(dani)).cards.some((c) => c.id === g && c.kind === 'scout'), open = async () => (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM dev_outreach WHERE game_id = $1 AND status <> 'elvetve'`, [g]))!.n;
    expect(await inDeck()).toBe(true);
    expect(await chooseGame('scout', g, 'erdekel', dani)).toMatchObject({ needsRun: true }); expect(await open()).toBe(1); expect(await inDeck()).toBe(false);
    await undoGame('scout', g, dani); expect(await open()).toBe(0); expect(await inDeck()).toBe(true);
    await chooseGame('scout', g, 'nem_erdekel', dani); expect(await open()).toBe(0);
    expect((await droppedGames(dani)).find((x) => x.id === g)).toMatchObject({ kind: 'scout', sent: false });
    await chooseGame('scout', g, 'erdekel', dani, true); expect(await open()).toBe(1); expect((await droppedGames(dani)).some((x) => x.id === g)).toBe(false);
    await undoGame('scout', g, dani);
    await chooseGame('scout', g, 'erdekel', { id: dani.id, role: 'csapattag' }); expect(await open()).toBe(0);
  });
});
