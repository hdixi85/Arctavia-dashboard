import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { GET } from '@/app/api/ingest/auto-share/route';
import { autoShare } from '@/lib/auto-share';
import { closePool, pool, q, q1 } from '@/lib/db';
import { createIngestKey } from '@/lib/ingest';
import { approveAndSend, preview } from '@/lib/send';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

// Dani 2026-12-27: „Ellenorizd le a levelezest hogy mennyire automatikus … 1 levelbol mennyi automatikus 2. Levelbol 3. Bol stb” (kitalált nevek)
let uid = '', n = 0;
beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  uid = (await q1<{ id: string }>(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`))!.id;
});
afterAll(closePool);

type Kind = 'in' | 'auto' | 'app' | 'atirt' | 'gmail' | 'belso' | 'megkereses';
/** Új levelezés a megadott levelekkel, óránként egy; az utolsó `daysAgo` napja ment. */
async function mails(kinds: Kind[], opts: { daysAgo?: number; cat?: string | null; reasons?: string[] | null } = {}) {
  const id = `t${++n}`;
  const t = (await q1<{ id: string }>(`INSERT INTO mail_threads (provider, provider_thread_id, subject, last_message_at) VALUES ('demo', $1, 'Minta Stúdió', now()) RETURNING id`, [id]))!.id;
  let inbound = '';
  for (const [i, k] of kinds.entries()) {
    const pmid = `${id}-${i}`;
    const at = new Date(Date.now() - (opts.daysAgo ?? 1) * 86_400_000 - (kinds.length - i) * 3_600_000);
    const m = (await q1<{ id: string }>(`INSERT INTO mail_messages (thread_id, provider_message_id, direction, from_addr, to_addrs, body_text, sent_at) VALUES ($1,$2,$3,$4,$5,'Titkos szöveg',$6) RETURNING id`,
      [t, pmid, k === 'in' ? 'in' : 'out', k === 'in' ? 'dev@minta.example' : 'info@arctavia.games', [k === 'in' ? 'info@arctavia.games' : k === 'belso' ? 'mark.ablonczy@arctavia.games' : 'dev@minta.example'], at]))!.id;
    if (k === 'in') inbound = m;
    if (k !== 'auto' && k !== 'app' && k !== 'atirt') continue;
    const d = (await q1<{ id: string }>(`INSERT INTO drafts (thread_id, reply_to_message_id, status, body, source, edited, auto_category) VALUES ($1,$2,'elkuldve','x','ai',$3,$4) RETURNING id`, [t, inbound || m, k === 'atirt', opts.cat ?? null]))!.id;
    const a = (await q1<{ id: string }>(`INSERT INTO send_approvals (draft_id, draft_version, thread_id, thread_last_message_id, from_addr, to_addrs, cc_addrs, bcc_addrs, subject, body_sha256, approved_by, idempotency_key, draft_edited, queue_seconds, auto_category, block_reasons, approved_at)
      VALUES ($1,1,$2,$3,'info@arctavia.games','{dev@minta.example}','{}','{}','x','x',$4,$5,$6,0,$7,$8,$9) RETURNING id`,
      [d, t, m, uid, `k-${pmid}`, k === 'atirt', k === 'auto' ? opts.cat ?? 'koszono' : null, k === 'auto' ? null : opts.reasons ?? null, at]))!.id;
    await q(`INSERT INTO send_jobs (approval_id, marker, status, provider_message_id) VALUES ($1,$2,'elkuldve',$3)`, [a, `m-${pmid}`, pmid]);
  }
  return t;
}
/** A mintaadat saját levelei nélkül. */
const clean = () => q(`TRUNCATE mail_threads CASCADE`);
const row = (rows: { key: string; total: number; auto: number; approved: number; edited: number }[], key: string) => {
  const r = rows.find((x) => x.key === key);
  return r ? [r.total, r.auto, r.approved, r.edited] : null;
};

describe('Mennyi levél megy ki magától (Önállóság oldal)', () => {
  it('hányadik levelünk: magától / jóváhagyva / átírva; a csak önálló levelekből álló levelezés is számít', async () => {
    await clean();
    await mails(['in', 'auto', 'in', 'auto']);
    await mails(['in', 'app', 'in', 'auto']);
    await mails(['in', 'atirt']);
    const { all } = (await autoShare()).periods;
    expect(all.all).toEqual({ total: 5, auto: 3, approved: 2, edited: 1 });
    expect(row(all.byOrdinal, '1')).toEqual([3, 1, 2, 1]);
    expect(row(all.byOrdinal, '2')).toEqual([2, 2, 0, 0]);
  });

  it('a 6. levéltől egy sor; a Gmailből küldött levél sorszámot foglal, de nem számít a százalékba', async () => {
    await clean();
    await mails(['in', 'gmail', 'in', 'auto', 'in', 'auto', 'in', 'auto', 'in', 'auto', 'in', 'auto', 'in', 'app']);
    const { all } = (await autoShare()).periods;
    expect(row(all.byOrdinal, '1')).toBeNull();
    expect(row(all.byOrdinal, '2')).toEqual([1, 1, 0, 0]);
    expect(row(all.byOrdinal, '6')).toEqual([2, 1, 1, 0]);
    expect(all.other.outside).toBe(1);
  });

  it('válasz és emlékeztető külön; a belső továbbítás nem levél és nem tesz emlékeztetővé', async () => {
    await clean();
    await mails(['in', 'auto', 'auto']);
    await mails(['in', 'belso', 'app']);
    const { all } = (await autoShare()).periods;
    expect(row(all.byKind, 'valasz')).toEqual([2, 1, 1, 0]);
    expect(row(all.byKind, 'emlekezteto')).toEqual([1, 1, 0, 0]);
    expect(row(all.byOrdinal, '1')).toEqual([2, 1, 1, 0]);
    expect(all.other.internal).toBe(1);
  });

  it('megkeresés (még nem írtak nekünk) és próbaüzem csak külön sorban', async () => {
    await clean();
    await mails(['megkereses', 'app', 'in', 'auto']);
    const t = await mails(['in']);
    const m = (await q1<{ id: string }>(`SELECT id FROM mail_messages WHERE thread_id = $1`, [t]))!.id;
    const d = (await q1<{ id: string }>(`INSERT INTO drafts (thread_id, reply_to_message_id, body) VALUES ($1,$2,'x') RETURNING id`, [t, m]))!.id;
    await q(`INSERT INTO auto_sends (category, draft_id, draft_version, thread_id, dry_run, status, body, to_addrs) VALUES ('koszono',$1,1,$2,true,'proba','x','{}')`, [d, t]);
    const { all } = (await autoShare()).periods;
    expect(all.all.total).toBe(1);
    expect(all.other).toMatchObject({ outreach: 2, dryRun: 1 });
    expect(row(all.byOrdinal, '3')).toEqual([1, 1, 0, 0]);
  });

  it('időszak és téma: 7 / 30 nap / összes', async () => {
    await clean();
    await mails(['in', 'auto'], { daysAgo: 2, cat: 'elso_pitch' });
    await mails(['in', 'app'], { daysAgo: 20, cat: 'elso_pitch' });
    await mails(['in', 'app'], { daysAgo: 60 });
    const { periods: p } = await autoShare();
    expect([p['7'].all.total, p['30'].all.total, p.all.all.total]).toEqual([1, 2, 3]);
    expect(row(p.all.byCategory, 'elso_pitch')).toEqual([2, 1, 1, 0]);
    expect(row(p.all.byCategory, 'nincs')).toEqual([1, 0, 1, 0]);
  });

  it('okok: csak a mentett adatból; a régi levélnél „nincs adat”, nem kitalált ok', async () => {
    await clean();
    await mails(['in', 'app'], { reasons: ['nincs_tema', 'penzugy'] });
    await mails(['in', 'app'], { reasons: ['nincs_tema'] });
    await mails(['in', 'app'], { reasons: [] });
    await mails(['in', 'app']);
    const s = await autoShare();
    const r = s.periods.all.reasons;
    expect(r).toMatchObject({ letters: 2, unknown: 1, noData: 1 });
    expect(r.items.map((i) => [i.code, i.n])).toEqual([['nincs_tema', 2], ['penzugy', 1]]);
    expect(s.reasonsSince).not.toBeNull();
  });

  it('valódi jóváhagyás: a küldés eltárolja az okot; amit semmi nem állított volna meg, az „magától is kiment volna”', async () => {
    const send = async (d: { id: string; version: number }, key: string) => {
      const pv = (await preview(d.id))!;
      const r = await approveAndSend({ userId: uid, draftId: d.id, version: d.version, expectedLastMessageId: pv.expectedLastMessageId, idempotencyKey: key, mode: 'egyedi' });
      expect(r.status, r.message).toBe('elkuldve');
      return (await q1<{ block_reasons: string[] }>(`SELECT block_reasons FROM send_approvals WHERE idempotency_key = $1`, [key]))!.block_reasons;
    };
    const mk = async (cat: string | null) => {
      const t = await mails(['in']);
      const m = (await q1<{ id: string }>(`SELECT id FROM mail_messages WHERE thread_id = $1`, [t]))!.id;
      await q(`UPDATE mail_threads SET state = 'valaszra_var', last_message_id = $2, last_inbound_id = $2 WHERE id = $1`, [t, m]);
      return (await q1<{ id: string; version: number }>(`INSERT INTO drafts (thread_id, reply_to_message_id, subject, body, to_addrs, auto_category) VALUES ($1,$2,'Re: Minta',$3,'{dev@minta.example}',$4) RETURNING id, version`,
        [t, m, 'Hi,\n\nThank you, we will take a look.\n\nBest regards,\nThe Arctavia Team', cat]))!;
    };
    expect(await send(await mk(null), 'share-key-0001')).toContain('nincs_tema');
    await q(`UPDATE autonomy_categories SET mode = 'auto', dry_run = false, changed_by = $1 WHERE key = 'koszono'`, [uid]);
    expect(await send(await mk('koszono'), 'share-key-0002')).toEqual(['varakozas']);
  });

  it('a csak olvasó végpontban nincs levélszöveg, tárgy, cím; kulcs nélkül 401', async () => {
    await mails(['in', 'auto']);
    expect((await GET(new Request('http://x/api/ingest/auto-share'))).status).toBe(401);
    const { key } = await createIngestKey(uid, 'teszt');
    const res = await GET(new Request('http://x/api/ingest/auto-share', { headers: { authorization: `Bearer ${key}` } }));
    expect(res.status).toBe(200);
    const text = await res.text();
    for (const s of ['Titkos', 'Minta', '@']) expect(text).not.toContain(s);
  });
});
