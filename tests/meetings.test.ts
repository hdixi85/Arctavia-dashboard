import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { setAIProviderForTests } from '@/lib/ai';
import { AnthropicAI, setAnthropicFetchForTests } from '@/lib/ai/anthropic';
import { counts, markThreadRead, syncInbox } from '@/lib/inbox';
import { createMeeting, meetingDefaults, zonedToUtc } from '@/lib/meetings';
import { summarizePending, summarizeThread } from '@/lib/thread-summary';
import { checkThread, storeFeedback, storeLinks } from '@/lib/storecheck';
import { recentDecisions } from '@/lib/learning';
import { createProject } from '@/lib/projects';
import { setMarketGapForTests } from '@/lib/market/sources';
import { setMarketFetchForTests } from './_steam-reviews';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

let userId = '';
let n = 0;
async function mail(th: string, from: string, name: string, subject: string, body: string) {
  const id = `mt-${Date.now()}-${n++}`;
  await q(`INSERT INTO demo_mailbox (provider_message_id, provider_thread_id, direction, from_addr, from_name, to_addrs, cc_addrs, subject, body_text, attachments, headers, sent_at)
           VALUES ($1,$2,'in',$3,$4,'{info@arctavia.games}','{}',$5,$6,'[]',$7, now() + ($8 || ' seconds')::interval)`,
  [id, th, from, name, subject, body, JSON.stringify({ 'Message-ID': `<${id}@demo.example>` }), String(n)]);
  await syncInbox();
}
const tid = async (s: string) => (await q1<{ id: string }>(`SELECT id FROM mail_threads WHERE subject LIKE $1 LIMIT 1`, [s]))!.id;

beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  userId = (await q1<{ id: string }>(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`))!.id;
  setMarketGapForTests(0);
});
afterEach(() => { setAIProviderForTests(null); setAnthropicFetchForTests(null); setMarketFetchForTests(null); delete process.env.ANTHROPIC_API_KEY; });
afterAll(closePool);

describe('olvasottság', () => {
  it('az „Új” számláló csak az olvasatlanokat mutatja; megnyitáskor olvasott lesz itt és a postafiókban is', async () => {
    const before = (await counts()).uj;
    expect(before).toBeGreaterThan(0);
    const id = await tid('Publishing pitch: Lantern Drift%');
    expect((await q1<{ unread: boolean }>(`SELECT unread FROM mail_threads WHERE id = $1`, [id]))!.unread).toBe(true);
    await markThreadRead(id);
    expect((await q1<{ unread: boolean }>(`SELECT unread FROM mail_threads WHERE id = $1`, [id]))!.unread).toBe(false);
    expect((await counts()).uj).toBe(before - 1);
    // a következő szinkron sem teszi vissza olvasatlanra (a postafiókban is olvasott)
    await syncInbox();
    expect((await q1<{ unread: boolean }>(`SELECT unread FROM mail_threads WHERE id = $1`, [id]))!.unread).toBe(false);
  });
  it('ha a postafiókban olvassák el, itt is olvasott lesz', async () => {
    await mail('t-unr', 'x@studio.example', 'X', 'Question about bundles', 'Can we talk?');
    const id = await tid('Question about bundles');
    expect((await q1<{ unread: boolean }>(`SELECT unread FROM mail_threads WHERE id = $1`, [id]))!.unread).toBe(true);
    await q(`UPDATE demo_mailbox SET unread = false WHERE provider_thread_id = 't-unr'`);
    await syncInbox();
    expect((await q1<{ unread: boolean }>(`SELECT unread FROM mail_threads WHERE id = $1`, [id]))!.unread).toBe(false);
  });
});

describe('meeting', () => {
  it('időzóna-átváltás (téli és nyári idő)', () => {
    expect(zonedToUtc('2026-12-05', '15:00', 'Europe/Budapest').toISOString()).toBe('2026-12-05T14:00:00.000Z');
    expect(zonedToUtc('2027-07-01', '09:00', 'America/Los_Angeles').toISOString()).toBe('2027-07-01T16:00:00.000Z');
  });
  it('a levelezésben szereplő időpontot ajánlja fel (idézettel), a résztvevők: Márk + partner', async () => {
    await mail('t-meet', 'ana@frostbyte.example', 'Ana', 'Call about Glacier Run', 'Hi! Would 2027-01-12 at 15:00 CET work for a call? Thanks, Ana');
    const d = await meetingDefaults(await tid('Call about Glacier Run'));
    expect(d).toMatchObject({ date: '2027-01-12', time: '15:00', timeZone: 'Europe/Budapest', durationMin: 30 });
    expect(d.quote).toContain('2027-01-12');
    expect(d.partners).toEqual(['ana@frostbyte.example']);
    expect(d.team).toEqual(['mark.ablonczy@arctavia.games']);
  });
  it('kitalált időpontot nem fogad el (az idézet nincs a levelekben)', async () => {
    await mail('t-meet2', 'ana@frostbyte.example', 'Ana', 'Call later', 'Let us find a time next week.');
    process.env.ANTHROPIC_API_KEY = 'teszt';
    setAIProviderForTests(new AnthropicAI('teszt'));
    setAnthropicFetchForTests((async () => new Response(JSON.stringify({ stop_reason: 'end_turn', usage: {}, content: [{ type: 'text', text: JSON.stringify({ date: '2027-01-20', time: '10:00', timeZone: 'Europe/Budapest', durationMin: 30, quote: 'See you on Jan 20 at 10:00.', agreed: true }) }] }))) as unknown as typeof fetch);
    const d = await meetingDefaults(await tid('Call later'));
    expect(d.date).toBeNull();
    expect(d.time).toBeNull();
  });
  it('létrehozás: esemény, értesítés felkészítővel, projekt-idővonal; dupla koppintásra nem duplikál; múltbeli időpont tiltva', async () => {
    const id = await tid('Hollow Keep VR%');
    const input = { title: 'Arctavia × Ember Forge', date: '2027-01-12', time: '15:00', timeZone: 'Europe/Budapest', durationMin: 45, attendees: ['mark.ablonczy@arctavia.games', 'sam@emberforge.example', 'info@arctavia.games'], requestKey: 'kulcs-12345678' };
    const m = await createMeeting(id, input, userId);
    expect(m.attendees).toEqual(['mark.ablonczy@arctavia.games', 'sam@emberforge.example']);      // az info@ a szervező
    expect(new Date(m.start_at).toISOString()).toBe('2027-01-12T14:00:00.000Z');
    expect(new Date(m.end_at).toISOString()).toBe('2027-01-12T14:45:00.000Z');
    expect(await q1(`SELECT 1 FROM notifications WHERE title = 'Meeting: Arctavia × Ember Forge'`)).toBeTruthy();
    expect(await q1(`SELECT 1 FROM project_events WHERE kind = 'meeting'`)).toBeTruthy();
    expect((await q1<{ brief: unknown }>(`SELECT brief FROM meetings WHERE id = $1`, [m.id]))!.brief).toBeTruthy();
    await expect(createMeeting(id, input, userId)).rejects.toThrow(/már létrejött/);
    await expect(createMeeting(id, { ...input, date: '2020-01-01', requestKey: 'kulcs-masik-1' }, userId)).rejects.toThrow(/múltban/);
  });
});

describe('összefoglaló', () => {
  it('a legalább 3 levelű szálak összefoglalót kapnak; új levélig nem készül újra', async () => {
    expect(await summarizePending(10)).toBeGreaterThan(0);
    const id = await tid('Hollow Keep VR%');
    const s = await q1<{ summary: { points: string[]; messageId: string } }>(`SELECT summary FROM mail_threads WHERE id = $1`, [id]);
    expect(s!.summary.points.length).toBeGreaterThan(0);
    expect(await summarizePending(10)).toBe(0);
    expect((await summarizeThread(id))!.at).toBe((s!.summary as { at?: string }).at);
  });
});

describe('store-link és tanulás', () => {
  it('felismeri és egyszerűsíti a store-linkeket', () => {
    const l = storeLinks('Steam: https://store.steampowered.com/app/1079800/Pistol_Whip/ and again https://store.steampowered.com/app/1079800. Quest: https://www.meta.com/experiences/2104963472963790/. Video https://youtube.com/watch?v=1');
    expect(l.map((x) => x.store)).toEqual(['Steam', 'Meta Quest']);
  });
  it('Steam-adatok a boltból, javaslat, visszajelzés → döntési előzmény; a projekt felvétele is az', async () => {
    setMarketFetchForTests((async (u: string) => {
      if (u.includes('/api/appdetails?appids=1079800')) return new Response(JSON.stringify({ 1079800: { success: true, data: { name: 'Pistol Whip', price_overview: { final_formatted: '$24.99' }, release_date: { date: '7 Nov, 2019' }, genres: [{ description: 'Action' }], categories: [{ description: 'VR Only' }] } } }));
      if (u.includes('/appreviews/1079800')) return new Response(JSON.stringify({ success: 1, query_summary: { total_reviews: 10000, total_positive: 9400 } }));
      return new Response('', { status: 404 });
    }) as unknown as typeof fetch);
    await mail('t-steam', 'dev@whip.example', 'Dev', 'Pitch: our rhythm shooter', 'Hi, our game is live: https://store.steampowered.com/app/1079800/Pistol_Whip/ – interested in marketing support?');
    const id = await tid('Pitch: our rhythm shooter');
    const c = await checkThread(id);
    expect(c!.verdict).toBe('erdemes');
    expect(c!.items[0].steam).toMatchObject({ name: 'Pistol Whip', reviews: { total: 10000, pct: 94 } });
    await storeFeedback(id, false, userId);
    expect((await recentDecisions()).find((d) => d.name === 'Pistol Whip')).toMatchObject({ outcome: 'elutasit', source: 'visszajelzes' });
    await createProject('asztalon', { name: 'Glacier Run', genre: 'endless runner', platforms: ['Meta Quest'] }, userId);
    expect((await recentDecisions()).find((d) => d.name === 'Glacier Run')).toMatchObject({ outcome: 'erdekel', source: 'asztalra', features: { genre: 'endless runner' } });
  });
  it('az AI megkapja a korábbi döntéseket; csak létező döntésre hivatkozhat', async () => {
    await createProject('asztalon', { name: 'Glacier Run', genre: 'endless runner' }, userId);
    let sent = '';
    process.env.ANTHROPIC_API_KEY = 'teszt';
    setAIProviderForTests(new AnthropicAI('teszt'));
    setAnthropicFetchForTests((async (_u: string, init: { body: string }) => {
      sent = init.body;
      return new Response(JSON.stringify({ stop_reason: 'end_turn', usage: {}, content: [{ type: 'text', text: JSON.stringify({ verdict: 'erdemes', reason: 'Hasonló a Glacier Runhoz.', similar: [{ name: 'Glacier Run', outcome: 'érdekelt' }, { name: 'Kitalált Játék', outcome: 'elutasítottuk' }] }) }] }));
    }) as unknown as typeof fetch);
    setMarketFetchForTests((async () => new Response('', { status: 404 })) as unknown as typeof fetch);
    await q(`INSERT INTO demo_mailbox (provider_message_id, provider_thread_id, direction, from_addr, from_name, to_addrs, cc_addrs, subject, body_text, attachments, headers, sent_at)
             VALUES ('st-2', 't-st2', 'in', 'a@b.example', 'A', '{info@arctavia.games}', '{}', 'Snow game', 'See https://store.steampowered.com/app/555/', '[]', '{}', now())`);
    setAIProviderForTests(null); await syncInbox(); setAIProviderForTests(new AnthropicAI('teszt'));
    const c = await checkThread(await tid('Snow game'));
    expect(sent).toContain('Glacier Run (érdekelt; endless runner');
    expect(c!.similar).toEqual([{ name: 'Glacier Run', outcome: 'érdekelt' }]);
  });
});

describe('értékelések száma', () => {
  it('sávok', async () => {
    const { reviewStrength } = await import('@/lib/review-strength');
    expect([0, 9, 10, 49, 50, 499, 500, 4999, 5000].map((x) => reviewStrength(x).level)).toEqual([0, 0, 1, 1, 2, 2, 3, 3, 4]);
  });
  it('kevés értékelésnél a magas % alapján nem „Érdemes”, hanem „Bizonytalan”, megindokolva', async () => {
    setMarketFetchForTests((async (u: string) => {
      if (u.includes('/api/appdetails?appids=777')) return new Response(JSON.stringify({ 777: { success: true, data: { name: 'Tiny Gem', release_date: { date: '1 Nov, 2026' }, genres: [], categories: [] } } }));
      if (u.includes('/appreviews/777')) return new Response(JSON.stringify({ success: 1, query_summary: { total_reviews: 12, total_positive: 12 } }));
      return new Response('', { status: 404 });
    }) as unknown as typeof fetch);
    await mail('t-tiny', 'dev@tiny.example', 'Dev', 'Our tiny gem', 'See https://store.steampowered.com/app/777/');
    let sent = '';
    process.env.ANTHROPIC_API_KEY = 'teszt';
    setAIProviderForTests(new AnthropicAI('teszt'));
    setAnthropicFetchForTests((async (_u: string, init: { body: string }) => { sent = init.body; return new Response(JSON.stringify({ stop_reason: 'end_turn', usage: {}, content: [{ type: 'text', text: JSON.stringify({ verdict: 'erdemes', reason: '100% pozitív.', similar: [] }) }] })); }) as unknown as typeof fetch);
    const c = await checkThread(await tid('Our tiny gem'));
    expect(sent).toContain('reviewEvidence=kevés értékelés');
    expect(c!.verdict).toBe('bizonytalan');
    expect(c!.reason).toMatch(/Kevés az értékelés: 12/);
  });
});
