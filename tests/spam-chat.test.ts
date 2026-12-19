import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { setAiMode, setAIProviderForTests } from '@/lib/ai';
import { createIngestKey, ingestBriefing, pendingForChat } from '@/lib/ingest';
import { syncInbox } from '@/lib/inbox';
import { decideInboxSpam, inboxSpamSuggestions, ingestSpamFolder, openSpamCandidates, scanSpam, spamFolderForChat, spamFolderOpen } from '@/lib/spam';
import { notReadyCounts, readyDrafts } from '@/lib/overview';
import { autoWaiting } from '@/lib/autonomy';
import { GET as spamGET, POST as spamPOST } from '@/app/api/ingest/spam/route';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/**
 * Spam-ellenőrzés a chattel (Dani 2026-12-15: „a spam levelek leválogatása is fontos, hogy jól működjön”).
 * A chat csak javasol; elrejteni / áthelyezni ember dönt; a Gmailből semmi nem törlődik, levél nem megy ki.
 */
let uid = '';
let n = 0;
async function spamMail(th: string, from: string, subject: string, body: string, headers: Record<string, string> = {}) {
  const id = `spc-${n++}`;
  await q(`INSERT INTO demo_mailbox (provider_message_id, provider_thread_id, direction, from_addr, from_name, to_addrs, cc_addrs, subject, body_text, attachments, headers, sent_at, spam)
           VALUES ($1,$2,'in',$3,'X','{info@arctavia.games}','{}',$4,$5,'[]',$6, now(), true)`, [id, th, from, subject, body, JSON.stringify({ 'Message-ID': `<${id}@demo.example>`, ...headers })]);
}
const outCount = async () => (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM demo_mailbox WHERE direction = 'out'`))!.n;
const base = { priority: 'alacsony' as const, summary: 'Kéretlen ajánlat.', suggestedAction: 'Nézd át.', needsReply: true, waitingFor: 'Ránk.',
  reply: '', replyLang: 'en', isNewGame: false, metrics: [], warnings: [] };

beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  uid = (await q1<{ id: string }>(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`))!.id;
  setAIProviderForTests(null);
});
afterEach(async () => { await setAiMode('api').catch(() => {}); setAIProviderForTests(null); });
afterAll(closePool);

