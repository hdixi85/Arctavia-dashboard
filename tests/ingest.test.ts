import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { aiProvider, setAiMode, setAIProviderForTests } from '@/lib/ai';
import { aiGate } from '@/lib/ai/budget';
import { latestBriefing, buildBriefing } from '@/lib/briefing';
import { createIngestKey, revokeIngestKey } from '@/lib/ingest';
import { requestSearch } from '@/lib/influencers';
import { syncInbox } from '@/lib/inbox';
import { GET as pendingGET } from '@/app/api/ingest/pending/route';
import { POST as briefPOST } from '@/app/api/ingest/briefing/route';
import { POST as infPOST } from '@/app/api/ingest/influencers/route';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

let uid = '';
const prevProvider = process.env.AI_PROVIDER;
beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  uid = (await q1<{ id: string }>(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`))!.id;
  // éles beállítás szimulálása: Anthropic van beállítva, de külső (chat) módban
  process.env.AI_PROVIDER = 'anthropic'; process.env.ANTHROPIC_API_KEY = 'x';
  setAIProviderForTests(null);
  await setAiMode('kulso');
});
afterEach(async () => { process.env.AI_PROVIDER = prevProvider; delete process.env.ANTHROPIC_API_KEY; await setAiMode('api').catch(() => {}); setAIProviderForTests(null); });
afterAll(closePool);

const req = (url: string, key: string | null, body?: unknown) => new Request('http://x' + url, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
const outCount = async () => (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM demo_mailbox WHERE direction = 'out'`))!.n;

