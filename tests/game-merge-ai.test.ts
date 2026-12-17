import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { addLink, createGame, openMergeSuggestions, suggestMerge } from '@/lib/games';
import { ingestMerges, mergeOpenCount, mergesForChat, pickKeep } from '@/lib/game-merge-ai';
import { pendingForChat } from '@/lib/ingest';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/** Duplikált játék-adatlapok – a Claude dönt (Dani 2026-12-17). */
beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
});
afterAll(closePool);

const sug = (a: string, b: string) => q1<{ id: string; status: string; ai_verdict: string | null; ai_reason: string }>(
  `SELECT id, status, ai_verdict, ai_reason FROM game_merge_suggestions WHERE (game_a = $1 AND game_b = $2) OR (game_a = $2 AND game_b = $1)`, [a, b]);
const merged = async (id: string) => (await q1<{ merged_into: string | null }>(`SELECT merged_into FROM games WHERE id = $1`, [id]))!.merged_into;

async function pair() {
  const a = await createGame({ name: 'Frost Arena', origin: 'pitch', developer: 'Polar Bits' });
  const b = await createGame({ name: 'Frost Arena VR', origin: 'scout', developer: 'Polar Bits' });
  await addLink(a, 'https://store.steampowered.com/app/4242/Frost_Arena/', { sourceType: 'email' });
  await addLink(b, 'https://sidequestvr.com/app/777/frost-arena', { sourceType: 'scout' });
  await suggestMerge(a, b, 'Azonos név, de a fejlesztő nem egyezik (vagy nincs adat).');
  return { a, b, id: (await sug(a, b))!.id };
}

