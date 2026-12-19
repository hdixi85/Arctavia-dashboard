import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { deflateRawSync } from 'node:zlib';
import { closePool, pool, q, q1 } from '@/lib/db';
import { createIngestKey, ingestBriefing, pendingForChat, DOC_CHARS } from '@/lib/ingest';
import { docxText, pptxText } from '@/lib/office-text';
import { docKind } from '@/lib/decks';
import { resetSendAsCache } from '@/lib/send';
import { linkThread, linkThreadsPending } from '@/lib/games';
import { detachNonGameThreads } from '@/lib/project-links';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/** Dani 2026-12-19: „a tartalmat is jobban értelmezze … doksit is olvasson … a data license emaileket felismerni, hogy ezek nem játékok” („A”). */

/** Minimális ZIP (deflate) – a Word / PowerPoint szerkezetéhez elég. */
function zip(files: Record<string, string>): Buffer {
  const locals: Buffer[] = [], centrals: Buffer[] = [];
  let off = 0;
  for (const [name, content] of Object.entries(files)) {
    const data = deflateRawSync(Buffer.from(content, 'utf8')), nm = Buffer.from(name, 'utf8'), size = Buffer.byteLength(content, 'utf8');
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(8, 8); lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(size, 22); lh.writeUInt16LE(nm.length, 26);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(8, 10); ch.writeUInt32LE(data.length, 20); ch.writeUInt32LE(size, 24); ch.writeUInt16LE(nm.length, 28); ch.writeUInt32LE(off, 42);
    locals.push(lh, nm, data); centrals.push(ch, nm); off += 30 + nm.length + data.length;
  }
  const cd = Buffer.concat(centrals), eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(Object.keys(files).length, 8); eocd.writeUInt16LE(Object.keys(files).length, 10); eocd.writeUInt32LE(cd.length, 12); eocd.writeUInt32LE(off, 16);
  return Buffer.concat([...locals, cd, eocd]);
}

