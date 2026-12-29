import { readFileSync } from 'node:fs';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { setAiMode, setAIProviderForTests } from '@/lib/ai';
import { createIngestKey, ingestBriefing, pendingForChat } from '@/lib/ingest';
import { draftAbout, replyGist } from '@/lib/reply-gist';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/** Dani 2026-12-29: a „Mit válaszolnánk” alatt az állt, amit a fejlesztő írt. Kitalált nevek és szövegek. */
const LETTER = 'Minta Márta új buildet küldött, és marketing-együttműködést javasol.';
const REPLY = 'Hi Márta,\n\nThank you for the build and the details. We will test it and get back to you.\n\nBest regards,\nThe Arctavia Team\narctavia.games';
let uid = '';
beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false); await seed(false);
  uid = (await q1<{ id: string }>(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`))!.id;
  setAIProviderForTests(null); await setAiMode('kulso');
});
afterAll(async () => { await setAiMode('api').catch(() => {}); await closePool(); });

describe('A válaszunk összefoglalója', () => {
  it('a levelünk eleje megszólítás és aláírás nélkül; a bejövő levél összefoglalója soha', () => {
    expect(replyGist(REPLY)).toBe('Thank you for the build and the details. We will test it and get back to you.');
    expect(replyGist('Kedves Márta!\n\nKöszönjük a levelét.\n\nÜdvözlettel,\nAz Arctavia csapat')).toBe('Köszönjük a levelét.');
    expect(replyGist('Hidden gems are our focus.')).toBe('Hidden gems are our focus.');
    const long = replyGist(`Hi,\n\n${'szavak '.repeat(80)}`); expect(long.length).toBeLessThanOrEqual(261); expect(long.endsWith('szavak…')).toBe(true);
    expect(draftAbout(REPLY, 'Megköszönjük, és teszteljük.', LETTER)).toBe('Megköszönjük, és teszteljük.');
    expect(draftAbout(REPLY, LETTER, LETTER)).toMatch(/^Thank you/);
  });
  const load = async (replySummary?: string) => {
    await q(`UPDATE drafts SET status = 'elvetve' WHERE thread_id IN (SELECT id FROM mail_threads WHERE subject LIKE 'New game pitch – Rustwood%')`);
    await q(`UPDATE mail_threads SET state = 'valaszra_var', category = 'normal', state_overridden = false, ai_pending_at = now(), ai_pending_reason = 'ai_kell' WHERE subject LIKE 'New game pitch – Rustwood%'`);
    const { id: keyId } = await createIngestKey(uid, 'teszt');
    const p = await pendingForChat(), t = p.threads.find((x) => /Rustwood/.test(x.subject))!;
    expect(p.rules.some((r) => r.includes('replySummary'))).toBe(true);
    const r = await ingestBriefing({ items: [{ priority: 'kozepes', summary: LETTER, suggestedAction: 'Köszönjük meg.', needsReply: true, waitingFor: '', reply: REPLY, replyLang: 'en', isNewGame: false, metrics: [], warnings: [],
      ...(replySummary ? { replySummary } : {}), providerThreadId: t.providerThreadId, lastInboundMessageId: t.lastInboundMessageId! }] }, keyId);
    expect(r.loaded).toBe(1);
    return (await q1<{ id: string; summary: string }>(`SELECT d.id, d.summary FROM drafts d JOIN mail_threads t ON t.id = d.thread_id WHERE t.subject LIKE 'New game pitch – Rustwood%' AND d.status = 'aktiv'`))!;
  };
  it('betöltéskor a Claude replySummary mezője kerül a tervezet mellé', async () => {
    expect((await load('Megköszönjük a buildet, és jelentkezünk a teszt után.')).summary).toBe('Megköszönjük a buildet, és jelentkezünk a teszt után.');
  });
  it('mező nélkül a levelünk eleje látszik, és a migráció a régi tervezeteket is így javítja', async () => {
    const d = await load();
    expect(d.summary).toMatch(/^Thank you for the build/);
    await q(`UPDATE drafts SET summary = $2 WHERE id = $1`, [d.id, LETTER]);
    const other = (await q1<{ id: string; summary: string }>(`SELECT id, summary FROM drafts WHERE id <> $1 AND status = 'aktiv' LIMIT 1`, [d.id]))!;
    await pool().query(readFileSync('db/migrations/140_reply_summary.sql', 'utf8'));
    expect((await q1<{ summary: string }>(`SELECT summary FROM drafts WHERE id = $1`, [d.id]))!.summary).toBe('Thank you for the build and the details. We will test it and get back to you.');
    expect((await q1<{ summary: string }>(`SELECT summary FROM drafts WHERE id = $1`, [other.id]))!.summary).toBe(other.summary);
  });
});
