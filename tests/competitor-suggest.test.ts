import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { addLink, createGame } from '@/lib/games';
import { addCompetitor } from '@/lib/games/competitors';
import { decideSuggestion, ingestSuggestions, openSuggestRequests, requestSuggestions, storeKey, suggestView } from '@/lib/games/competitor-suggest';
import { pendingForChat } from '@/lib/ingest';
import { setMarketGapForTests } from '@/lib/market/sources';
import { setMarketFetchForTests } from './_steam-reviews';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/**
 * Leírás 7.1: „Az agent hasonló játékokat is javasolhat, de azok ne kerüljenek automatikusan a kézzel jóváhagyott listára.”
 * Kérésre a Claude javasol (bolti link + indoklás); az app ellenőriz; versenytárs csak emberi elfogadással lesz.
 */
let userId = '', own = '';
const APPS: Record<string, string> = { '111': 'Own VR', '222': 'Rival One', '333': 'Rival Two', '444': 'Rival Three' };
beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  userId = (await q1<{ id: string }>(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`))!.id;
  setMarketGapForTests(0);
  setMarketFetchForTests((async (u: string) => {
    const app = /appids=(\d+)/.exec(u)?.[1];
    if (app && APPS[app]) return new Response(JSON.stringify({ [app]: { success: true, data: { name: APPS[app], genres: [], categories: [{ description: 'VR Only' }] } } }));
    const rv = /appreviews\/(\d+)/.exec(u)?.[1];
    if (rv && APPS[rv]) return new Response(JSON.stringify({ success: 1, query_summary: { total_reviews: 10, total_positive: 9, total_negative: 1 } }));
    return new Response('', { status: 404 });
  }) as unknown as typeof fetch);
  own = await createGame({ name: 'Own VR', origin: 'kezi' });
  await addLink(own, 'https://store.steampowered.com/app/111/Own_VR/', { sourceType: 'kezi' });
});
afterEach(() => { setMarketFetchForTests(null); });
afterAll(closePool);

const steam = (id: string) => `https://store.steampowered.com/app/${id}/`;

describe('bolti kulcs', () => {
  it('Steam és Meta Quest link → kulcs; más link → null', () => {
    expect(storeKey('https://store.steampowered.com/app/222/Rival_One/')).toBe('steam:222');
    expect(storeKey('https://www.meta.com/experiences/rival/1234567890/')).toBe('quest:1234567890');
    expect(storeKey('https://www.meta.com/en-gb/experiences/1234567890/')).toBe('quest:1234567890');
    expect(storeKey('https://rival.example.com')).toBeNull();
    expect(storeKey('https://store.steampowered.com/search/?term=rival')).toBeNull();
  });
});

describe('kérés → javaslat → döntés', () => {
  it('kérés: egyszerre egy nyitott; a pendingben látszik a száma; a chat megkapja a saját játékot és a versenytársakat', async () => {
    await addCompetitor(own, { url: steam('222') }, userId);
    const r1 = await requestSuggestions(own, userId);
    const r2 = await requestSuggestions(own, userId);
    expect(r2).toEqual({ id: r1.id, existed: true });
    expect((await pendingForChat()).competitorSuggestions.open).toBe(1);
    const [req] = await openSuggestRequests();
    expect(req.game).toMatchObject({ name: 'Own VR', storeUrls: ['https://store.steampowered.com/app/111/Own_VR/'] });
    expect(req.competitors).toEqual([{ name: 'Rival One', archived: false, storeUrls: [steam('222')] }]);
    expect((await suggestView(own)).pending).not.toBeNull();
  });

  it('betöltés: csak bolti link; a saját játék, a mostani versenytárs, a duplikátum kimarad; a kérés lezárul; NEM lesz versenytárs magától', async () => {
    await addCompetitor(own, { url: steam('222') }, userId);
    const { id } = await requestSuggestions(own, userId);
    const r = await ingestSuggestions({ requestId: id, suggestions: [
      { name: 'Rival Two', url: steam('333') + 'Rival_Two/', reason: 'Hasonló VR ritmusjáték, ugyanaz az árkategória.' },
      { name: 'Rival Two again', url: steam('333'), reason: 'Ugyanaz még egyszer a listában.' },
      { name: 'Own VR', url: steam('111'), reason: 'Ez maga a saját játékunk, nem javasolható.' },
      { name: 'Rival One', url: steam('222'), reason: 'Már versenytárs, nem javasolható újra.' },
      { name: 'Website', url: 'https://rival.example.com', reason: 'Nem bolti link, ezért kimarad.' },
      { name: 'Quest Rival', url: 'https://www.meta.com/experiences/9876543210/', reason: 'Quest-exkluzív hasonló lövöldözős játék.' },
    ] }, 'k');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.saved).toBe(2);
    expect(r.skipped.map((s) => s.reason)).toEqual(['Kétszer szerepel a listában.', 'Ez maga a játék.', 'Már a versenytársak között van.', expect.stringContaining('Nem Steam')]);
    const v = await suggestView(own);
    expect(v.open.map((s) => s.name)).toEqual(['Rival Two', 'Quest Rival']);   // beérkezési sorrend
    expect(v.pending).toBeNull();
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM game_competitors WHERE game_id = $1`, [own]))!.n).toBe(1);   // csak a kézzel felvett
    expect(await ingestSuggestions({ requestId: id, suggestions: [] }, 'k')).toMatchObject({ ok: false, error: 'Ez a kérés már le van zárva.' });
  });

  it('elfogadás → versenytárs (a bolti linkből); elutasítás → a következő kérésnél sem javasolható újra; kétszer nem dönthető', async () => {
    const { id } = await requestSuggestions(own, userId);
    await ingestSuggestions({ requestId: id, suggestions: [
      { name: 'Rival Two', url: steam('333'), reason: 'Hasonló VR ritmusjáték, ugyanaz az árkategória.' },
      { name: 'Rival Three', url: steam('444'), reason: 'Hasonló VR akciójáték a Steamen.' },
    ] }, 'k');
    const [a, b] = (await suggestView(own)).open;
    const acc = await decideSuggestion(own, a.id, 'elfogadva', userId);
    expect(acc.competitorId).toBeTruthy();
    expect((await q1<{ name: string; status: string }>(`SELECT g.name, gc.status FROM game_competitors gc JOIN games g ON g.id = gc.competitor_id WHERE gc.game_id = $1`, [own]))).toEqual({ name: 'Rival Two', status: 'aktiv' });
    await decideSuggestion(own, b.id, 'elutasitva', userId);
    await expect(decideSuggestion(own, b.id, 'elfogadva', userId)).rejects.toThrow('Erről már döntöttek.');
    expect((await suggestView(own)).open).toEqual([]);
    const r2 = await requestSuggestions(own, userId);
    const res = await ingestSuggestions({ requestId: r2.id, note: 'Nem találtam újabbat.', suggestions: [{ name: 'Rival Three', url: steam('444'), reason: 'Ugyanaz, mint korábban, újra javasolva.' }] }, 'k');
    expect(res.ok && res.skipped[0].reason).toBe('Korábban elutasították.');
    expect((await suggestView(own)).lastNote).toBe('Nem találtam újabbat.');
  });

  it('más játék javaslatáról nem lehet dönteni', async () => {
    const other = await createGame({ name: 'Other', origin: 'kezi' });
    const { id } = await requestSuggestions(own, userId);
    await ingestSuggestions({ requestId: id, suggestions: [{ name: 'Rival Two', url: steam('333'), reason: 'Hasonló VR ritmusjáték, ugyanaz az árkategória.' }] }, 'k');
    const [s] = (await suggestView(own)).open;
    await expect(decideSuggestion(other, s.id, 'elfogadva', userId)).rejects.toThrow('Nincs ilyen javaslat.');
    await q(`SELECT 1`);
  });
});
