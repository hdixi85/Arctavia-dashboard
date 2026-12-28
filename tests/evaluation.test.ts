import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { setAIProviderForTests } from '@/lib/ai';
import { AnthropicAI, setAnthropicFetchForTests } from '@/lib/ai/anthropic';
import { CRITERIA, type EvaluationAI } from '@/lib/ai/types';
import { syncInbox } from '@/lib/inbox';
import { evaluateThread, evaluatePending, featured, scoreOf, validate } from '@/lib/evaluation';
import { checkThread } from '@/lib/storecheck';
import { setMarketGapForTests } from '@/lib/market/sources';
import { setMarketFetchForTests } from './_steam-reviews';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

const crit = (over: Partial<Record<(typeof CRITERIA)[number], [number | null, EvaluationAI['criteria'][number]['basis']]>>) =>
  CRITERIA.map((k) => ({ key: k, score: over[k]?.[0] ?? null, basis: over[k]?.[1] ?? 'nincs_adat', note: '' }));
const base = (o: Partial<EvaluationAI> = {}): EvaluationAI => ({ gameName: 'X', platforms: [], genre: '', description: '', devStatus: '', fundingNeed: '', releaseDate: '', pricing: '',
  criteria: crit({}), metrics: [], opportunity: '', risk: '', nextStep: '', summary: '', ...o });

describe('pontszám és bizonyosság', () => {
  it('súlyozott átlag ×10; a finanszírozás nem számít bele', () => {
    const a = scoreOf(crit({ jatekelmeny: [8, 'becsles'], piac: [6, 'becsles'], jatekosadatok: [9, 'teny'], finanszirozas: [0, 'allitas'] }));
    const b = scoreOf(crit({ jatekelmeny: [8, 'becsles'], piac: [6, 'becsles'], jatekosadatok: [9, 'teny'], finanszirozas: [10, 'allitas'] }));
    expect(a.score).toBe(b.score);
    expect(a.score).toBe(Math.round(((1.2 * 8 + 1.2 * 6 + 1.2 * 9) / 3.6) * 10));
  });
  it('kevés adat → alacsony bizonyosság; sok tény → magas', () => {
    expect(scoreOf(crit({ jatekelmeny: [9, 'becsles'] })).certainty).toBe('alacsony');
    const all = Object.fromEntries(CRITERIA.map((k) => [k, [7, 'teny']])) as never;
    expect(scoreOf(crit(all)).certainty).toBe('magas');
  });
});

describe('utóellenőrzés (nulla hallucináció)', () => {
  it('store-adat nélkül nincs TÉNY; a levelekben nem szereplő szám eltűnik; hiányzó szempont pótolva', () => {
    const v = validate(base({
      criteria: [{ key: 'jatekosadatok', score: 9, basis: 'teny', note: '' }, { key: 'jatekosadatok', score: 1, basis: 'becsles', note: 'dupla' }],
      metrics: [
        { label: 'Wishlist', value: '50 000', kind: 'allitas', source: 'email' },          // nincs a levélben → kiesik
        { label: 'Wishlist', value: '12 000', kind: 'teny', source: 'steam' },             // a levélben van, store nincs → ÁLLÍTÁS
        { label: 'Steam', value: '92% · 1 240', kind: 'teny', source: 'steam' },
      ],
    }), '', 'We have 12,000 wishlists and a demo.');
    expect(v.criteria).toHaveLength(11);
    expect(v.criteria.find((c) => c.key === 'jatekosadatok')).toMatchObject({ score: 9, basis: 'allitas' });
    expect(v.metrics).toEqual([{ label: 'Wishlist', value: '12 000', kind: 'allitas', source: 'email' }]);
  });
  it('store-adattal a benne szereplő szám TÉNY marad', () => {
    const v = validate(base({ metrics: [{ label: 'Steam', value: '92% · 1 240 értékelés', kind: 'teny', source: 'steam' }] }), 'reviews=1240; positivePct=92', '');
    expect(v.metrics[0].kind).toBe('teny');
  });
});

