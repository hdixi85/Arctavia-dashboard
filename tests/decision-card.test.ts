import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { setAiMode, setAIProviderForTests } from '@/lib/ai';
import { createIngestKey, ingestBriefing } from '@/lib/ingest';
import { syncInbox } from '@/lib/inbox';
import { autoWaiting } from '@/lib/autonomy';
import { autoNotes, humanDecisions, keepNumbers } from '@/lib/decisions';
import { items, kpiList, kpis } from '@/lib/overview';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';
import { scoreSeedPitches } from './_scored-pitches';

/**
 * Döntési kártya (Dani 2026-12-17): „a döntésre várnál csak 1 van, a válaszra várnál 4” → a „Döntésre vár” mindent mutat, ami nem megy ki
 * magától (ugyanaz dönt, mint a küldésről), levelenként „Miért te?” + a Claude javaslata, és onnan küldhető.
 */
let uid = '';
beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  await scoreSeedPitches();
  uid = (await q1<{ id: string }>(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`))!.id;
  setAIProviderForTests(null);
  await setAiMode('kulso');
});
afterEach(async () => { await setAiMode('api').catch(() => {}); setAIProviderForTests(null); });
afterAll(closePool);

const TRANSIENT = ['varakozas', 'kuldes_folyamatban', 'ai_var'];
const lantern = async () => (await q1<{ id: string; provider_thread_id: string; last_inbound: string }>(`SELECT t.id, t.provider_thread_id,
    (SELECT provider_message_id FROM mail_messages WHERE id = t.last_inbound_id) AS last_inbound FROM mail_threads t WHERE t.subject LIKE 'Publishing pitch: Lantern%'`))!;
const REPLY = 'Hi Mira,\n\nThank you for the pitch. Could you send us a Steam page link and a short gameplay video?\n\nBest regards,\nThe Arctavia Team';
const brief = (t: { provider_thread_id: string; last_inbound: string }, extra: Record<string, unknown>) => ({
  providerThreadId: t.provider_thread_id, lastInboundMessageId: t.last_inbound, priority: 'kozepes' as const, summary: 'VR-pitch.',
  suggestedAction: 'Kérjünk tőlük Steam-oldalt és videót, mert a pitch alapján ígéretes.', needsReply: true, waitingFor: '', reply: REPLY, replyLang: 'en',
  isNewGame: false, metrics: [], warnings: [], ...extra });

describe('„Döntésre vár” = ami nem megy ki magától + projekt-döntések', () => {
  it('a csempe száma = a lista hossza = projekt-döntések + emberi döntést kérő levelezések; az átmeneti ok (várakozás) nem döntés', async () => {
    const w = await autoWaiting();
    const human = w.filter((x) => x.reasons.some((r) => !TRANSIENT.includes(r.code))).map((x) => x.threadId);
    const proj = (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM project_decisions d JOIN projects p ON p.id = d.project_id
      WHERE d.status = 'nyitott' AND d.side = 'nalunk' AND p.deleted_at IS NULL AND p.status = 'aktiv'`))!.n;   // csak ami nálunk vár döntésre (Dani 2026-12-27)
    expect(human.length).toBeGreaterThan(0);
    const k = await kpis();
    const list = await kpiList('dontes');
    expect(k.decisions).toBe(list.length);
    expect(k.decisions).toBe(proj + human.length);
    const listed = list.filter((r) => r.decision).map((r) => r.id).sort();
    expect(listed).toEqual([...human].sort());
    for (const r of list.filter((x) => x.decision)) {
      expect(r.decision!.why.length).toBeGreaterThan(2);                 // „Miért te?” soha nem üres
      expect(r.href).toBe(`/levelek/${r.id}`);
    }
    // a válaszra váró lista sorain is ott a döntési kártya (onnan küldhető)
    const v = await kpiList('valaszra');
    expect(v.filter((r) => r.decision).length).toBeGreaterThan(0);
    expect(v.filter((r) => r.decision).every((r) => human.includes(r.id))).toBe(true);
  });

  it('ami magától kimegy (csak a várakozási idő van hátra), az nem kerül a döntések közé', async () => {
    const t = await lantern();
    await q(`UPDATE autonomy_categories SET mode = 'auto' WHERE key = 'store_link'`);
    await q(`UPDATE drafts SET auto_category = 'store_link', body = $2, tags = '{}', risk_flags = '{}', source = 'ai', edited = false, decision_deadline = NULL, ai_fallback = false, updated_at = now()
      WHERE thread_id = $1 AND status = 'aktiv'`, [t.id, REPLY]);
    await q(`UPDATE mail_threads SET ai_pending_at = NULL, no_reply_suggested = false, spam_verdict = NULL, project_id = NULL WHERE id = $1`, [t.id]);
    const w = (await autoWaiting()).find((x) => x.threadId === t.id)!;
    expect(w.reasons.map((r) => r.code)).toEqual(['varakozas']);
    expect((await humanDecisions()).has(t.id)).toBe(false);
    expect((await kpiList('dontes')).some((r) => r.id === t.id)).toBe(false);
    // Dani 2026-12-20: a Ma oldalon ugyanaz a kártya – „Miért látod?”: kb. hány perc múlva megy ki magától (a számlálókba nem számít bele)
    const note = (await autoNotes()).get(t.id)!;
    expect(note.why).toMatch(/^Nem kell döntened – kb\. (10|9) perc múlva magától kimegy/);
    const it0 = (await items(50)).find((x) => x.id === t.id)!;
    expect(it0.decision).toBeNull();
    expect(it0.auto?.why).toBe(note.why);
    // ha viszont a téma nincs bekapcsolva, nálad van
    await q(`UPDATE autonomy_categories SET mode = 'jovahagyas' WHERE key = 'store_link'`);
    const d = (await humanDecisions()).get(t.id)!;
    expect(d).toBeTruthy();
    expect(d.why).toMatch(/nincs önállóra kapcsolva/);
    expect((await autoNotes()).has(t.id)).toBe(false);
    expect((await items(50)).find((x) => x.id === t.id)!.auto).toBeNull();
  });
});

