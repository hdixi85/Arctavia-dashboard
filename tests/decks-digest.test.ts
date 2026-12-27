import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { setAIProviderForTests } from '@/lib/ai';
import { AnthropicAI, setAnthropicFetchForTests } from '@/lib/ai/anthropic';
import { CRITERIA, type EvaluationAI } from '@/lib/ai/types';
import { decksPending, pdfText } from '@/lib/decks';
import { evaluateThread } from '@/lib/evaluation';
import { detectKeys } from '@/lib/keys';
import { digestAuto, DIGEST_SUBJECT_PREFIX, isOwnDigestThread, refreshDigest, saveDigestBody, sendDigest, testPriority } from '@/lib/digest';
import { getThread, syncInbox } from '@/lib/inbox';
import { readFileSync } from 'node:fs';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

describe('kulcsfelismerés (belső)', () => {
  it('Steam-kulcs a kulcs-szó mellett; Quest a környezetből', () => {
    expect(detectKeys('Steam key for your team: LDR7K-9QX2M-4TZ8P')).toEqual([{ code: 'LDR7K-9QX2M-4TZ8P', platform: 'Steam' }]);
    expect(detectKeys('Here is a Quest key:\nAB12-CD34-EF56-GH78')).toEqual([{ code: 'AB12-CD34-EF56-GH78', platform: 'Quest' }]);
  });
  it('nem kulcs: dátum, rendelésszám kulcs-szó nélkül, csak betű, idézett sor', () => {
    expect(detectKeys('Release 2026-12-02, invoice ABCD1-23456-78XYZ')).toEqual([]);
    expect(detectKeys('Key: ABCDE-FGHIJ-KLMNO')).toEqual([]);                      // nincs benne szám
    expect(detectKeys('> Steam key: LDR7K-9QX2M-4TZ8P')).toEqual([]);              // korábbi levél idézete
    expect(detectKeys('our steam page\norder ABCD1-2345E-6789F')).toEqual([{ code: 'ABCD1-2345E-6789F', platform: 'Steam' }]);   // Steam-formátum + „steam” a levélben
  });
});

describe('tesztelési prioritás és saját levél szűrése', () => {
  it('pontszám + kipróbálhatóság', () => {
    expect(testPriority(80, true)).toMatch(/^MAGAS/);
    expect(testPriority(60, true)).toMatch(/^közepes/);
    expect(testPriority(80, false)).toBe('kérjünk buildet vagy kulcsot');
    expect(testPriority(30, true)).toBe('alacsony');
    expect(testPriority(null, true)).toBe('nincs elég adat');
  });
  it('a saját összefoglaló-levelet a szinkron nem hozza be, a partner válaszát igen', () => {
    const s = `${DIGEST_SUBJECT_PREFIX} – 2026. december 2.`;
    expect(isOwnDigestThread({ messages: [{ direction: 'out', subject: s }] })).toBe(true);
    expect(isOwnDigestThread({ messages: [{ direction: 'out', subject: s }, { direction: 'in', subject: 'Re: ' + s }] })).toBe(false);
    expect(isOwnDigestThread({ messages: [{ direction: 'out', subject: 'Re: Lantern Drift' }] })).toBe(false);
  });
});

