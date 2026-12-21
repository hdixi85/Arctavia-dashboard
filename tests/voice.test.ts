import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { setAnthropicFetchForTests } from '@/lib/ai/anthropic';
import { setStop } from '@/lib/stops';
import { apiArea, apiDenied, pageArea } from '@/lib/permissions';
import { recentTurns, setVoiceSettings, VOICE_MODEL, voiceStatus, voiceTurn, VoiceError, type VoiceUser } from '@/lib/voice/agent';
import { sentences } from '@/app/(app)/hang/VoiceChat';
import { TOOLS } from '@/lib/mcp/tools';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/** Hangasszisztens „A”, 1. lépés (Dani 2026-12-20): az appban, csak olvas, külön kapcsoló + havi keret, a külső AI módtól független. */
let dani: VoiceUser, mark: VoiceUser;
type Sent = { url: string; headers: Record<string, string>; body: Record<string, unknown> };
let sent: Sent[] = [];
const reply = (status: number, j: unknown) => new Response(JSON.stringify(j), { status, headers: { 'content-type': 'application/json' } });
/** Sorban ezeket a válaszokat adja az „API”. */
function fakeApi(...answers: (() => Response)[]) {
  let i = 0;
  setAnthropicFetchForTests((async (url: string, init: RequestInit) => {
    sent.push({ url: String(url), headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)) });
    const a = answers[Math.min(i++, answers.length - 1)];
    return a();
  }) as unknown as typeof fetch);
}
const text = (t: string) => () => reply(200, { content: [{ type: 'text', text: t }], stop_reason: 'end_turn', usage: { input_tokens: 1000, output_tokens: 50 } });
const THINK = { type: 'thinking', thinking: '', signature: 'sig-123' };
const toolUse = (name: string, input: Record<string, unknown> = {}) => () => reply(200, {
  content: [THINK, { type: 'tool_use', id: 'tu_1', name, input }], stop_reason: 'tool_use', usage: { input_tokens: 2000, output_tokens: 80 } });

beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  const u = async (email: string) => (await q1<{ id: string; name: string; role: VoiceUser['role'] }>(`SELECT id, name, role FROM users WHERE email = $1`, [email]))!;
  dani = await u('dani@arctavia.games');
  mark = await u('mark.ablonczy@arctavia.games');
  sent = [];
  process.env.ANTHROPIC_API_KEY = 'test-kulcs';
});
afterEach(() => { setAnthropicFetchForTests(null); delete process.env.ANTHROPIC_API_KEY; });
afterAll(closePool);

const code = async (p: Promise<unknown>) => { try { await p; return 'ok'; } catch (e) { return e instanceof VoiceError ? e.code : String(e); } };

