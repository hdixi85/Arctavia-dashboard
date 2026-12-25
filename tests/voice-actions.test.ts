import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { setAnthropicFetchForTests } from '@/lib/ai/anthropic';
import { resetSendAsCache } from '@/lib/send';
import { setStop } from '@/lib/stops';
import { setVoiceSettings, voiceTurn, type VoiceUser } from '@/lib/voice/agent';
import { cancelWaiting, classifyReply, confirmPending, forget, memories, pendingFor, propose, voiceSendTick, waitingSends } from '@/lib/voice/actions';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/** Hangasszisztens 2–3. lépés (Dani 2026-12-20): szóbeli végrehajtás csak adminnak, felolvasás + „igen” (a szerver dönti el), levél 10 perc múlva; emlékek. */
let dani: VoiceUser, mark: VoiceUser;
type Sent = { body: Record<string, unknown> };
let sent: Sent[] = [];
const reply = (status: number, j: unknown) => new Response(JSON.stringify(j), { status, headers: { 'content-type': 'application/json' } });
function fakeApi(...answers: (() => Response)[]) {
  let i = 0;
  setAnthropicFetchForTests((async (_url: string, init: RequestInit) => {
    sent.push({ body: JSON.parse(String(init.body)) });
    return answers[Math.min(i++, answers.length - 1)]();
  }) as unknown as typeof fetch);
}
const text = (t: string) => () => reply(200, { content: [{ type: 'text', text: t }], stop_reason: 'end_turn', usage: { input_tokens: 100, output_tokens: 10 } });
const toolUse = (name: string, input: Record<string, unknown>) => () => reply(200, {
  content: [{ type: 'tool_use', id: 'tu_1', name, input }], stop_reason: 'tool_use', usage: { input_tokens: 100, output_tokens: 10 } });
async function thread(subj: string) {
  return (await q1<{ id: string; draft: string; version: number; body: string }>(`SELECT t.id, d.id AS draft, d.version, d.body FROM mail_threads t JOIN drafts d ON d.thread_id = t.id AND d.status = 'aktiv' WHERE t.subject ILIKE $1`, [`%${subj}%`]))!;
}
const outCount = async () => Number((await q1<{ n: string }>(`SELECT count(*) AS n FROM demo_mailbox WHERE direction = 'out' AND provider_message_id LIKE 'demo-out-%'`))!.n);
const action = async (id: string) => (await q1<{ status: string; result: string | null; confirm_text: string | null; execute_at: string | null; payload: Record<string, unknown> }>(`SELECT status, result, confirm_text, execute_at, payload FROM voice_actions WHERE id = $1`, [id]))!;

beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  resetSendAsCache();
  const u = async (email: string) => (await q1<{ id: string; name: string; role: VoiceUser['role'] }>(`SELECT id, name, role FROM users WHERE email = $1`, [email]))!;
  dani = await u('dani@arctavia.games');
  mark = await u('mark.ablonczy@arctavia.games');
  sent = [];
  process.env.ANTHROPIC_API_KEY = 'test-kulcs';
  await setVoiceSettings({ on: true }, dani.id);
});
afterEach(() => { setAnthropicFetchForTests(null); delete process.env.ANTHROPIC_API_KEY; });
afterAll(closePool);

describe('„Igen” felismerése (a szerver dönti el)', () => {
  it('rövid igenlés = igen; tagadás = nem; feltétel / hosszú mondat = nem hajtja végre', () => {
    for (const t of ['Igen', 'igen, mehet', 'Mehet.', 'Oké, küldd', 'Rendben', 'jóváhagyom', 'Igen, csináld!']) expect(classifyReply(t)).toBe('igen');
    for (const t of ['Nem', 'Ne küldd el', 'mégse', 'Várj', 'Állítsd le', 'nem jó']) expect(classifyReply(t)).toBe('nem');
    for (const t of ['Igen, de írd át a végét', 'igen viszont rövidebben', 'Mi van ma?', '', 'igen igen igen igen igen igen igen', 'inkább holnap']) expect(classifyReply(t)).toBe('egyeb');
  });
});