let userId = '';
beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  userId = (await q1<{ id: string }>(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`))!.id;
});
afterEach(() => { setAIProviderForTests(null); setAnthropicFetchForTests(null); delete process.env.ANTHROPIC_API_KEY; });
afterAll(closePool);

const lantern = async () => (await q1<{ id: string }>(`SELECT id FROM mail_threads WHERE subject LIKE 'Publishing pitch: Lantern Drift%'`))!.id;
const crit = () => CRITERIA.map((k) => ({ key: k, score: k === 'jatekelmeny' || k === 'piac' || k === 'illeszkedes' ? 8 : null, basis: k === 'jatekelmeny' || k === 'piac' || k === 'illeszkedes' ? 'becsles' as const : 'nincs_adat' as const, note: '' }));

describe('pitch deck olvasása', () => {
  it('PDF szöveg oldalanként', async () => {
    const t = await pdfText(new Uint8Array(readFileSync('tests/fixtures/deck.pdf')));
    expect(t.pages).toBe(2);
    expect(t.text).toContain('[1. oldal]');
    expect(t.text).toContain('Wishlists: 12,400');
  });
  it('a melléklet beolvasva; a deck száma ÁLLÍTÁS-ként átmegy az ellenőrzésen, a kitalált kiesik', async () => {
    expect(await decksPending(5)).toBeGreaterThanOrEqual(1);
    const row = await q1<{ status: string; pages: number; text: string }>(`SELECT status, pages, text FROM attachment_texts WHERE name = 'LanternDrift_deck.pdf'`);
    expect(row).toMatchObject({ status: 'kesz', pages: 3 });
    expect(row!.text).toContain('60,000 EUR');
    expect(await decksPending(5)).toBe(0);                                   // egyszer dolgozzuk fel
    const id = await lantern();
    expect((await getThread(id))!.decks.map((d) => d.status)).toEqual(['kesz']);
    process.env.ANTHROPIC_API_KEY = 'teszt';
    setAIProviderForTests(new AnthropicAI('teszt'));
    let sent = '';
    setAnthropicFetchForTests((async (_u: string, init: { body: string }) => {
      sent = init.body;
      const out: EvaluationAI = { gameName: 'Lantern Drift', platforms: ['PC VR', 'Quest'], genre: 'co-op', description: '', devStatus: '', fundingNeed: '60,000 EUR', releaseDate: 'Q3 2027', pricing: '',
        criteria: crit(), opportunity: '', risk: '', nextStep: 'Márk tesztelje a buildet.', summary: '',
        metrics: [{ label: 'Finanszírozási igény', value: '60,000 EUR', kind: 'allitas', source: 'email' }, { label: 'Eladás', value: '90 000', kind: 'allitas', source: 'email' }] };
      return new Response(JSON.stringify({ stop_reason: 'end_turn', usage: {}, content: [{ type: 'text', text: JSON.stringify(out) }] }));
    }) as unknown as typeof fetch);
    const e = (await evaluateThread(id, true))!;
    expect(sent).toContain('<deck file=\\"LanternDrift_deck.pdf\\"');
    expect(e.metrics.map((m) => m.value)).toEqual(['60,000 EUR']);
    expect(e.decks).toEqual([{ name: 'LanternDrift_deck.pdf', pages: 3 }]);
  });
});

describe('csapat-összefoglaló (Márk + info@, csak jóváhagyással)', () => {
  const outCount = () => q1<{ n: number }>(`SELECT count(*)::int AS n FROM demo_mailbox WHERE direction = 'out' AND subject LIKE $1`, [DIGEST_SUBJECT_PREFIX + '%']).then((r) => r!.n);
  it('tervezet: játék, kulcs, deck, címzettek – és NEM megy ki magától', async () => {
    await decksPending(5);
    await evaluateThread(await lantern(), true);
    const d = await refreshDigest(null);
    expect(d.status).toBe('tervezet');
    expect(d.recipients).toEqual(['mark.ablonczy@arctavia.games', 'info@arctavia.games']);
    expect(d.body).toContain('Lantern Drift');
    expect(d.body).toContain('Tesztkulcs érkezett: 1 db (Steam)');
    expect(d.body).not.toContain('LDR7K-9QX2M-4TZ8P');                       // a kód csak adminnak, e-mailben nem megy ki
    expect(d.body).toContain('Pitch deck feldolgozva: LanternDrift_deck.pdf (3 oldal)');
    expect(d.body).toContain('Tesztelési prioritás:');
    expect(d.items.find((i) => i.name === 'Lantern Drift')?.keys).toHaveLength(1);
    expect(await outCount()).toBe(0);
    // Dani 2026-12-16: a régi szabályalapú pontszám helyett a Publisher Score szerepel (amíg nincs: „még nincs”)
    expect(d.body).toContain('Lantern Drift – Publisher Score: még nincs');
    expect(d.body).not.toMatch(/bizonyosság\)/);
    const id = await lantern();
    await q(`INSERT INTO publisher_scores (thread_id, basis_key, game_name, dims, score_min, score_max, trust, prescreen, source) VALUES ($1, 'x', '', '{}', 62.4, 81, 70, 'atment', 'app')`, [id]);
    const d2 = await refreshDigest(null);
    expect(d2.body).toContain('Lantern Drift – Publisher Score 72/100 (első szűrés: átment, adatbizalom 70/100)');
    expect(d2.items.find((i) => i.name === 'Lantern Drift')).toMatchObject({ score: 72 });   // egy szám: a várható pont (62,4–81 → 71,7)
    // előszűrésen elbukott játék: a tesztelési prioritás alacsony (akkor is, ha van kulcs)
    await q(`INSERT INTO publisher_scores (thread_id, basis_key, game_name, dims, score_min, score_max, trust, prescreen, source, created_at) VALUES ($1, 'y', '', '{}', 52, 58, 70, 'nem_ment_at', 'app', now() + interval '1 second')`, [id]);
    const d3 = await refreshDigest(null);
    expect(d3.items.find((i) => i.name === 'Lantern Drift')).toMatchObject({ score: 55, priority: 'alacsony' });
  });
  it('küldés jóváhagyással: mindkét címre, egyszer; a szerkesztett szöveg megy ki; a szinkron nem hozza be', async () => {
    const d = await refreshDigest(userId);
    await saveDigestBody(d.id, d.body + '\n\nP.S. kézi megjegyzés', userId);
    const s = await sendDigest(d.id, null, userId);
    expect(s.status).toBe('elkuldve');
    const m = await q1<{ to_addrs: string[]; body_text: string; from_addr: string }>(`SELECT to_addrs, body_text, from_addr FROM demo_mailbox WHERE direction = 'out' AND subject LIKE $1`, [DIGEST_SUBJECT_PREFIX + '%']);
    expect(m!.to_addrs).toEqual(['mark.ablonczy@arctavia.games', 'info@arctavia.games']);
    expect(m!.from_addr).toBe('info@arctavia.games');
    expect(m!.body_text).toContain('P.S. kézi megjegyzés');
    await expect(sendDigest(d.id, null, userId)).rejects.toThrow(/már elment/);
    expect(await outCount()).toBe(1);
    await syncInbox();
    expect(await q1(`SELECT 1 FROM mail_threads WHERE subject LIKE $1`, [DIGEST_SUBJECT_PREFIX + '%'])).toBeNull();
    expect(await q1(`SELECT 1 FROM audit_log WHERE action = 'digest_sent'`)).toBeTruthy();
  });
  it('sikertelen küldés → visszaáll tervezetre', async () => {
    process.env.MEETING_TEAM_ATTENDEES = 'fail@arctavia.games';
    try {
      const d = await refreshDigest(userId);
      await expect(sendDigest(d.id, null, userId)).rejects.toThrow();
      expect((await q1<{ status: string }>(`SELECT status FROM team_digests WHERE id = $1`, [d.id]))!.status).toBe('tervezet');
    } finally { delete process.env.MEETING_TEAM_ATTENDEES; }
  });
  it('worker: munkanap reggel tervezet + értesítés, naponta egyszer, levél nélkül; hétvégén semmi', async () => {
    await evaluateThread(await lantern(), true);
    expect(await digestAuto(new Date('2026-12-05T09:00:00Z'))).toBe(false);          // szombat
    expect(await digestAuto(new Date('2026-12-02T07:00:00Z'))).toBe(false);          // 08:00 Budapest – még korán
    expect(await digestAuto(new Date('2026-12-02T08:00:00Z'))).toBe(true);           // 09:00 Budapest
    expect(await digestAuto(new Date('2026-12-02T10:00:00Z'))).toBe(false);
    expect(await q1(`SELECT 1 FROM notifications WHERE title = 'Csapat-összefoglaló jóváhagyásra vár'`)).toBeTruthy();
    expect(await outCount()).toBe(0);
  });
});