describe('Gmail Spam mappa – a chat dönt', () => {
  it('külső módban a jelöltek a chatre várnak (nem a szabályalapú szűrő dönt); a chat ítélete után a valódi levél jelölt, értesítéssel', async () => {
    await spamMail('sc-pitch', 'ana@frostbyte.example', 'Pitch: our VR game – demo build', 'Hi Arctavia team, here is our Quest demo. Your Steam key: AB1CD-EF2GH-IJ3KL');
    await spamMail('sc-phish', 'security@arctavia-games.example', 'Action required', 'Please verify your account password here.');
    await spamMail('sc-bulk', 'news@tools.example', 'Weekly game dev news', 'Top 10 tips', { 'List-Unsubscribe': '<mailto:u@tools.example>' });
    const r = await scanSpam({ force: true, viaChat: true });
    expect(r).toEqual({ checked: 3, flagged: 0 });
    expect(await openSpamCandidates()).toEqual([]);                                  // még semmi nem jelölt: a chatre vár
    expect(await spamFolderOpen()).toBe(2);                                           // a tömeges levél az előszűrésen kiesett
    const folder = await spamFolderForChat();
    expect(folder.map((f) => f.from).sort()).toEqual(['ana@frostbyte.example', 'security@arctavia-games.example']);
    const pitch = folder.find((f) => f.from === 'ana@frostbyte.example')!;
    expect(pitch.body).toContain('Quest demo');
    expect(pitch.body).not.toContain('AB1CD-EF2GH-IJ3KL');                          // a játékkulcs kitakarva
    const phish = folder.find((f) => f.from !== 'ana@frostbyte.example')!;

    const { id: keyId } = await createIngestKey(uid, 'teszt');
    const res = await ingestSpamFolder({ folder: [
      { id: pitch.id, legit: true, reason: 'Valódi játékbeküldés.' },
      { id: phish.id, legit: false, reason: 'Adathalászat-gyanú.' },
    ] }, keyId);
    expect(res.flagged).toBe(1);
    expect(res.results.every((x) => x.ok)).toBe(true);
    expect((await openSpamCandidates()).map((o) => o.from_addr)).toEqual(['ana@frostbyte.example']);
    expect((await openSpamCandidates())[0].reason).toBe('Valódi játékbeküldés.');
    expect(await spamFolderOpen()).toBe(0);
    expect(await q1(`SELECT 1 FROM notifications WHERE title = 'Lehet fontos levél a spamben'`)).toBeTruthy();
    // ismételt betöltés nem írja felül a már eldöntöttet
    const again = await ingestSpamFolder({ folder: [{ id: pitch.id, legit: false, reason: 'Mégis spam.' }] }, keyId);
    expect(again.results[0].ok).toBe(false);
    expect((await openSpamCandidates()).length).toBe(1);
    // a szabályalapú (API) módban viszont azonnal dönt, a chatre nem vár
    await spamMail('sc-pitch2', 'leo@lumen.example', 'Our indie game on Steam', 'Hi, our game is on Steam, interested in publishing?');
    await scanSpam({ force: true, viaChat: false });
    expect(await spamFolderOpen()).toBe(0);
  });

  it('a végpont: kulcs nélkül 401; GET a chatre váró leveleket adja; POST rossz adatra 400, jóra betölt; a pending jelzi, hány vár', async () => {
    await spamMail('sc-p', 'ana@frostbyte.example', 'Pitch: our VR game', 'Hi, demo build inside.');
    await scanSpam({ force: true, viaChat: true });
    expect((await spamGET(new Request('http://x/api/ingest/spam'))).status).toBe(401);
    const { key } = await createIngestKey(uid, 'teszt');
    const auth = { authorization: `Bearer ${key}` };
    const g = await (await spamGET(new Request('http://x/api/ingest/spam', { headers: auth }))).json() as { folder: { id: string }[]; howTo: string[] };
    expect(g.folder.length).toBe(1);
    expect(g.howTo.join(' ')).toMatch(/Adathalászat/);
    await setAiMode('kulso');
    expect((await pendingForChat()).spamFolder).toMatchObject({ open: 1, fetch: '/api/ingest/spam' });
    const post = (b: unknown) => spamPOST(new Request('http://x/api/ingest/spam', { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify(b) }));
    expect((await post({ folder: [{ id: 'nem-uuid', legit: true, reason: 'xx' }] })).status).toBe(400);
    const ok = await (await post({ folder: [{ id: g.folder[0].id, legit: true, reason: 'Valódi pitch.' }] })).json() as { ok: boolean; flagged: number };
    expect(ok).toMatchObject({ ok: true, flagged: 1 });
    expect((await pendingForChat()).spamFolder.open).toBe(0);
  });
});