describe('Word és PowerPoint melléklet szövege', () => {
  it('Word: bekezdésenként, az XML-jelölések nélkül', () => {
    const b = zip({ 'word/document.xml': '<w:document><w:body><w:p><w:r><w:t>Lantern Drift</w:t></w:r><w:r><w:t xml:space="preserve"> – co-op VR</w:t></w:r></w:p><w:p><w:r><w:t>Budget: 40k &amp; more</w:t></w:r></w:p></w:body></w:document>' });
    expect(docxText(b)).toBe('Lantern Drift – co-op VR\nBudget: 40k & more');
  });
  it('PowerPoint: diánként, sorrendben (a 10. dia a 2. után)', () => {
    const b = zip({ 'ppt/slides/slide10.xml': '<p:sld><a:p><a:r><a:t>Roadmap</a:t></a:r></a:p></p:sld>', 'ppt/slides/slide2.xml': '<p:sld><a:p><a:r><a:t>Gameplay</a:t></a:r></a:p></p:sld>',
      'ppt/slides/slide1.xml': '<p:sld><a:p><a:r><a:t>Lantern Drift</a:t></a:r></a:p></p:sld>' });
    expect(pptxText(b)).toEqual({ text: '[1. dia]\nLantern Drift\n\n[2. dia]\nGameplay\n\n[3. dia]\nRoadmap', pages: 3 });
  });
  it('fájltípus: név vagy típus szerint; más nem', () => {
    expect(docKind('Deck.PDF', null)).toBe('pdf');
    expect(docKind('pitch.pptx', null)).toBe('pptx');
    expect(docKind('x', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')).toBe('docx');
    expect(docKind('photo.png', 'image/png')).toBeNull();
  });
  it('nem ZIP / sérült fájl → hiba (nem találgatunk)', () => {
    expect(() => docxText(Buffer.from('not a zip'))).toThrow();
  });
});

describe('levélfajta és melléklet a chatnek', () => {
  type U = { id: string; role: 'admin' | 'csapattag' };
  let dani: U, keyId = '';
  beforeEach(async () => {
    await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await migrate(false);
    await seed(false);
    resetSendAsCache();
    dani = (await q1<U>(`SELECT id, role FROM users WHERE email = 'dani@arctavia.games'`))!;
    keyId = (await createIngestKey(dani.id, 'teszt')).id;
  });
  afterAll(closePool);

  const thr = async () => (await q1<{ id: string; provider_thread_id: string; last_inbound: string; last_inbound_id: string }>(`SELECT t.id, t.provider_thread_id, t.last_inbound_id,
    (SELECT provider_message_id FROM mail_messages WHERE id = t.last_inbound_id) AS last_inbound FROM mail_threads t WHERE t.subject ILIKE '%Publishing pitch: Lantern%'`))!;
  const item = (t: { provider_thread_id: string; last_inbound: string }, extra: Record<string, unknown> = {}) => ({
    providerThreadId: t.provider_thread_id, lastInboundMessageId: t.last_inbound, priority: 'kozepes' as const, summary: 'Ajánlat.', suggestedAction: 'Válasz.', needsReply: true, waitingFor: '',
    reply: 'Hi Mira,\n\nThanks for the pitch. Could you share the Steam store link?\n\nBest regards,\nThe Arctavia Team', replyLang: 'en', isNewGame: false, metrics: [], warnings: [], autoCategory: 'store_link' as const, ...extra });

  it('adatlicenc-ajánlat (idézettel) → nem igényel választ, lezárva, téma nélkül; nem játékbeküldés, nem lesz játék-adatlap', async () => {
    const t = await thr();
    await q(`UPDATE mail_messages SET body_text = body_text || E'\\nWe offer data licensing of our player behaviour dataset.' WHERE id = $1`, [t.last_inbound_id]);
    const r = await ingestBriefing({ items: [item(t, { kind: { type: 'adatlicenc', quote: 'We offer data licensing of our player behaviour dataset' } })] }, keyId);
    expect(r.results[0].ok).toBe(true);
    const row = (await q1<{ state: string; mail_kind: string; is_pitch: boolean; game_id: string | null }>(`SELECT state, mail_kind, is_pitch, game_id FROM mail_threads WHERE id = $1`, [t.id]))!;
    expect(row).toMatchObject({ state: 'nem_igenyel', mail_kind: 'adatlicenc', is_pitch: false });
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM drafts WHERE thread_id = $1 AND status = 'aktiv' AND auto_category IS NOT NULL`, [t.id]))!.n).toBe(0);
    expect(await linkThread(t.id)).toBeNull();
  });

  it('a levélben nem szereplő idézet → a fajtát nem vesszük figyelembe (a válasz rendben feldolgozódik)', async () => {
    const t = await thr();
    await ingestBriefing({ items: [item(t, { kind: { type: 'adatlicenc', quote: 'this sentence is not in the mail at all' } })] }, keyId);
    const row = (await q1<{ state: string; mail_kind: string | null }>(`SELECT state, mail_kind FROM mail_threads WHERE id = $1`, [t.id]))!;
    expect(row).toMatchObject({ state: 'valaszra_var', mail_kind: null });
  });

  it('játékbeküldés fajta: marad minden a régiben, a fajta elmentve', async () => {
    const t = await thr();
    await ingestBriefing({ items: [item(t, { kind: { type: 'jatek', quote: 'Lantern Drift' } })] }, keyId);
    expect((await q1<{ state: string; mail_kind: string }>(`SELECT state, mail_kind FROM mail_threads WHERE id = $1`, [t.id]))).toMatchObject({ state: 'valaszra_var', mail_kind: 'jatek' });
  });

  it('a chat megkapja a mellékletek szövegét (kulcs kitakarva, szálanként legfeljebb 8000 karakter), és a fajta-idézet a mellékletből is jó', async () => {
    const t = await thr();
    await q(`INSERT INTO attachment_texts (message_id, name, pages, text, status) VALUES ($1, 'deck.pdf', 12, $2, 'kesz')`, [t.last_inbound_id, 'Our data licensing package. Steam key: AB12C-3DE45-F6G7H ' + 'x'.repeat(9000)]);
    const p = await pendingForChat();
    const pt = p.threads.find((x) => x.providerThreadId === t.provider_thread_id)!;
    expect(pt.documents).toHaveLength(1);
    expect(pt.documents[0]).toMatchObject({ name: 'deck.pdf', pages: 12, truncated: true });
    expect(pt.documents[0].text.length).toBe(DOC_CHARS);
    expect(pt.documents[0].text).not.toContain('AB12C-3DE45-F6G7H');
    await ingestBriefing({ items: [item(t, { kind: { type: 'adatlicenc', quote: 'Our data licensing package' } })] }, keyId);
    expect((await q1<{ mail_kind: string }>(`SELECT mail_kind FROM mail_threads WHERE id = $1`, [t.id]))!.mail_kind).toBe('adatlicenc');
  });

  it('ha a beérkezéskor már játék-adatlap lett belőle: leválasztva, az üres adatlap elrejtve, az összevonási javaslat lezárva; a worker-kör idempotens', async () => {
    await linkThreadsPending(50);
    const t = await thr();
    const gid = (await q1<{ game_id: string | null }>(`SELECT game_id FROM mail_threads WHERE id = $1`, [t.id]))!.game_id;
    expect(gid).not.toBeNull();
    await q(`UPDATE mail_messages SET body_text = body_text || E'\nWe offer data licensing of our player behaviour dataset.' WHERE id = $1`, [t.last_inbound_id]);
    await ingestBriefing({ items: [item(t, { kind: { type: 'adatlicenc', quote: 'We offer data licensing of our player behaviour dataset' } })] }, keyId);
    expect((await q1<{ game_id: string | null }>(`SELECT game_id FROM mail_threads WHERE id = $1`, [t.id]))!.game_id).toBeNull();
    expect((await q1<{ outcome: string }>(`SELECT outcome FROM thread_game_reviews WHERE thread_id = $1 AND game_id = $2`, [t.id, gid]))!.outcome).toBe('rossz');
    const g = (await q1<{ deleted_at: string | null; others: number }>(`SELECT deleted_at, (SELECT count(*)::int FROM mail_threads WHERE game_id = $1) AS others FROM games WHERE id = $1`, [gid]))!;
    expect(g.others).toBe(0);
    expect(g.deleted_at).not.toBeNull();                          // visszaállítható rejtés, nem törlés
    expect(await detachNonGameThreads()).toBe(0);                   // újrafuttatva nincs teendő
    expect(await linkThread(t.id)).toBeNull();                      // nem kötődik újra
  });
});