describe('Külső AI mód (chat) + betöltési kulcs', () => {
  it('az app nem hív AI-t: szabályalapú szolgáltató, a kapu zárva', async () => {
    expect(aiProvider().name).toBe('demo');
    const g = await aiGate('van_uj');
    expect(g.ok).toBe(false);
    const b = await buildBriefing(uid);
    expect(b.external).toBe(true);
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM briefing_items`))!.n).toBe(0);   // nem írt demó-összefoglalót a chat helyett
  });

  it('kulcs nélkül / hibás / visszavont kulccsal nincs hozzáférés', async () => {
    expect((await pendingGET(req('/api/ingest/pending', null))).status).toBe(401);
    expect((await pendingGET(req('/api/ingest/pending', 'ak_' + 'x'.repeat(43)))).status).toBe(401);
    const k = await createIngestKey(uid, 'teszt');
    expect((await pendingGET(req('/api/ingest/pending', k.key))).status).toBe(200);
    await revokeIngestKey(k.id, uid);
    expect((await pendingGET(req('/api/ingest/pending', k.key))).status).toBe(401);
    // csak a hash tárolódik
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM ingest_keys WHERE key_hash = $1`, [k.key]))!.n).toBe(0);
  });

  it('a chat a levelek szövegét is megkapja (Gmail nélkül), a játékkulcs kitakarva', async () => {
    const { key } = await createIngestKey(uid, 'teszt');
    const p = await (await pendingGET(req('/api/ingest/pending', key))).json();
    const lantern = p.threads.find((t: { subject: string }) => t.subject.startsWith('Publishing pitch: Lantern'));
    expect(lantern.messages.length).toBeGreaterThan(0);
    expect(lantern.messages.length).toBeLessThanOrEqual(8);
    const last = lantern.messages[lantern.messages.length - 1];
    expect(last).toMatchObject({ direction: 'in', providerMessageId: lantern.lastInboundMessageId });
    expect(lantern.messages.map((m: { body: string }) => m.body).join('\n')).toContain('Wishlists: 4,100');
    // kulcs a levélben → a chat nem látja
    await q(`INSERT INTO demo_mailbox (provider_message_id, provider_thread_id, direction, from_addr, from_name, to_addrs, cc_addrs, subject, body_text, headers, sent_at) VALUES ('ing-key', $1, 'in', 'mira@brightmoth.example', 'Mira', '{info@arctavia.games}', '{}', 'Re: Lantern', 'Here is your Steam key: ABCDE-12345-FGHIJ', '{}', now())`, [lantern.providerThreadId]);
    await syncInbox();
    const p2 = await (await pendingGET(req('/api/ingest/pending', key))).json();
    const l2 = p2.threads.find((t: { providerThreadId: string }) => t.providerThreadId === lantern.providerThreadId);
    const body = l2.messages[l2.messages.length - 1].body;
    expect(body).toContain('Here is your Steam key');
    expect(body).not.toContain('ABCDE-12345-FGHIJ');
    expect(JSON.stringify(p2)).not.toContain('ABCDE-12345-FGHIJ');
  });

  it('összefoglaló + választerv betöltése: ellenőrzött szám marad, kitalált kiesik, közben jött levélnél kihagy; semmi nem megy ki', async () => {
    const before = await outCount();
    const { key } = await createIngestKey(uid, 'teszt');
    const p = await (await pendingGET(req('/api/ingest/pending', key))).json();
    const lantern = p.threads.find((t: { subject: string }) => t.subject.startsWith('Publishing pitch: Lantern'));
    expect(lantern).toBeTruthy();
    const item = {
      providerThreadId: lantern.providerThreadId, lastInboundMessageId: lantern.lastInboundMessageId,
      priority: 'magas', summary: 'Bright Moth küldte a Lantern Drift pitchet.', suggestedAction: 'Kérjük be a buildet.', needsReply: true, waitingFor: '',
      reply: 'Hi Mira,\n\nThanks for Lantern Drift. Our fee would be €9,999.\n\nBest regards,\nThe Arctavia Team', replyLang: 'en', isNewGame: true,
      metrics: [{ label: 'Wishlist', value: '4,100', quote: 'Wishlists: 4,100' }, { label: 'Kitalált', value: '99,999', quote: '99,999 players' }],
      warnings: [{ text: 'Nincs forrás', quote: 'this text is not in the email' }],
    };
    const r = await (await briefPOST(req('/api/ingest/briefing', key, { items: [item, { ...item, providerThreadId: 'nincs-ilyen-szal' }] }))).json();
    expect(r.loaded).toBe(1);                                      // az összefoglaló betöltődött…
    expect(r.results[0].ok).toBe(false);                           // …de a kitalált összeg miatt a választerv nem teljes (V1.8)
    expect(r.results[0].reason).toMatch(/nem teljes/);
    expect(r.results[1].ok).toBe(false);
    const d0 = await q1<{ body: string }>(`SELECT d.body FROM drafts d JOIN mail_threads t ON t.id = d.thread_id WHERE t.subject LIKE 'Publishing pitch: Lantern%' AND d.status = 'aktiv'`);
    expect(d0!.body).not.toContain('9,999');
    expect(d0!.body).not.toContain('[amount]');
    // javított, teljes választerv
    const r1 = await (await briefPOST(req('/api/ingest/briefing', key, { items: [{ ...item, reply: 'Hi Mira,\n\nThanks for Lantern Drift. Could you share a playable build?\n\nBest regards,\nThe Arctavia Team' }] }))).json();
    expect(r1.results[0].ok).toBe(true);
    const live = (await latestBriefing())!;
    const l = live.items.find((x) => x.subject.startsWith('Publishing pitch: Lantern'))!;
    expect(l.summary).toContain('Lantern Drift');
    expect(l.metrics.map((m) => m.value)).toEqual(['4,100']);
    expect(l.warnings).toEqual([]);
    const d = await q1<{ body: string; ai_fallback: boolean }>(`SELECT d.body, d.ai_fallback FROM drafts d JOIN mail_threads t ON t.id = d.thread_id WHERE t.subject LIKE 'Publishing pitch: Lantern%' AND d.status = 'aktiv'`);
    expect(d!.body).toContain('Thanks for Lantern Drift');
    expect(d!.body).not.toContain('9,999');
    expect(d!.ai_fallback).toBe(false);
    // már nem vár a chatre
    const p2 = await (await pendingGET(req('/api/ingest/pending', key))).json();
    expect(p2.threads.some((t: { providerThreadId: string }) => t.providerThreadId === lantern.providerThreadId)).toBe(false);
    // közben új levél jött → a régire írt választ nem tölti be
    const rust = p.threads.find((t: { subject: string }) => /Rustwood/.test(t.subject));
    if (rust) {
      await q(`INSERT INTO demo_mailbox (provider_message_id, provider_thread_id, direction, from_addr, from_name, to_addrs, cc_addrs, subject, body_text, headers, sent_at) VALUES ('ing-new', $1, 'in', 'theo@quietfox.example', 'Theo', '{info@arctavia.games}', '{}', 'Re: x', 'One more thing', '{}', now())`, [rust.providerThreadId]);
      await syncInbox();
      const r2 = await (await briefPOST(req('/api/ingest/briefing', key, { items: [{ ...item, providerThreadId: rust.providerThreadId, lastInboundMessageId: rust.lastInboundMessageId }] }))).json();
      expect(r2.loaded).toBe(0);
      expect(r2.results[0].reason).toMatch(/új levél/);
    }
    expect(await outCount()).toBe(before);
  });

  it('creator-keresés: a gomb csak rögzíti (a chatre vár), a chat betölti a kéréshez', async () => {
    const id = await requestSearch({ hardware: 'vr', channels: ['tiktok'], language: 'en', perChannel: 80 }, uid);
    const s = await q1<{ status: string; demo: boolean; per_channel: number }>(`SELECT status, demo, per_channel FROM influencer_searches WHERE id = $1`, [id]);
    expect(s).toMatchObject({ status: 'chatre_var', demo: false, per_channel: 80 });
    const { key } = await createIngestKey(uid, 'teszt');
    const p = await (await pendingGET(req('/api/ingest/pending', key))).json();
    expect(p.influencerRequests[0]).toMatchObject({ id, hardware: 'vr', channels: ['tiktok'] });
    const data = { lekeres: '2026-12-06', forrasok: { FS: { cim: 'Feedspot – VR TikTok', url: 'https://creators.feedspot.com/virtual_reality_tiktok_influencers/' } }, sorok: [
      { nev: 'LSToast', handle: 'lstoast', kovetok: 6400000, szoveg: '6.4M', forras: 'tiktok', nyelv: 'en', rel: ['FS', 'tiktok'] },
      { nev: 'Forrás nélkül', handle: 'nosrc', kovetok: 5, szoveg: '5', forras: 'X9', rel: ['X9'] }] };
    const r = await (await infPOST(req('/api/ingest/influencers', key, { requestId: id, csomag: [{ hardware: 'vr', channel: 'tiktok', label: 'chat', data }] }))).json();
    expect(r.ok).toBe(true);
    expect(r.rows).toBe(1);
    expect((await q1<{ status: string }>(`SELECT status FROM influencer_searches WHERE id = $1`, [id]))!.status).toBe('kesz');
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM influencer_results WHERE search_id = $1`, [id]))!.n).toBe(1);
  });
});