let userId = '';
beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  userId = (await q1<{ id: string }>(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`))!.id;
  setMarketGapForTests(0);
  setMarketFetchForTests((async (u: string) => {
    if (u.includes('/api/appdetails?appids=1079800')) return new Response(JSON.stringify({ 1079800: { success: true, data: { name: 'Pistol Whip', price_overview: { final_formatted: '$24.99' }, release_date: { date: '7 Nov, 2019' }, genres: [{ description: 'Action' }], categories: [{ description: 'VR Only' }], header_image: 'https://shared.akamai.steamstatic.com/h.jpg', screenshots: [{ path_full: 'https://shared.akamai.steamstatic.com/s1.jpg' }], short_description: 'Rhythm shooter.' } } }));
    if (u.includes('/appreviews/1079800')) return new Response(JSON.stringify({ success: 1, query_summary: { total_reviews: 10000, total_positive: 9400 } }));
    return new Response('', { status: 404 });
  }) as unknown as typeof fetch);
});
afterEach(() => { setAIProviderForTests(null); setAnthropicFetchForTests(null); setMarketFetchForTests(null); delete process.env.ANTHROPIC_API_KEY; });
afterAll(closePool);

async function pitch() {
  await q(`INSERT INTO demo_mailbox (provider_message_id, provider_thread_id, direction, from_addr, from_name, to_addrs, cc_addrs, subject, body_text, attachments, headers, sent_at)
           VALUES ('ev-1', 't-ev', 'in', 'dev@whip.example', 'Dev', '{info@arctavia.games}', '{}', 'Pitch: our VR rhythm shooter', 'Hi, our VR game is live: https://store.steampowered.com/app/1079800/ – demo build here: https://files.example/demo-build.zip. Interested in publishing support?', '[]', '{}', now())`);
  await syncInbox();
  const id = (await q1<{ id: string }>(`SELECT id FROM mail_threads WHERE subject LIKE 'Pitch: our VR rhythm%'`))!.id;
  await checkThread(id);
  return id;
}

describe('értékelés a gyakorlatban', () => {
  it('pitch: pontszám, kép a Steamről, kiemelt kártya; új adat nélkül nem értékel újra', async () => {
    const id = await pitch();
    expect(await evaluatePending(5)).toBeGreaterThan(0);
    const e = await q1<{ score: number; certainty: string; data: { images: { header: string; screenshot: string }; metrics: { kind: string }[] } }>(`SELECT score, certainty, data FROM game_evaluations WHERE thread_id = $1`, [id]);
    expect(e!.score).toBeGreaterThan(0);
    expect(e!.data.images.screenshot).toBe('https://shared.akamai.steamstatic.com/s1.jpg');
    expect(e!.data.metrics[0].kind).toBe('teny');
    expect((await featured()).map((f) => f.thread_id)).toContain(id);
    // a Ma oldal kiemelt sávja a Publisher Score-ból jön (tests/featured.test.ts), nem ebből a régi értékelésből
    expect(await evaluateThread(id)).toBeNull();                  // ugyanarra az alapra nem fut újra
  });
  it('az AI kitalált számát kiszűri, a forrás nélküli TÉNY-t visszaminősíti', async () => {
    const id = await pitch();
    process.env.ANTHROPIC_API_KEY = 'teszt';
    setAIProviderForTests(new AnthropicAI('teszt'));
    let sent = '';
    setAnthropicFetchForTests((async (_u: string, init: { body: string }) => {
      sent = init.body;
      return new Response(JSON.stringify({ stop_reason: 'end_turn', usage: {}, content: [{ type: 'text', text: JSON.stringify(base({
        gameName: 'Pistol Whip', criteria: crit({ jatekosadatok: [9, 'teny'], keszultseg: [8, 'teny'], jatekelmeny: [7, 'becsles'], illeszkedes: [9, 'becsles'] }),
        metrics: [{ label: 'Steam', value: '94% · 10 000', kind: 'teny', source: 'steam' }, { label: 'Eladás', value: '250 000 példány', kind: 'allitas', source: 'email' }],
      })) }] }));
    }) as unknown as typeof fetch);
    const e = (await evaluateThread(id, true))!;
    expect(sent).toContain('positivePct=94');
    expect(sent).toContain('Arctavia currently does not provide funding');
    expect(e.metrics.map((m) => m.label)).toEqual(['Steam']);
    expect(e.criteria).toHaveLength(11);
    expect(e.score).toBe(Math.round(((1.2 * 9 + 1.0 * 8 + 1.2 * 7 + 1.0 * 9) / 4.4) * 10));
  });
  it('van Steam-oldal, de 0 értékelés (positivePct=n/a): nem lesz NaN, elmenti, és a többi levelezés is sorra kerül (Dani 2026-12-28: „háttérfolyamat gond”)', async () => {
    const id = await pitch();
    await q(`UPDATE mail_threads SET last_message_at = now() + interval '1 minute', store_check = $2 WHERE id = $1`, [id, JSON.stringify({ key: 'k', at: new Date().toISOString(), verdict: 'bizonytalan', reason: '', similar: [],
      items: [{ store: 'Steam', url: 'https://store.steampowered.com/app/999001/', steam: { appId: 999001, name: 'Kitalált Játék', price: null, comingSoon: true, releaseDate: null, genres: [], vr: false,
        reviews: { total: 0, positive: 0, negative: 0, pct: null, desc: null, scope: '' } } }] })]);
    expect(await evaluatePending(3)).toBeGreaterThan(0);
    const e = await q1<{ score: number | null; data: { criteria: { key: string; score: number | null; basis: string }[] } }>(`SELECT score, data FROM game_evaluations WHERE thread_id = $1`, [id]);
    expect(Number.isInteger(e!.score)).toBe(true);
    expect(e!.data.criteria.find((c) => c.key === 'jatekosadatok')).toMatchObject({ score: null, basis: 'nincs_adat' });
    expect(JSON.stringify(e!.data)).not.toContain('NaN');
  });
  it('nem szám pontszám sosem jut a mentésig', () => {
    const c = crit({ jatekelmeny: [8, 'becsles'], piac: [Number.NaN, 'teny'], keszultseg: [6, 'teny'], csapat: [6, 'teny'] });
    expect(scoreOf(c).score).toBe(Math.round(((1.2 * 8 + 6 + 0.8 * 6) / 3) * 10));
    expect(validate(base({ criteria: c }), 'store', '').criteria.find((x) => x.key === 'piac')!.score).toBeNull();
  });
});