describe('A Claude javaslata (proposal)', () => {
  it('eltárolódik, a kártyán 1-2 szó + rövid ok; „Miért te?” a Claude indoklása; a kitalált szám helyén „…”', async () => {
    const t = await lantern();
    const { id: keyId } = await createIngestKey(uid, 'teszt');
    const r = await ingestBriefing({ items: [brief(t, { autoCategory: null,
      proposal: { action: 'folytat', why: 'Van benne potenciál, 48000 wishlist mellett buildet kérnék.', humanReason: 'Kiadói ajánlatot kér 120000 USD előleggel – üzleti döntés.' } })] }, keyId);
    expect(r.results[0], JSON.stringify(r.results[0])).toMatchObject({ ok: true });
    const d = (await humanDecisions()).get(t.id)!;
    expect(d.proposal!.label).toBe('Folytatnám');
    expect(d.proposal!.why).toBe('Van benne potenciál, … wishlist mellett buildet kérnék.');   // a 48000 nincs a levelezésben
    expect(d.why).toBe('Kiadói ajánlatot kér … USD előleggel – üzleti döntés.');
    // a Ma oldal kártyáján is
    const it2 = (await items(50)).find((x) => x.id === t.id)!;
    expect(it2.decision?.proposal?.label).toBe('Folytatnám');
  });

  it('új bejövő levél után a régi javaslat nem látszik (a Claude „javasolt teendő” szövege a tartalék)', async () => {
    const t = await lantern();
    const { id: keyId } = await createIngestKey(uid, 'teszt');
    await ingestBriefing({ items: [brief(t, { autoCategory: null, proposal: { action: 'elutasit', why: 'Nem VR-játék.', humanReason: '' } })] }, keyId);
    expect((await humanDecisions()).get(t.id)!.proposal!.label).toBe('Elutasítanám');
    await q(`INSERT INTO demo_mailbox (provider_message_id, provider_thread_id, direction, from_addr, from_name, to_addrs, cc_addrs, subject, body_text, headers, sent_at, unread)
      VALUES ('dc-new-1', $1, 'in', 'mira@lantern.example', 'Mira', '{info@arctavia.games}', '{}', 'Re: Lantern', 'Here is our Steam page and trailer.', '{}', now(), true)`, [t.provider_thread_id]);
    await syncInbox();
    // a szál a következő Claude-futásig nálad marad (a régi tervezettel) – a régi javaslat nem látszhat
    await q(`UPDATE mail_threads SET ai_pending_at = NULL WHERE id = $1`, [t.id]);
    expect(await q1(`SELECT 1 FROM drafts WHERE thread_id = $1 AND status = 'aktiv'`, [t.id])).toBeTruthy();
    const d = (await humanDecisions()).get(t.id)!;
    expect(d).toBeTruthy();
    expect(d.proposal).toEqual({ label: 'Javaslatom', why: 'Kérjünk tőlük Steam-oldalt és videót, mert a pitch alapján ígéretes.' });
  });

  it('humanReason nélkül az app okai röviden; needsReply = false → a javaslat törlődik', async () => {
    const t = await lantern();
    const { id: keyId } = await createIngestKey(uid, 'teszt');
    await ingestBriefing({ items: [brief(t, { autoCategory: null, proposal: { action: 'infot_ker', why: 'Hiányzik a Steam-oldal.' } })] }, keyId);
    const d = (await humanDecisions()).get(t.id)!;
    expect(d.why).toMatch(/Nem rutin levél/);
    expect(d.proposal).toEqual({ label: 'Infót kérnék', why: 'Hiányzik a Steam-oldal.' });
    await ingestBriefing({ items: [brief(t, { needsReply: false, reply: '', proposal: null })] }, keyId);
    expect((await q1<{ p: unknown }>(`SELECT ai_proposal AS p FROM mail_threads WHERE id = $1`, [t.id]))!.p).toBeNull();
  });

  it('érvénytelen akció → 400-as séma-hiba (a zod nem engedi)', async () => {
    const { BriefIngest } = await import('@/lib/ingest');
    const t = await lantern();
    const bad = BriefIngest.safeParse({ items: [brief(t, { proposal: { action: 'kuldj_penzt', why: 'x y z' } })] });
    expect(bad.success).toBe(false);
  });
});

describe('keepNumbers', () => {
  it('a levelezésben szereplő szám marad (elválasztótól függetlenül), a többi „…”', () => {
    expect(keepNumbers('20 000 USD és 3 hónap', 'We ask $20,000 over 3 months')).toBe('20 000 USD és 3 hónap');
    expect(keepNumbers('50 000 USD', 'We ask $20,000')).toBe('… USD');
    expect(keepNumbers('2026-ban', 'release in 2026, 3 platforms')).toBe('2026-ban');
  });
});
