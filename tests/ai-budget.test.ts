import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { setAIProviderForTests } from '@/lib/ai';
import { setAnthropicFetchForTests } from '@/lib/ai/anthropic';
import { aiCostByPurpose, aiGate, aiHttpFailure, backoffActive, noteAiFailure, resetBudgetCacheForTests, resumeAi, setMonthlyBudget, withBackoff } from '@/lib/ai/budget';
import { linkThreadsPending } from '@/lib/games';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  resetBudgetCacheForTests();
});
afterEach(() => { setAnthropicFetchForTests(null); process.env.AI_PROVIDER = 'demo'; delete process.env.ANTHROPIC_API_KEY; setAIProviderForTests(null); });
afterAll(closePool);

describe('AI-költségvédelem', () => {
  it('havi keret: a háttérfeladat 100%-nál, a kézzel indított 120%-nál áll meg; költés feladatonként', async () => {
    await setMonthlyBudget(10);
    await q(`INSERT INTO ai_calls (provider, model, purpose, ok, input_tokens, output_tokens) VALUES ('anthropic','claude-sonnet-5-5','triage',true,5000000,100000)`); // 10 + 1 = 11 USD
    resetBudgetCacheForTests();
    const bg = await aiGate('triage');
    expect(bg).toMatchObject({ ok: false, code: 'BUDGET' });
    expect(await aiGate('van_uj')).toEqual({ ok: true });          // 11 < 12
    expect((await aiCostByPurpose())[0]).toMatchObject({ purpose: 'triage', calls: 1, usd: 11 });
  });

  it('vészfék: elfogyott kredit után 30 perc szünet, egyszeri értesítés az adminnak, kézzel újraindítható', async () => {
    await aiHttpFailure(400, 'Your credit balance is too low to access the Anthropic API.');
    await aiHttpFailure(400, 'Your credit balance is too low to access the Anthropic API.');
    expect(await aiGate('triage')).toMatchObject({ ok: false, code: 'PAUSED' });
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM notifications WHERE title = 'Az AI szünetel'`))!.n).toBe(1);
    await aiHttpFailure(500, 'overloaded');                           // átmeneti hiba nem kapcsolja be a féket újra
    await resumeAi();
    expect(await aiGate('triage')).toEqual({ ok: true });
  });

  it('tételenkénti visszalépés: hiba után kimarad, siker után törlődik', async () => {
    await withBackoff('x:1', async () => { noteAiFailure(); return null; });
    expect(await backoffActive('x:1')).toBe(true);
    expect(await withBackoff('x:1', async () => 'nem fut')).toBeUndefined();
    await q(`UPDATE ai_backoff SET retry_at = now() - interval '1 minute' WHERE key = 'x:1'`);
    expect(await withBackoff('x:1', async () => 'ok')).toBe('ok');
    expect(await backoffActive('x:1')).toBe(false);
  });

  it('regresszió: elfogyott kreditnél nem ostromolja az API-t (1 hívás, utána szünet; a hibás tételek nem jönnek vissza percenként)', async () => {
    process.env.AI_PROVIDER = 'anthropic'; process.env.ANTHROPIC_API_KEY = 'test'; setAIProviderForTests(null);
    await q(`UPDATE mail_threads SET game_checked_message_id = NULL, game_id = NULL`);
    let calls = 0;
    setAnthropicFetchForTests((async () => { calls++; return new Response(JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: 'Your credit balance is too low to access the Anthropic API.' } }), { status: 400 }); }) as typeof fetch);
    await linkThreadsPending(10);
    expect(calls).toBe(1);
    await resumeAi();                                                  // a szünet lejárt / feltöltötték – a már hibás tételek mégsem jönnek vissza azonnal
    await linkThreadsPending(10);
    const backed = (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM ai_backoff`))!.n;
    expect(backed).toBeGreaterThan(0);
    expect(calls).toBeLessThanOrEqual(2);
  });
});