describe('Beérkezett levél – a chat spam-gyanút jelez, ember dönt', () => {
  async function flagLantern(spam: { verdict: 'spam' | 'ketes'; reason: string } | null) {
    await setAiMode('kulso');
    const { id: keyId } = await createIngestKey(uid, 'teszt');
    const t = (await q1<{ p: string; m: string }>(`SELECT t.provider_thread_id AS p, m.provider_message_id AS m FROM mail_threads t JOIN mail_messages m ON m.id = t.last_inbound_id WHERE t.subject LIKE 'Publishing pitch: Lantern%'`))!;
    const r = await ingestBriefing({ items: [{ ...base, reply: 'Hi,\n\nThank you for your message.\n\nBest regards,\nThe Arctavia Team', providerThreadId: t.p, lastInboundMessageId: t.m, spam }] }, keyId);
    expect(r.loaded).toBe(1);
    return (await q1<{ id: string }>(`SELECT id FROM mail_threads WHERE subject LIKE 'Publishing pitch: Lantern%'`))!.id;
  }
  const draftId = async (tid: string) => (await q1<{ id: string }>(`SELECT id FROM drafts WHERE thread_id = $1 AND status = 'aktiv'`, [tid]))?.id ?? null;

  it('a gyanús levél kimarad a „Minden OK”-ból és az önálló küldésből, a Spam-ellenőrzés fülön látszik; spam → elrejtve, a feladó szabállyal; levél nem megy ki', async () => {
    const tid = await flagLantern(null);
    const d0 = (await draftId(tid))!;
    expect((await readyDrafts()).ids).toContain(d0);                                  // jelzés nélkül benne van
    await flagLantern({ verdict: 'ketes', reason: 'Díjért ajánl „referral”-t.' });
    const d = (await draftId(tid))!;
    expect((await readyDrafts()).ids).not.toContain(d);
    expect((await notReadyCounts()).find((x) => x.reason === 'spam_gyanu')?.n).toBe(1);
    const s = await inboxSpamSuggestions();
    expect(s.map((x) => [x.id, x.verdict, x.reason])).toEqual([[tid, 'ketes', 'Díjért ajánl „referral”-t.']]);
    expect((await autoWaiting()).find((w) => w.threadId === tid)!.reasons.map((r) => r.code)).toContain('spam_gyanu');

    const out0 = await outCount();
    const from = (await q1<{ from_addr: string }>(`SELECT m.from_addr FROM mail_threads t JOIN mail_messages m ON m.id = t.last_inbound_id WHERE t.id = $1`, [tid]))!.from_addr;
    await decideInboxSpam(tid, true, true, uid);
    const t = (await q1<{ category: string; state: string; spam_decided: string }>(`SELECT category, state, spam_decided FROM mail_threads WHERE id = $1`, [tid]))!;
    expect(t).toEqual({ category: 'tajekoztato', state: 'nem_igenyel', spam_decided: 'spam' });
    expect(await draftId(tid)).toBeNull();                                            // a tervezet elvetve
    expect(await q1(`SELECT 1 FROM sender_rules WHERE pattern = lower($1) AND category = 'tajekoztato'`, [from])).toBeTruthy();
    expect(await inboxSpamSuggestions()).toEqual([]);
    expect(await outCount()).toBe(out0);
    expect(await q1(`SELECT 1 FROM audit_log WHERE action = 'inbox_spam_confirmed' AND entity_id = $1`, [tid])).toBeTruthy();
    // a feladó új levele magától az elrejtettek közé kerül
    await q(`INSERT INTO demo_mailbox (provider_message_id, provider_thread_id, direction, from_addr, from_name, to_addrs, cc_addrs, subject, body_text, headers, sent_at, unread)
      VALUES ('spc-new-2', 'spc-new-thread2', 'in', $1, 'X', '{info@arctavia.games}', '{}', 'Another offer', 'Hi, another offer for you.', '{}', now(), true)`, [from]);
    await syncInbox();
    expect((await q1<{ category: string }>(`SELECT category FROM mail_threads WHERE provider_thread_id = 'spc-new-thread2'`))!.category).toBe('tajekoztato');
  });

  it('„Nem spam”: a javaslat eltűnik, és a chat később sem írja felül; a chat null-ja törli a még el nem döntött javaslatot', async () => {
    let tid = await flagLantern({ verdict: 'spam', reason: 'Tömeges ajánlat.' });
    await flagLantern(null);                                                          // a chat meggondolta magát
    expect(await inboxSpamSuggestions()).toEqual([]);
    tid = await flagLantern({ verdict: 'spam', reason: 'Tömeges ajánlat.' });
    await decideInboxSpam(tid, false, false, uid);
    expect(await inboxSpamSuggestions()).toEqual([]);
    await flagLantern({ verdict: 'spam', reason: 'Megint gyanús.' });
    expect(await inboxSpamSuggestions()).toEqual([]);                                 // ember döntött → marad
    const t = (await q1<{ category: string; state: string; spam_decided: string; spam_verdict: string | null }>(`SELECT category, state, spam_decided, spam_verdict FROM mail_threads WHERE id = $1`, [tid]))!;
    expect(t).toEqual({ category: 'normal', state: 'valaszra_var', spam_decided: 'nem_spam', spam_verdict: null });
    expect((await readyDrafts()).ids).toContain((await draftId(tid))!);               // újra mehet a „Minden OK”-val
  });

  it('feladói szabály nélkül csak ez a levelezés rejtett; a feladó új levele bejön', async () => {
    const tid = await flagLantern({ verdict: 'spam', reason: 'Kéretlen.' });
    await decideInboxSpam(tid, true, false, uid);
    expect(await q1(`SELECT 1 FROM sender_rules s JOIN mail_threads t ON t.id = $1 JOIN mail_messages m ON m.id = t.last_inbound_id WHERE s.pattern = lower(m.from_addr)`, [tid])).toBeNull();
    const from = (await q1<{ a: string }>(`SELECT m.from_addr AS a FROM mail_threads t JOIN mail_messages m ON m.id = t.last_inbound_id WHERE t.id = $1`, [tid]))!.a;
    await q(`INSERT INTO demo_mailbox (provider_message_id, provider_thread_id, direction, from_addr, from_name, to_addrs, cc_addrs, subject, body_text, headers, sent_at, unread)
      VALUES ('spc-new-1', 'spc-new-thread', 'in', $1, 'X', '{info@arctavia.games}', '{}', 'Our new demo build', 'Hi, here is our new demo build for review.', '{}', now(), true)`, [from]);
    await syncInbox();
    expect((await q1<{ category: string }>(`SELECT category FROM mail_threads WHERE id = $1`, [tid]))!.category).toBe('tajekoztato');
    expect((await q1<{ category: string }>(`SELECT category FROM mail_threads WHERE provider_thread_id = 'spc-new-thread'`))!.category).toBe('normal');
  });
});

