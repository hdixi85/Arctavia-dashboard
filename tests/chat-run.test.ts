import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { setAiMode, setAIProviderForTests } from '@/lib/ai';
import { chatRunText, chatWork, maybeStartChatRun } from '@/lib/chat-run';
import { setStop } from '@/lib/stops';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/** Kézi frissítés → a Claude ütemezett feladat azonnali indítása (2026-12-15). A token soha nem kerülhet naplóba vagy válaszba. */
const URL_OK = 'https://api.anthropic.com/v1/claude_code/routines/trig_01ABCdef/fire';
const TOKEN = 'sk-ant-oat01-TESZT-titok-0123456789';
let uid = '';
const calls: { url: string; init: RequestInit }[] = [];
const fake = (status: number): typeof fetch => (async (url: string, init: RequestInit) => { calls.push({ url, init }); return new Response('{}', { status }); }) as unknown as typeof fetch;

beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  uid = (await q1<{ id: string }>(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`))!.id;
  setAIProviderForTests(null);
  await setAiMode('kulso');
  // legyen mit feldolgozni: egy válaszra váró szál tervezet nélkül, „AI-feldolgozásra vár”
  await q(`UPDATE drafts SET status = 'elvetve' WHERE thread_id = (SELECT id FROM mail_threads WHERE subject LIKE 'New game pitch – Rustwood%')`);
  await q(`UPDATE mail_threads SET state = 'valaszra_var', category = 'normal', ai_pending_at = now(), ai_pending_reason = 'ai_kell' WHERE subject LIKE 'New game pitch – Rustwood%'`);
  process.env.CLAUDE_ROUTINE_FIRE_URL = URL_OK;
  process.env.CLAUDE_ROUTINE_TOKEN = TOKEN;
  calls.length = 0;
}, 30000);
afterEach(async () => {
  delete process.env.CLAUDE_ROUTINE_FIRE_URL; delete process.env.CLAUDE_ROUTINE_TOKEN;
  await setAiMode('api').catch(() => {}); setAIProviderForTests(null);
});
afterAll(closePool);

const auditText = async () => JSON.stringify(await q(`SELECT action, details FROM audit_log WHERE action LIKE 'chat_run%'`));

describe('Kézi frissítés: a Claude azonnali indítása', () => {
  it('beállítva, külső módban, van teendő → egyszer indít a hivatalos címre a tokennel; 10 percen belül nem indít újra', async () => {
    expect(await chatWork()).toBeGreaterThan(0);
    const r = await maybeStartChatRun(uid, fake(200));
    expect(r.status).toBe('inditva');
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(URL_OK);
    const h = calls[0].init.headers as Record<string, string>;
    expect(h.Authorization).toBe(`Bearer ${TOKEN}`);
    expect(h['anthropic-version']).toBe('2023-06-01');
    expect(calls[0].init.method).toBe('POST');
    const r2 = await maybeStartChatRun(uid, fake(200));
    expect(r2.status).toBe('nemreg');
    expect(calls).toHaveLength(1);
    expect(chatRunText(r2)).toMatch(/perc múlva/);
    expect(await auditText()).not.toContain(TOKEN);
    expect(JSON.stringify(r) + chatRunText(r)).not.toContain(TOKEN);
  });

  it('10 perc után újra indítható', async () => {
    await maybeStartChatRun(uid, fake(200));
    await q(`UPDATE app_settings SET value = to_jsonb((now() - interval '11 minutes')::text) WHERE key = 'chat_run.last'`);
    expect((await maybeStartChatRun(uid, fake(200))).status).toBe('inditva');
    expect(calls).toHaveLength(2);
  });

  it('„Frissítés most”: megnyitja a VR-játékok pontozási ablakát, más indítás nem; hibánál nem marad nyitva (Dani 2026-12-25)', async () => {
    const win = async () => (await q(`SELECT 1 FROM app_settings WHERE key = 'scout.manual_window'`)).length;
    await maybeStartChatRun(uid, fake(200));
    expect(await win()).toBe(0);                                   // más indítás (pl. fejlesztő-megkeresés) nem kér VR-pontozást
    await q(`DELETE FROM app_settings WHERE key = 'chat_run.last'`);
    expect((await maybeStartChatRun(uid, fake(401), { scout: true })).status).toBe('hiba');
    expect(await win()).toBe(0);
    expect((await maybeStartChatRun(uid, fake(200), { scout: true })).status).toBe('inditva');
    expect(await win()).toBe(1);
  });

  it('nincs beállítva / idegen cím → nem hív semmit (a token más címre nem mehet)', async () => {
    delete process.env.CLAUDE_ROUTINE_TOKEN;
    expect((await maybeStartChatRun(uid, fake(200))).status).toBe('nincs_beallitva');
    process.env.CLAUDE_ROUTINE_TOKEN = TOKEN;
    for (const bad of ['https://evil.example/v1/claude_code/routines/trig_1/fire', 'http://api.anthropic.com/v1/claude_code/routines/trig_1/fire',
      'https://api.anthropic.com/v1/claude_code/routines/trig_1/fire?x=https://evil.example', 'https://api.anthropic.com.evil.example/v1/claude_code/routines/trig_1/fire']) {
      process.env.CLAUDE_ROUTINE_FIRE_URL = bad;
      expect((await maybeStartChatRun(uid, fake(200))).status).toBe('nincs_beallitva');
    }
    expect(calls).toHaveLength(0);
  });

  it('API módban, vészleállítás alatt, vagy ha nincs teendő → nem indít', async () => {
    await setAiMode('api');
    expect((await maybeStartChatRun(uid, fake(200))).status).toBe('api_mod');
    await setAiMode('kulso');
    await setStop('workers', true, { id: uid, role: 'admin' }, 'teszt');
    expect((await maybeStartChatRun(uid, fake(200))).status).toBe('leallitva');
    await setStop('workers', false, { id: uid, role: 'admin' });
    await q(`UPDATE mail_threads SET state = 'nem_igenyel', ai_pending_at = NULL`);
    await q(`UPDATE drafts SET status = 'elvetve'`);
    expect(await chatWork()).toBe(0);
    expect((await maybeStartChatRun(uid, fake(200))).status).toBe('nincs_teendo');
    expect(calls).toHaveLength(0);
  });

  it('hibánál (401, 429, hálózat) magyar üzenet, a foglalás felszabadul (újra próbálható), a token nem kerül sehova', async () => {
    const r = await maybeStartChatRun(uid, fake(401));
    expect(r).toMatchObject({ status: 'hiba' });
    expect(chatRunText(r)).toMatch(/kulcsa nem érvényes/);
    expect((await maybeStartChatRun(uid, fake(429))).status).toBe('hiba');
    const net = (async () => { throw new Error(`boom ${TOKEN}`); }) as unknown as typeof fetch;
    const r3 = await maybeStartChatRun(uid, net);
    expect(r3.status).toBe('hiba');
    expect(JSON.stringify(r3)).not.toContain(TOKEN);
    expect((await maybeStartChatRun(uid, fake(200))).status).toBe('inditva');      // a hiba nem foglalta le a 10 percet
    expect(await auditText()).not.toContain(TOKEN);
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'chat_run_failed'`))!.n).toBe(3);
  });
});