describe('Hangasszisztens – kapu', () => {
  it('alapból KI; csak Admin és Csapattag; kulcs nélkül érthető hiba; hívás nélkül áll meg', async () => {
    fakeApi(text('x'));
    expect((await voiceStatus()).on).toBe(false);
    expect(await code(voiceTurn(dani, 'Mi van ma?'))).toBe('OFF');
    await setVoiceSettings({ on: true }, dani.id);
    expect(await code(voiceTurn({ ...dani, role: 'olvaso' }, 'Mi van ma?'))).toBe('ROLE');
    expect(await code(voiceTurn({ ...dani, role: 'kozremukodo' }, 'Mi van ma?'))).toBe('ROLE');
    delete process.env.ANTHROPIC_API_KEY;
    expect(await code(voiceTurn(dani, 'Mi van ma?'))).toBe('NO_KEY');
    expect(sent.length).toBe(0);
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'voice_enabled'`))!.n).toBe(1);
  });

  it('külső AI módban is működik (a levélfeldolgozás marad a chatnél), Csapattag is kérdezhet', async () => {
    expect((await q1<{ value: unknown }>(`SELECT value FROM app_settings WHERE key = 'ai.mode'`))?.value ?? 'kulso').toBe('kulso');
    await setVoiceSettings({ on: true }, dani.id);
    fakeApi(text('Szia Márk.'));
    const r = await voiceTurn(mark, 'Szia');
    expect(r.reply).toBe('Szia Márk.');
    expect(r.error).toBeUndefined();
  });

  it('vészleállítás (költés) és AI-szünet megállít – API-hívás nélkül', async () => {
    await setVoiceSettings({ on: true }, dani.id);
    fakeApi(text('x'));
    await setStop('spend', true, dani, 'teszt');
    expect(await code(voiceTurn(dani, 'Mi van ma?'))).toBe('PAUSED');
    await setStop('spend', false, dani);
    await q(`INSERT INTO app_settings (key, value) VALUES ('ai.paused_until', $1)`, [JSON.stringify(new Date(Date.now() + 600_000).toISOString())]);
    expect(await code(voiceTurn(dani, 'Mi van ma?'))).toBe('PAUSED');
    expect(sent.length).toBe(0);
  });

  it('saját havi keret: csak a hangasszisztens költése számít; elérve nem hív', async () => {
    await setVoiceSettings({ on: true, cap: 5 }, dani.id);
    // más célú költés (pl. régi API-mód) nem számít bele
    await q(`INSERT INTO ai_calls (provider, model, purpose, ok, input_tokens, output_tokens) VALUES ('anthropic', 'claude-sonnet-5-5', 'triage', true, 10000000, 0)`);
    fakeApi(text('Rendben.'));
    expect((await voiceTurn(dani, 'Szia')).reply).toBe('Rendben.');
    // 2 000 000 bemenő token × 2 USD = 4 USD + az előző hívás → még alatta; +1 000 000 → 6 USD > 5
    await q(`INSERT INTO ai_calls (provider, model, purpose, ok, input_tokens, output_tokens) VALUES ('anthropic', $1, 'hang', true, 3000000, 0)`, [VOICE_MODEL]);
    expect((await voiceStatus()).spent).toBeGreaterThan(5);
    const n = sent.length;
    expect(await code(voiceTurn(dani, 'Szia'))).toBe('BUDGET');
    expect(sent.length).toBe(n);
  });
});

describe('Hangasszisztens – beszélgetés', () => {
  beforeEach(async () => { await setVoiceSettings({ on: true }, dani.id); });

  it('eszközhívás: a 7 csak olvasó eszköz is; a gondolkodás-blokk változatlanul visszamegy; napló purpose = hang', async () => {
    fakeApi(toolUse('mai_attekintes'), text('Ma **3** levél vár válaszra.'));
    const r = await voiceTurn(dani, 'Mi van ma?');
    expect(r.reply).toBe('Ma 3 levél vár válaszra.');           // a felolvasáshoz a jelölés kikerül
    expect(r.tools).toEqual(['mai_attekintes']);
    expect(sent.length).toBe(2);
    const b0 = sent[0].body;
    expect(b0.model).toBe(VOICE_MODEL);
    // a 7 csak olvasó eszköz mind megvan (adminnak mellette a javaslat-eszközök és a megjegyzés – lásd voice-actions.test.ts)
    expect((b0.tools as { name: string }[]).map((t) => t.name)).toEqual(expect.arrayContaining(TOOLS.map((t) => t.name)));
    expect(String(b0.system)).toContain('CSAK akkor hajtja végre');
    expect(sent[0].headers['x-api-key']).toBe('test-kulcs');
    const msgs = sent[1].body.messages as { role: string; content: unknown }[];
    expect(msgs[1]).toEqual({ role: 'assistant', content: [THINK, { type: 'tool_use', id: 'tu_1', name: 'mai_attekintes', input: {} }] });
    const tr = (msgs[2].content as { type: string; tool_use_id: string; content: string }[])[0];
    expect(tr.type).toBe('tool_result');
    expect(tr.tool_use_id).toBe('tu_1');
    expect(JSON.parse(tr.content).szamok).toBeTruthy();
    const calls = await q<{ purpose: string; ok: boolean }>(`SELECT purpose, ok FROM ai_calls ORDER BY id`);
    expect(calls).toEqual([{ purpose: 'hang', ok: true }, { purpose: 'hang', ok: true }]);
    const turns = await q<{ role: string; text: string; tools: string[] }>(`SELECT role, text, tools FROM voice_turns ORDER BY id`);
    expect(turns).toEqual([{ role: 'user', text: 'Mi van ma?', tools: [] }, { role: 'assistant', text: 'Ma 3 levél vár válaszra.', tools: ['mai_attekintes'] }]);
  });

  it('a következő kérdés látja az előzményt (oda-vissza beszélgetés); „új beszélgetés” tiszta lappal indul', async () => {
    fakeApi(text('Két játék vár.'), text('Az első a Hansan.'), text('Szia!'));
    const a = await voiceTurn(dani, 'Hány játék vár?');
    await voiceTurn(dani, 'És melyik az első?', { conversationId: a.conversationId });
    expect(sent[1].body.messages).toEqual([
      { role: 'user', content: 'Hány játék vár?' }, { role: 'assistant', content: 'Két játék vár.' }, { role: 'user', content: 'És melyik az első?' }]);
    const c = await voiceTurn(dani, 'Szia', { newConversation: true });
    expect(c.conversationId).not.toBe(a.conversationId);
    expect(sent[2].body.messages).toEqual([{ role: 'user', content: 'Szia' }]);
  });

  it('más beszélgetését senki nem folytathatja és nem látja', async () => {
    fakeApi(text('Titkos válasz.'), text('Szia Márk.'));
    const a = await voiceTurn(dani, 'Mi van a Hansannal?');
    const m = await voiceTurn(mark, 'Szia', { conversationId: a.conversationId });
    expect(m.conversationId).not.toBe(a.conversationId);
    expect(sent[1].body.messages).toEqual([{ role: 'user', content: 'Szia' }]);
    expect((await recentTurns(mark.id)).turns.map((t) => t.text)).toEqual(['Szia', 'Szia Márk.']);
    expect((await recentTurns(dani.id)).turns.map((t) => t.text)).toEqual(['Mi van a Hansannal?', 'Titkos válasz.']);
  });

  it('elfogyott kredit: kimondható hibaüzenet, AI-szünet, a hiba naplózva, a következő kérdés nem hívja az API-t', async () => {
    fakeApi(() => reply(400, { error: { message: 'Your credit balance is too low to access the Anthropic API.' } }));
    const r = await voiceTurn(dani, 'Mi van ma?');
    expect(r.error).toBe('HTTP');
    expect(r.reply).toContain('Elfogyott az Anthropic-kredit');
    expect((await q1<{ value: string }>(`SELECT value FROM app_settings WHERE key = 'ai.paused_until'`))?.value).toBeTruthy();
    expect((await q1<{ error: string }>(`SELECT error FROM voice_turns WHERE role = 'assistant'`))?.error).toContain('credit balance is too low');   // a technikai ok a naplóban
    expect((await q1<{ ok: boolean; purpose: string }>(`SELECT ok, purpose FROM ai_calls`))).toEqual({ ok: false, purpose: 'hang' });
    const n = sent.length;
    expect(await code(voiceTurn(dani, 'Mi van ma?'))).toBe('PAUSED');
    expect(sent.length).toBe(n);
  });

  it('a hibás körök nem kerülnek vissza előzményként', async () => {
    fakeApi(() => reply(500, { error: { message: 'overloaded' } }), text('Most megy.'));
    const a = await voiceTurn(dani, 'Első kérdés');
    expect(a.error).toBe('HTTP');
    await voiceTurn(dani, 'Második kérdés', { conversationId: a.conversationId });
    expect(sent[1].body.messages).toEqual([{ role: 'user', content: 'Első kérdés\nMásodik kérdés' }]);
  });

  it('játékkulcs nem kerül a naplóba és nem megy ki az eszköz-eredményben', async () => {
    fakeApi(text('Rendben.'));
    await voiceTurn(dani, 'Steam key for your team: LDR7K-9QX2M-4TZ8P');
    const t = await q1<{ text: string }>(`SELECT text FROM voice_turns WHERE role = 'user'`);
    expect(t!.text).not.toContain('LDR7K-9QX2M-4TZ8P');
  });

  it('végtelen eszközhívás ellen: legfeljebb 6 kör, utána kimondható válasz', async () => {
    fakeApi(toolUse('feladatok'));
    const r = await voiceTurn(dani, 'Feladatok?');
    expect(sent.length).toBe(6);
    expect(r.reply).toContain('szűkebben');
  });

  it('ismeretlen eszköz: hibás eredmény, nem omlik össze', async () => {
    fakeApi(toolUse('level_kuldese', { id: 'x' }), text('Ezt most nem tudom megcsinálni.'));
    const r = await voiceTurn(dani, 'Küldd el a választ');
    const tr = ((sent[1].body.messages as { content: unknown }[])[2].content as { is_error?: boolean; content: string }[])[0];
    expect(tr.is_error).toBe(true);
    expect(r.reply).toBe('Ezt most nem tudom megcsinálni.');
  });
});

describe('Hangasszisztens – hozzáférés', () => {
  it('oldal és API: a levelezéshez kötött (Admin, Csapattag); a beállítás csak admin', () => {
    expect(pageArea('/hang')).toBe('levelek');
    expect(apiArea('/api/voice')).toBe('levelek');
    expect(apiDenied({ role: 'kozremukodo' }, 'POST', '/api/voice')).not.toBeNull();
    expect(apiDenied({ role: 'olvaso', tabs: ['jatekok'] }, 'GET', '/api/voice')).not.toBeNull();
    expect(apiDenied({ role: 'csapattag' }, 'POST', '/api/voice')).toBeNull();
    expect(apiDenied({ role: 'csapattag' }, 'PUT', '/api/settings/voice')).not.toBeNull();
    expect(apiDenied({ role: 'admin' }, 'PUT', '/api/settings/voice')).toBeNull();
  });
});

describe('Hangasszisztens – hibakeresés és felolvasás (Dani 2026-12-21: „egy szia után hibára futott”, „a hang akadozik”)', () => {
  beforeEach(async () => { await setVoiceSettings({ on: true }, dani.id); });

  it('az API hibaüzenete az adminnak látszik (Beállítások: utolsó hiba), a felhasználó kimondható mondatot hall', async () => {
    fakeApi(() => reply(400, { error: { message: 'tools.3.input_schema: valami nem jó' } }));
    const r = await voiceTurn(dani, 'Szia');
    expect(r.reply).toContain('Most nem érem el a Claude-ot');
    const s = await voiceStatus();
    expect(s.lastError?.error).toContain('Anthropic API 400: tools.3.input_schema: valami nem jó');
  });

  it('ha az API nem fogadja el a fallbacks mezőt: egyszer újra nélküle, és a válasz megjön', async () => {
    fakeApi(() => reply(400, { error: { message: 'fallbacks: Extra inputs are not permitted' } }), text('Szia, Dani!'));
    const r = await voiceTurn(dani, 'Szia');
    expect(r.reply).toBe('Szia, Dani!');
    expect(sent[0].body.fallbacks).toBe('default');
    expect(sent[1].body.fallbacks).toBeUndefined();
    expect(sent[1].headers['anthropic-beta']).toBeUndefined();
  });

  it('felolvasás mondatonként; a nagyon rövid mondatok összevonva', () => {
    expect(sentences('Szia! Ma három levél vár válaszra. Az első a Rustwood, a második a Hansan. Mehet?'))
      .toEqual(['Szia! Ma három levél vár válaszra.', 'Az első a Rustwood, a második a Hansan. Mehet?']);
    expect(sentences('Egy mondat')).toEqual(['Egy mondat']);
  });
});