describe('Levél elküldése szóban', () => {
  it('javaslat → a SZERVER felolvassa a címzettet és a teljes szöveget → „igen” (AI-hívás nélkül) → 10 perc várakozás → a szokásos úton megy ki, Márk CC-ben', async () => {
    const t = await thread('Rustwood');
    fakeApi(toolUse('javaslat_level_kuldes', { levelezes_id: t.id }), text('Ezt a modell mondaná – nem ez hangzik el.'));
    const r = await voiceTurn(dani, 'Küldd el a Rustwood válaszát');
    expect(r.action?.status).toBe('javasolt');
    expect(r.reply).toContain('Levél elküldése');
    expect(r.reply).toContain('theo@quietfox.example');
    expect(r.reply).toContain('mark.ablonczy@arctavia.games');            // Márk alapból CC
    expect(r.reply).toContain(t.body.slice(0, 40));                        // a teljes szöveg (eleje)
    expect(r.reply).toContain('Mehet?');
    expect(r.reply).not.toContain('Ezt a modell mondaná');
    expect(sent.length).toBe(1);                                            // a javaslat után nem kérdez újra a modelltől
    const out0 = await outCount();

    const c = await voiceTurn(dani, 'Igen, mehet', { conversationId: r.conversationId });
    expect(sent.length).toBe(1);                                            // a jóváhagyás nem hív AI-t
    expect(c.action).toEqual({ id: r.action!.id, status: 'jovahagyva' });
    expect(c.reply).toContain('10 perc múlva elküldöm');
    const a = await action(r.action!.id);
    expect(a.status).toBe('varakozik');
    expect(a.confirm_text).toBe('Igen, mehet');                             // Dani szavai szó szerint
    expect(new Date(a.execute_at!).getTime() - Date.now()).toBeGreaterThan(9 * 60_000);
    expect((await voiceSendTick()).sent).toBe(0);                           // még nem telt le a 10 perc
    expect(await outCount()).toBe(out0);

    await q(`UPDATE voice_actions SET execute_at = now() - interval '1 second' WHERE id = $1`, [r.action!.id]);
    expect(await voiceSendTick()).toEqual({ sent: 1, failed: 0 });
    expect(await outCount()).toBe(out0 + 1);
    const ap = await q1<{ approved_by: string; cc_addrs: string[] }>(`SELECT approved_by, cc_addrs FROM send_approvals WHERE draft_id = $1`, [t.draft]);
    expect(ap!.approved_by).toBe(dani.id);
    expect(ap!.cc_addrs).toContain('mark.ablonczy@arctavia.games');
    expect((await action(r.action!.id)).result).toBe('Elküldve.');
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND title = 'Elküldtem (hangasszisztens)'`, [dani.id]))!.n).toBe(1);
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM audit_log WHERE action IN ('voice_action_proposed', 'voice_action_confirmed', 'send_approved', 'send_succeeded')`))!.n).toBe(4);
    expect((await voiceSendTick()).sent).toBe(0);                           // kétszer nem megy ki
  });

  it('„nem” → elvetve, nem megy ki; a „de …” nem jóváhagyás: a modell kapja meg, és semmi nem hajtódik végre', async () => {
    const t = await thread('Rustwood');
    fakeApi(toolUse('javaslat_level_kuldes', { levelezes_id: t.id }), toolUse('javaslat_level_kuldes', { levelezes_id: t.id }), text('Rendben, mit írjak át?'));
    const r = await voiceTurn(dani, 'Küldd el');
    const n = await voiceTurn(dani, 'Nem', { conversationId: r.conversationId });
    expect(n.reply).toBe('Rendben, nem csinálom meg.');
    expect((await action(r.action!.id)).status).toBe('elvetve');
    const r2 = await voiceTurn(dani, 'Küldd el mégis', { conversationId: r.conversationId });
    const b = await voiceTurn(dani, 'Igen, de írd át a végét', { conversationId: r.conversationId });
    expect(b.reply).toBe('Rendben, mit írjak át?');
    expect((await action(r2.action!.id)).status).toBe('elvetve');
    expect(await waitingSends(dani.id)).toEqual([]);
  });

  it('csak a KÖVETKEZŐ mondat hagyhatja jóvá; 10 perc után lejár', async () => {
    const t = await thread('Rustwood');
    fakeApi(toolUse('javaslat_level_kuldes', { levelezes_id: t.id }), text('Három levél vár.'), text('Mire mondod, hogy igen?'));
    const r = await voiceTurn(dani, 'Küldd el');
    await q(`INSERT INTO voice_turns (conversation_id, role, text) VALUES ($1, 'user', 'közbeszólás')`, [r.conversationId]);   // pl. egy másik eszközről
    const late = await voiceTurn(dani, 'Igen', { conversationId: r.conversationId });
    expect(late.action).toBeUndefined();
    expect((await action(r.action!.id)).status).toBe('elvetve');
    // lejárat
    fakeApi(toolUse('javaslat_level_kuldes', { levelezes_id: t.id }), text('Mire?'));
    const r2 = await voiceTurn(dani, 'Küldd el', { conversationId: r.conversationId });
    await q(`UPDATE voice_actions SET created_at = now() - interval '11 minutes' WHERE id = $1`, [r2.action!.id]);
    const old = await voiceTurn(dani, 'Igen', { conversationId: r.conversationId });
    expect(old.action).toBeUndefined();
    expect((await action(r2.action!.id)).status).toBe('lejart');
    expect(await waitingSends(dani.id)).toEqual([]);
  });

  it('„állítsd le”: a várakozó levél nem megy ki (szóban azonnal, megerősítés nélkül)', async () => {
    const t = await thread('Rustwood');
    fakeApi(toolUse('javaslat_level_kuldes', { levelezes_id: t.id }), toolUse('kuldes_visszavonasa', {}), text('Leállítottam, nem megy ki.'));
    const r = await voiceTurn(dani, 'Küldd el');
    await voiceTurn(dani, 'igen', { conversationId: r.conversationId });
    expect((await waitingSends(dani.id)).length).toBe(1);
    const s = await voiceTurn(dani, 'Állítsd le a levelet', { conversationId: r.conversationId });
    expect(s.reply).toBe('Leállítottam, nem megy ki.');
    expect((await action(r.action!.id)).status).toBe('visszavonva');
    await q(`UPDATE voice_actions SET execute_at = now() - interval '1 minute'`);
    const out0 = await outCount();
    expect(await voiceSendTick()).toEqual({ sent: 0, failed: 0 });
    expect(await outCount()).toBe(out0);
    expect(await cancelWaiting(dani.id)).toBe(0);
  });

  it('átírt szöveggel: kitalált összeg nem mehet bele, Dani által mondott igen; a címzett nem változik', async () => {
    const t = await thread('Rustwood');
    const body = 'Hi Theo,\n\nThanks for the trailer. We can offer 5000 USD for the marketing push.\n\nBest regards,\nThe Arctavia Team';
    fakeApi(toolUse('javaslat_level_kuldes', { levelezes_id: t.id, uj_szoveg: body }), text('Ezt az összeget nem mondtad – mennyi legyen?'));
    const r = await voiceTurn(dani, 'Küldd el, és ajánlj marketinget');
    expect(r.action).toBeUndefined();
    expect(r.reply).toBe('Ezt az összeget nem mondtad – mennyi legyen?');
    const err = ((sent[1].body.messages as { content: unknown }[])[2].content as { content: string; is_error?: boolean }[])[0];
    expect(err.is_error).toBe(true);
    expect(err.content).toContain('5000 USD');
    // Dani mondta az összeget → mehet; jóváhagyás után a tervezet az új szöveggel, ugyanazokkal a címzettekkel
    fakeApi(toolUse('javaslat_level_kuldes', { levelezes_id: t.id, uj_szoveg: body }));
    const r2 = await voiceTurn(dani, 'Ajánlj neki 5000 USD-t a marketingre, és küldd el', { conversationId: r.conversationId });
    expect(r2.action?.status).toBe('javasolt');
    expect(r2.reply).toContain('Az átírt szöveg:');
    expect(r2.reply).toContain('5000 USD');
    const to0 = (await q1<{ to_addrs: string[] }>(`SELECT to_addrs FROM drafts WHERE id = $1`, [t.draft]))!.to_addrs;
    await voiceTurn(dani, 'igen', { conversationId: r.conversationId });
    const d = await q1<{ body: string; version: number; edited: boolean; to_addrs: string[] }>(`SELECT body, version, edited, to_addrs FROM drafts WHERE id = $1`, [t.draft]);
    expect(d).toEqual({ body, version: t.version + 1, edited: true, to_addrs: to0 });
    expect((await action(r2.action!.id)).payload.version).toBe(t.version + 1);
    await q(`UPDATE voice_actions SET execute_at = now() - interval '1 second'`);
    expect((await voiceSendTick()).sent).toBe(1);
  });

  it('kitöltetlen rész nem mehet; vészleállításnál nem áll sorba', async () => {
    const t = await thread('Rustwood');
    fakeApi(toolUse('javaslat_tervezet_atiras', { levelezes_id: t.id, uj_szoveg: 'Hi [name], see you on [date].' }), text('Kitöltetlen rész maradt.'));
    const r = await voiceTurn(dani, 'Írd át');
    expect(r.action).toBeUndefined();
    fakeApi(toolUse('javaslat_level_kuldes', { levelezes_id: t.id }));
    const r2 = await voiceTurn(dani, 'Küldd el', { conversationId: r.conversationId });
    await setStop('email', true, dani, 'teszt');
    const c = await voiceTurn(dani, 'igen', { conversationId: r.conversationId });
    expect(c.reply).toContain('vészleállítás');
    expect((await action(r2.action!.id)).status).toBe('sikertelen');
    expect(await waitingSends(dani.id)).toEqual([]);
  });

  it('ha a 10 perc alatt új levél jön a levelezésbe, nem megy ki (értesítés az okkal)', async () => {
    const t = await thread('Rustwood');
    fakeApi(toolUse('javaslat_level_kuldes', { levelezes_id: t.id }));
    const r = await voiceTurn(dani, 'Küldd el');
    await voiceTurn(dani, 'igen', { conversationId: r.conversationId });
    const m = await q1<{ id: string }>(`INSERT INTO mail_messages (thread_id, provider_message_id, direction, from_addr, from_name, to_addrs, subject, body_text, sent_at)
      VALUES ($1, 'uj-level-1', 'in', 'theo@quietfox.example', 'Theo', ARRAY['info@arctavia.games'], 'Re', 'One more thing', now()) RETURNING id`, [t.id]);
    await q(`UPDATE mail_threads SET last_message_id = $2, last_inbound_id = $2, last_message_at = now() WHERE id = $1`, [t.id, m!.id]);
    await q(`UPDATE voice_actions SET execute_at = now() - interval '1 second'`);
    const out0 = await outCount();
    expect(await voiceSendTick()).toEqual({ sent: 0, failed: 1 });
    expect(await outCount()).toBe(out0);
    expect((await action(r.action!.id)).status).toBe('sikertelen');
    expect((await q1<{ body: string }>(`SELECT body FROM notifications WHERE user_id = $1 AND title = 'Nem ment ki (hangasszisztens)'`, [dani.id]))!.body).toContain('új levél');
  });
});