describe('Ingyen példány más játékából – magától spam (Dani 2026-12-19: „Tegye be a spambe” → „Igen”)', () => {
  async function inbound(th: string, from: string, subject: string, body: string) {
    await q(`INSERT INTO demo_mailbox (provider_message_id, provider_thread_id, direction, from_addr, from_name, to_addrs, cc_addrs, subject, body_text, headers, sent_at, unread)
      VALUES ($1, $2, 'in', $3, 'X', '{info@arctavia.games}', '{}', $4, $5, '{}', now(), true)`, [`${th}-m`, th, from, subject, body]);
  }
  async function thread(th: string) {
    return (await q1<{ id: string; p: string; m: string }>(`SELECT t.id, t.provider_thread_id AS p, m.provider_message_id AS m FROM mail_threads t
      JOIN mail_messages m ON m.id = t.last_inbound_id WHERE t.provider_thread_id = $1`, [th]))!;
  }
  async function load(th: string, freeCopyOf?: string) {
    const { id: keyId } = await createIngestKey(uid, 'teszt');
    const t = await thread(th);
    const r = await ingestBriefing({ items: [{ ...base, needsReply: false, reply: '', providerThreadId: t.p, lastInboundMessageId: t.m,
      spam: { verdict: 'spam', reason: 'Ingyen példányt kér egy nem általunk kiadott játékból.', ...(freeCopyOf ? { freeCopyOf } : {}) } }] }, keyId);
    return { t, r };
  }
  const state = async (id: string) => (await q1<{ category: string; state: string; spam_decided: string | null; spam_verdict: string | null }>(
    `SELECT category, state, spam_decided, spam_verdict FROM mail_threads WHERE id = $1`, [id]))!;
  const GTA = 'Hello, I am a gamer. GTA VI is not your game, but could you send me a free copy of GTA VI? Thank you!';
  beforeEach(async () => { await setAiMode('kulso'); });

  it('ismeretlen feladó, nem a mi játékunk → elrejtve (nem igényel választ), levél nem megy ki, naplózva; a Gmailből semmi nem törlődik', async () => {
    await inbound('fc-1', 'kid@gamer.example', 'A small request', GTA);
    await syncInbox();
    const out0 = await outCount();
    const { t, r } = await load('fc-1', 'GTA VI');
    expect(r.results[0].autoSpam).toEqual({ hidden: true });
    expect(await state(t.id)).toMatchObject({ category: 'tajekoztato', state: 'nem_igenyel', spam_decided: 'spam' });
    expect(await inboxSpamSuggestions()).toEqual([]);
    expect(await outCount()).toBe(out0);
    expect(await q1(`SELECT 1 FROM audit_log WHERE action = 'auto_spam_free_copy' AND entity_id = $1`, [t.id])).toBeTruthy();
    expect(await q1(`SELECT 1 FROM demo_mailbox WHERE provider_thread_id = 'fc-1'`)).toBeTruthy();
    // feladói szabály nem készül: ugyanennek a feladónak egy másik levele nem rejtődik el magától
    expect(await q1(`SELECT 1 FROM sender_rules WHERE pattern = 'kid@gamer.example'`)).toBeNull();
  });

  it('saját játékunkra (eladási adat vagy kiadható kulcs tartozik hozzá) → nem rejti el, csak javaslat marad', async () => {
    const g = (await q1<{ id: string }>(`INSERT INTO games (name, norm_name, origin) VALUES ('Zero Caliber', 'zero caliber', 'kezi') RETURNING id`))!.id;
    await q(`INSERT INTO sales_monthly (game_id, platform, month) VALUES ($1, 'steam', '2026-11-01')`, [g]);
    await inbound('fc-2', 'kid2@gamer.example', 'Free key please', 'Hi, could I get a free copy of Zero Caliber for my channel?');
    await syncInbox();
    const { t, r } = await load('fc-2', 'Zero Caliber');
    expect(r.results[0].autoSpam).toMatchObject({ hidden: false });
    expect(await state(t.id)).toMatchObject({ category: 'normal', spam_decided: null, spam_verdict: 'spam' });
    expect((await inboxSpamSuggestions()).map((x) => x.id)).toContain(t.id);
  });

  it('akinek már írtunk → nem rejti el (ember dönt)', async () => {
    await q(`INSERT INTO demo_mailbox (provider_message_id, provider_thread_id, direction, from_addr, from_name, to_addrs, cc_addrs, subject, body_text, headers, sent_at)
      VALUES ('fc-3-old', 'fc-3-old', 'out', 'info@arctavia.games', 'Arctavia', '{"Known Person <known@studio.example>"}', '{}', 'Earlier', 'Hi, thanks.', '{}', now() - interval '3 days')`);
    await inbound('fc-3', 'known@studio.example', 'A request', GTA);
    await syncInbox();
    const { t, r } = await load('fc-3', 'GTA VI');
    expect(r.results[0].autoSpam).toMatchObject({ hidden: false });
    expect((await state(t.id)).spam_decided).toBeNull();
  });

  it('a játék neve nem szerepel a levélben, vagy nincs freeCopyOf → nem rejti el', async () => {
    await inbound('fc-4', 'kid4@gamer.example', 'A small request', GTA);
    await inbound('fc-5', 'kid5@gamer.example', 'A small request', GTA);
    await syncInbox();
    const a = await load('fc-4', 'Cyberpunk 2077');
    expect(a.r.results[0].autoSpam).toMatchObject({ hidden: false });
    expect((await state(a.t.id)).spam_decided).toBeNull();
    const b = await load('fc-5');
    expect(b.r.results[0].autoSpam).toBeUndefined();
    expect((await state(b.t.id)).spam_decided).toBeNull();
  });
});
