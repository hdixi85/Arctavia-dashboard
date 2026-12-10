import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { setAIProviderForTests } from '@/lib/ai';
import { AnthropicAI, setAnthropicFetchForTests } from '@/lib/ai/anthropic';
import { buildBriefing, latestBriefing } from '@/lib/briefing';
import { linkThreadsPending } from '@/lib/games';
import { syncInbox, updateDraft } from '@/lib/inbox';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

let userId = '';
beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  userId = (await q1<{ id: string }>(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`))!.id;
  await linkThreadsPending(50);
});
afterEach(() => { setAIProviderForTests(null); setAnthropicFetchForTests(null); delete process.env.ANTHROPIC_API_KEY; });
afterAll(closePool);
const outCount = async () => (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM demo_mailbox WHERE direction = 'out'`))!.n;

describe('„Van új?” összefoglaló', () => {
  it('az olvasatlan, válaszra váró szálakról; a válasz a tervezetbe kerül; a kézzel szerkesztettet nem írja felül; újra nem fut; semmi nem megy ki', async () => {
    const before = await outCount();
    const lantern = (await q1<{ id: string }>(`SELECT id FROM mail_threads WHERE subject LIKE 'Publishing pitch: Lantern%'`))!.id;
    const rust = await q1<{ id: string; version: number }>(`SELECT d.id, d.version FROM drafts d JOIN mail_threads t ON t.id = d.thread_id WHERE t.subject LIKE '%Rustwood%' AND d.status = 'aktiv'`);
    await updateDraft(rust!.id, rust!.version, { body: 'Kézzel írt válasz.', to: ['theo@quietfox.example'], cc: [], replyAll: false }, userId);
    const b = await buildBriefing(userId);
    expect(b.items.length).toBeGreaterThan(0);
    const l = b.items.find((x) => x.threadId === lantern)!;
    expect(l.gameName).toBe('Lantern Drift');
    expect(l.metrics.find((m) => m.label === 'Wishlist')?.value).toBe('4,100');
    const d = await q1<{ body: string; version: number }>(`SELECT body, version FROM drafts WHERE thread_id = $1 AND status = 'aktiv'`, [lantern]);
    expect(d!.body).toContain('Lantern Drift');
    expect(d!.version).toBe(2);
    expect((await q1<{ body: string }>(`SELECT body FROM drafts WHERE id = $1`, [rust!.id]))!.body).toBe('Kézzel írt válasz.');
    expect(b.items.find((x) => x.draftId === rust!.id)?.draftEdited).toBe(true);
    const n = (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM briefing_items`))!.n;
    const b2 = await buildBriefing(userId);
    expect(b2.items.every((x) => x.reused)).toBe(true);
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM briefing_items`))!.n).toBe(n);
    expect(await outCount()).toBe(before);
    // közben új levél jön → jelölve
    const pt = (await q1<{ provider_thread_id: string }>(`SELECT provider_thread_id FROM mail_threads WHERE id = $1`, [lantern]))!.provider_thread_id;
    await q(`INSERT INTO demo_mailbox (provider_message_id, provider_thread_id, direction, from_addr, from_name, to_addrs, cc_addrs, subject, body_text, headers, sent_at) VALUES ('brief-new', $1, 'in', 'mira@brightmoth.example', 'Mira', '{info@arctavia.games}', '{}', 'Re: x', 'One more thing!', '{}', now())`, [pt]);
    await syncInbox();
    expect((await latestBriefing())!.items.find((x) => x.threadId === lantern)!.stale).toBe(true);
  });

  it('a legfrissebb levél elöl; ha a Gmailben válaszolsz/továbbítasz, a Ma-n is megválaszoltként látszik és nem megy ki újra', async () => {
    await buildBriefing(userId);
    const b = (await latestBriefing())!;
    const at = await q<{ id: string; at: string }>(`SELECT id, last_message_at AS at FROM mail_threads WHERE id = ANY($1)`, [b.items.map((x) => x.threadId)]);
    const ts = b.items.map((x) => new Date(at.find((r) => r.id === x.threadId)!.at).getTime());
    expect(ts).toEqual([...ts].sort((x, y) => y - x));
    const target = b.items.find((x) => x.draftId)!;
    const pt = (await q1<{ provider_thread_id: string }>(`SELECT provider_thread_id FROM mail_threads WHERE id = $1`, [target.threadId]))!.provider_thread_id;
    // közvetlenül a Gmailből elküldött válasz (nem az appból)
    await q(`INSERT INTO demo_mailbox (provider_message_id, provider_thread_id, direction, from_addr, from_name, to_addrs, cc_addrs, subject, body_text, headers, sent_at) VALUES ('gmail-reply', $1, 'out', 'info@arctavia.games', 'Arctavia', '{someone@x.example}', '{}', 'Fwd: x', 'Továbbítva.', '{}', now())`, [pt]);
    await syncInbox();
    const it2 = (await latestBriefing())!.items.find((x) => x.threadId === target.threadId)!;
    expect(it2.waitingFor).toBe('Elküldve');
    expect(it2.draftId).toBeNull();
    expect((await q1<{ state: string }>(`SELECT state FROM mail_threads WHERE id = $1`, [target.threadId]))!.state).toBe('megvalaszolva');
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM drafts WHERE thread_id = $1 AND status = 'aktiv'`, [target.threadId]))!.n).toBe(0);
  });

  it('élő táblázat: a gombnyomás után jött levél is látszik (összefoglaló nélkül), AI-szünetben sem üres', async () => {
    await buildBriefing(userId);
    // új levél a gombnyomás után, új szálban
    await q(`INSERT INTO demo_mailbox (provider_message_id, provider_thread_id, direction, from_addr, from_name, to_addrs, cc_addrs, subject, body_text, headers, sent_at) VALUES ('live-1', 'live-th', 'in', 'zoe@newpub.example', 'Zoe', '{info@arctavia.games}', '{}', 'Fresh pitch: Moonfall', 'Would you like to see our VR game?', '{}', now())`);
    await syncInbox();
    const l = (await latestBriefing())!;
    const z = l.items.find((x) => x.subject === 'Fresh pitch: Moonfall')!;
    expect(z).toBeTruthy();
    expect(l.items[0].subject).toBe('Fresh pitch: Moonfall');            // a legfrissebb elöl
    expect(z.suggestedAction).toContain('még nincs róla AI-összefoglaló');
    // AI szünetel (elfogyott kredit / keret): a gomb nem próbálkozik levelenként, de a táblázat a postafiók szerint frissül
    process.env.ANTHROPIC_API_KEY = 'x';
    setAIProviderForTests(new AnthropicAI('test-key', 'claude-sonnet-5-5'));
    await q(`INSERT INTO app_settings (key, value) VALUES ('ai.paused_until', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [JSON.stringify(new Date(Date.now() + 600_000).toISOString())]);
    let calls = 0; setAnthropicFetchForTests((async () => { calls++; return new Response('{}', { status: 500 }); }) as unknown as typeof fetch);
    const r = await buildBriefing(userId);
    expect(r.aiPaused).toMatch(/szünetel/);
    expect(calls).toBe(0);
    expect((await latestBriefing())!.items.some((x) => x.subject === 'Fresh pitch: Moonfall')).toBe(true);
  });

  it('valódi AI: az erősebb modellel fut, a nem ellenőrizhető szám és figyelmeztetés kiesik, a kitalált összeg nem marad a válaszban', async () => {
    process.env.ANTHROPIC_API_KEY = 'teszt';
    setAIProviderForTests(new AnthropicAI('teszt'));
    const bodies: string[] = [];
    setAnthropicFetchForTests((async (_u: string, init: { body: string }) => {
      bodies.push(init.body);
      const out = { priority: 'magas', summary: 'x', suggestedAction: 'y', needsReply: true, waitingFor: '', replyLang: 'en', isNewGame: true,
        reply: 'Hi Mira,\n\nWe can offer 50,000 EUR right away.\n\nBest regards,\nThe Arctavia Team',
        metrics: [{ label: 'Wishlist', value: '4,100', quote: 'Wishlists: 4,100, budget need described in the deck.' }, { label: 'Eladás', value: '90 000', quote: 'We sold 90 000 copies.' }],
        warnings: [{ text: 'Tőkeigény', quote: 'Budget need: 60,000 EUR for marketing and localisation' }, { text: 'kitalált', quote: 'This sentence is not anywhere.' }] };
      return new Response(JSON.stringify({ stop_reason: 'end_turn', usage: { input_tokens: 10, output_tokens: 10 }, content: [{ type: 'text', text: JSON.stringify(out) }] }));
    }) as unknown as typeof fetch);
    const { decksPending } = await import('@/lib/decks');
    await decksPending(5);
    const b = await buildBriefing(userId);
    expect(JSON.parse(bodies[0]).model).toBe('claude-opus-5-5');
    const l = b.items.find((x) => x.gameName === 'Lantern Drift')!;
    expect(l.metrics.map((m) => m.label)).toEqual(['Wishlist']);
    expect(l.warnings.map((w) => w.text)).toEqual(['Tőkeigény']);
    expect(l.reply).not.toContain('50,000');
    expect((await q1<{ model: string }>(`SELECT model FROM ai_calls WHERE purpose = 'van_uj' LIMIT 1`))!.model).toBe('claude-opus-5-5');
  });
});