describe('Többi szóbeli művelet', () => {
  const run = async (tool: string, input: Record<string, unknown>, say = 'csináld') => {
    fakeApi(toolUse(tool, input));
    const r = await voiceTurn(dani, say, { newConversation: true });
    expect(r.action?.status).toBe('javasolt');
    const c = await voiceTurn(dani, 'igen', { conversationId: r.conversationId });
    return { r, c };
  };

  it('szabály: felolvasás után azonnal aktív közös szabály', async () => {
    const { r, c } = await run('javaslat_szabaly', { szabaly: 'Mostantól minden pitch-re kérjünk Steam-oldalt.', hatokor: 'első pitch' });
    expect(r.reply).toContain('Mostantól minden pitch-re kérjünk Steam-oldalt.');
    expect(c.reply).toContain('aktív');
    expect(await q1(`SELECT kind, status, scope, approved_by FROM reply_rules WHERE text = 'Mostantól minden pitch-re kérjünk Steam-oldalt.'`))
      .toEqual({ kind: 'vallalati', status: 'aktiv', scope: 'első pitch', approved_by: dani.id });
  });

  it('feladat Márknak határidővel (forrás: hang); ismeretlen felelős → hiba, nincs javaslat', async () => {
    await run('javaslat_feladat', { cim: 'Hívd fel a Rustwood fejlesztőjét', felelos: 'Márk', hatarido: '2026-12-23', prioritas: 'magas' });
    expect(await q1(`SELECT owner_id, source, priority, to_char(due_at AT TIME ZONE 'Europe/Budapest', 'YYYY-MM-DD') AS due FROM todos WHERE title = 'Hívd fel a Rustwood fejlesztőjét'`))
      .toEqual({ owner_id: mark.id, source: 'hang', priority: 'magas', due: '2026-12-23' });
    fakeApi(toolUse('javaslat_feladat', { cim: 'X', felelos: 'Zénó' }), text('Nincs Zénó nevű felhasználó.'));
    const r = await voiceTurn(dani, 'Adj feladatot Zénónak', { newConversation: true });
    expect(r.action).toBeUndefined();
  });

  it('jegyzet játékhoz; lezárás („nem igényel választ”); spam; döntés pontszám nélkül → kimondott hiba', async () => {
    const g = await q1<{ id: string; name: string }>(`INSERT INTO games (name, norm_name, origin, stage, aliases) VALUES ('Kitalált Hangjáték', 'kitalalt hangjatek', 'kezi', 'aktiv_egyuttmukodes', ARRAY['Kitalált Hangjáték']) RETURNING id, name`);
    await run('javaslat_jegyzet', { jatek: g!.name, szoveg: 'Márk szerint jó a demó.' });
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM game_events WHERE game_id = $1 AND kind = 'jegyzet' AND text LIKE 'Márk szerint jó a demó.%'`, [g!.id]))!.n).toBe(1);
    const t = await thread('Rustwood');
    await run('javaslat_lezaras', { levelezes_id: t.id, mod: 'nem_igenyel' });
    expect((await q1<{ state: string }>(`SELECT state FROM mail_threads WHERE id = $1`, [t.id]))!.state).not.toBe('valaszra_var');
    const s = await q1<{ id: string }>(`SELECT t.id FROM mail_threads t WHERE t.hidden_at IS NULL AND NOT t.internal AND t.id <> $1 ORDER BY t.last_message_at DESC LIMIT 1`, [t.id]);
    await run('javaslat_lezaras', { levelezes_id: s!.id, mod: 'spam' });
    expect(await q1(`SELECT spam_decided, state FROM mail_threads WHERE id = $1`, [s!.id])).toEqual({ spam_decided: 'spam', state: 'nem_igenyel' });
    const d = await q1<{ id: string }>(`SELECT t.id FROM mail_threads t WHERE t.hidden_at IS NULL AND NOT t.internal ORDER BY t.last_message_at DESC LIMIT 1`);
    const { r, c } = await run('javaslat_dontes', { levelezes_id: d!.id, dontes: 'nem_kell', indok: 'nem illik hozzánk' });
    expect(c.reply).toContain('Nem sikerült');
    expect((await action(r.action!.id)).status).toBe('sikertelen');
  });
});

describe('Csak admin hajthat végre', () => {
  it('a javaslattal egy ezredmásodpercbe eső korábbi mondat nem veti el a javaslatot; a későbbi igen', async () => {
    const uid = (await q1<{ id: string }>(`SELECT id FROM users WHERE role = 'admin' LIMIT 1`))!.id;
    const conv = (await q1<{ id: string }>(`INSERT INTO voice_conversations (user_id) VALUES ($1) RETURNING id`, [uid]))!.id;
    const turn = (us: number) => q(`INSERT INTO voice_turns (conversation_id, role, text, at) VALUES ($1, 'user', 'x', date_trunc('milliseconds', now()) + make_interval(secs => $2 / 1000000.0))`, [conv, us]);
    await turn(100);
    await q(`INSERT INTO voice_actions (conversation_id, user_id, kind, payload, readback, created_at) VALUES ($1, $2, 'szabaly', '{}', 'x', date_trunc('milliseconds', (SELECT at FROM voice_turns WHERE conversation_id = $1)) + interval '900 microseconds')`, [conv, uid]);
    expect(await pendingFor(conv)).not.toBeNull();
    await q(`INSERT INTO voice_turns (conversation_id, role, text, at) SELECT $1, 'user', 'más', created_at + interval '1 second' FROM voice_actions WHERE conversation_id = $1`, [conv]);
    expect(await pendingFor(conv)).toBeNull();
  });
  it('Csapattag nem kapja meg a javaslat-eszközöket, és a szerver sem enged neki javaslatot / jóváhagyást', async () => {
    fakeApi(text('Ezt az appban lehet.'));
    await voiceTurn(mark, 'Küldd el a Rustwood választ');
    const names = (sent[0].body.tools as { name: string }[]).map((t) => t.name);
    expect(names.some((n) => n.startsWith('javaslat_'))).toBe(false);
    expect(names).not.toContain('kuldes_visszavonasa');
    expect(names).toContain('megjegyzes');
    expect(String(sent[0].body.system)).toContain('MOST CSAK OLVASNI TUDSZ');
    fakeApi(toolUse('javaslat_level_kuldes', { levelezes_id: (await thread('Rustwood')).id }), text('Nem tudom.'));
    const r = await voiceTurn(mark, 'Küldd el');
    expect(r.action).toBeUndefined();
    const conv = (await q1<{ id: string }>(`INSERT INTO voice_conversations (user_id) VALUES ($1) RETURNING id`, [mark.id]))!.id;
    await expect(propose('javaslat_szabaly', { szabaly: 'Teszt szabály szövege' }, { userId: mark.id, userName: 'Márk', role: 'csapattag', conversationId: conv, utterances: [] })).rejects.toThrow('csak admin');
    // ha valahogy mégis lenne nyitott javaslat: csapattag „igen”-je nem hajtja végre
    const a = await q1<{ id: string }>(`INSERT INTO voice_actions (conversation_id, user_id, kind, payload, readback) VALUES ($1, $2, 'szabaly', '{"text":"Teszt szabály szövege","scope":""}', 'x') RETURNING id`, [conv, mark.id]);
    const p = await pendingFor(conv);
    expect(await confirmPending(p!, 'igen', { id: mark.id, role: 'csapattag' })).toContain('csak admin');
    expect((await action(a!.id)).status).toBe('elvetve');
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM reply_rules WHERE text = 'Teszt szabály szövege'`))!.n).toBe(0);
  });

  it('adminnak a rendszerutasítás a cselekvést írja le, és megkapja a javaslat-eszközöket', async () => {
    fakeApi(text('Szia.'));
    await voiceTurn(dani, 'Szia');
    const names = (sent[0].body.tools as { name: string }[]).map((t) => t.name);
    expect(names.filter((n) => n.startsWith('javaslat_')).length).toBe(7);
    expect(names).toContain('kuldes_visszavonasa');
    expect(String(sent[0].body.system)).toContain('CSAK akkor hajtja végre');
  });
});