describe('Claude dönt a duplikált adatlapokról', () => {
  it('a pending jelzi a nyitott párokat; a GET mindkét adatlapot adja', async () => {
    const { a, b, id } = await pair();
    expect(await mergeOpenCount()).toBe(1);
    const p = await pendingForChat();
    expect(p.gameMerges).toEqual({ open: 1, fetch: '/api/ingest/game-merges', submit: '/api/ingest/game-merges' });
    expect(p.rules.some((r: string) => r.includes('gameMerges'))).toBe(true);
    const g = await mergesForChat();
    expect(g.items).toHaveLength(1);
    expect(g.items[0].id).toBe(id);
    expect([g.items[0].a.gameId, g.items[0].b.gameId].sort()).toEqual([a, b].sort());
    expect(g.items[0].a.links.length + g.items[0].b.links.length).toBe(2);
  });

  it('„ugyanaz” bizonyítékkal → összevonás (a levelezéses marad), esemény a történetben, nincs több kérdés', async () => {
    const { a, b, id } = await pair();
    const r = await ingestMerges({ items: [{ id, verdict: 'ugyanaz', reason: 'Ugyanaz a fejlesztő és a név, a VR csak platformjelölés.', evidence: 'Polar Bits' }] }, 'k1');
    expect(r.results[0]).toMatchObject({ ok: true, outcome: 'osszevonva' });
    expect(await merged(b)).toBe(a);                 // a felderített (scout) olvad bele a levelezésesbe
    expect(await merged(a)).toBeNull();
    expect((await sug(a, b))!.status).toBe('osszevonva');
    const ev = await q1<{ text: string; source_type: string }>(`SELECT text, source_type FROM game_events WHERE game_id = $1 AND kind = 'osszevonas'`, [a]);
    expect(ev!.text).toContain('Összevonva (Claude)');
    expect(ev!.source_type).toBe('ai');
    expect(await q1(`SELECT 1 FROM audit_log WHERE action = 'games_merged_ai'`)).toBeTruthy();
    expect(await mergeOpenCount()).toBe(0);
    expect(r.remaining).toBe(0);
  });

  it('„ugyanaz” kitalált bizonyítékkal → nem vonja össze', async () => {
    const { a, b, id } = await pair();
    const r = await ingestMerges({ items: [{ id, verdict: 'ugyanaz', reason: 'A fejlesztő szerint átnevezték a játékot.', evidence: 'we renamed the game to Frost Arena VR' }] }, 'k1');
    expect(r.results[0].ok).toBe(false);
    expect(await merged(a)).toBeNull();
    expect(await merged(b)).toBeNull();
    expect((await sug(a, b))!.ai_verdict).toBeNull();
    expect(await mergeOpenCount()).toBe(1);
  });

  it('„kulon” → lezárva, külön maradnak; „bizonytalan” → az embernél, a Claude indoklásával', async () => {
    const { a, b, id } = await pair();
    const c = await createGame({ name: 'Ice Golf', origin: 'pitch' });
    const d = await createGame({ name: 'Ice Golf', origin: 'pitch' });
    await suggestMerge(c, d, 'Azonos név, más feladó.');
    const id2 = (await sug(c, d))!.id;
    const r = await ingestMerges({ items: [
      { id, verdict: 'kulon', reason: 'Két külön játék: más műfaj és leírás.', evidence: '' },
      { id: id2, verdict: 'bizonytalan', reason: 'Csak a név egyezik, a levelekből nem dönthető el.', evidence: '' },
    ] }, 'k1');
    expect(r.results.map((x) => x.outcome)).toEqual(['kulon_marad', 'emberre_var']);
    expect((await sug(a, b))!.status).toBe('elutasitva');
    expect(await merged(b)).toBeNull();
    const s2 = (await sug(c, d))!;
    expect(s2.status).toBe('nyitott');
    expect(s2.ai_verdict).toBe('bizonytalan');
    const open = await openMergeSuggestions();
    expect(open).toHaveLength(1);
    expect(open[0].ai_reason).toContain('nem dönthető el');
    expect(await mergeOpenCount()).toBe(0);           // a bizonytalant nem küldi újra a chatnek
    // már eldöntöttet nem lehet újra beküldeni
    const again = await ingestMerges({ items: [{ id: id2, verdict: 'kulon', reason: 'Mégis két külön játék, más a feladó.', evidence: '' }] }, 'k1');
    expect(again.results[0].ok).toBe(false);
  });

  it('a megmaradó adatlap: több levelezés → levelezéses → régebbi', () => {
    const x = (gameId: string, threadCount: number, origin: string, createdAt: string) => ({ gameId, threadCount, origin, createdAt });
    expect(pickKeep(x('a', 1, 'scout', '2026-01-02'), x('b', 2, 'pitch', '2026-01-03'))).toEqual(['b', 'a']);
    expect(pickKeep(x('a', 0, 'scout', '2026-01-01'), x('b', 0, 'pitch', '2026-01-03'))).toEqual(['b', 'a']);
    expect(pickKeep(x('a', 0, 'pitch', '2026-01-05'), x('b', 0, 'pitch', '2026-01-03'))).toEqual(['b', 'a']);
  });

  it('a levelekből adja a kontextust (tárgy, első bejövő levél), és a kulcsot kitakarja', async () => {
    const { a, id } = await pair();
    const t = await q1<{ id: string }>(`INSERT INTO mail_threads (provider, provider_thread_id, subject, last_message_at, game_id) VALUES ('demo', 'th-frost', 'Pitch: Frost Arena', now(), $1) RETURNING id`, [a]);
    await q(`INSERT INTO mail_messages (thread_id, provider_message_id, direction, from_addr, subject, body_text, sent_at)
      VALUES ($1, 'm-frost', 'in', 'dev@polarbits.io', 'Pitch: Frost Arena', 'Hello, here is Frost Arena. Steam key: LDR7K-9QX2M-4TZ8P', now())`, [t!.id]);
    const g = await mergesForChat();
    const ga = g.items.find((i) => i.id === id)!;
    const side = ga.a.gameId === a ? ga.a : ga.b;
    expect(side.threads[0].subject).toBe('Pitch: Frost Arena');
    expect(side.threads[0].firstInbound).toContain('here is Frost Arena');
    expect(side.threads[0].firstInbound).not.toContain('LDR7K');
    // a levélből idézett bizonyíték elfogadott
    const r = await ingestMerges({ items: [{ id, verdict: 'ugyanaz', reason: 'A levél ugyanazt a játékot mutatja be.', evidence: 'here is Frost Arena' }] }, 'k1');
    expect(r.results[0].ok).toBe(true);
  });
});