describe('Tanulás: emlékek és az előző beszélgetés', () => {
  it('„jegyezd meg” → emlék; a következő beszélgetésben benne van; törölhető; más nem látja', async () => {
    fakeApi(toolUse('megjegyzes', { szoveg: 'Reggel röviden kéri az összefoglalót.' }), text('Megjegyeztem.'));
    const r = await voiceTurn(dani, 'Jegyezd meg, hogy reggel röviden kérem');
    expect(r.reply).toBe('Megjegyeztem.');
    const m = await memories(dani.id);
    expect(m.map((x) => x.text)).toEqual(['Reggel röviden kéri az összefoglalót.']);
    expect(await memories(mark.id)).toEqual([]);
    fakeApi(text('Jó reggelt.'));
    await voiceTurn(dani, 'Jó reggelt', { newConversation: true });
    const sys = String(sent[sent.length - 1].body.system);
    expect(sys).toContain('Reggel röviden kéri az összefoglalót.');
    expect(sys).toContain('Az előző beszélgetésetek vége');
    expect(sys).toContain('Jegyezd meg, hogy reggel röviden kérem');     // az előző beszélgetés vége összefüggésnek
    expect(await forget(mark.id, m[0].id)).toBe(false);                 // másét nem törölheti
    expect(await forget(dani.id, m[0].id)).toBe(true);
    expect(await memories(dani.id)).toEqual([]);
  });
});
