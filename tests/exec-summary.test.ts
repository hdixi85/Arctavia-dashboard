import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { execSummary, execText } from '@/lib/exec-summary';
import { humanDecisions } from '@/lib/decisions';
import { overview } from '@/lib/overview';
import { syncInbox } from '@/lib/inbox';
import { activateCategory } from '@/lib/autonomy';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';
import { scoreSeedPitches } from './_scored-pitches';

/** Vezetői összefoglaló (Dani 2026-12-16): minden szám az adatbázisból; a szöveg csak ezekből a számokból áll. */
beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  await scoreSeedPitches();
  await syncInbox();
});
afterAll(closePool);

// tegnap délben / ma 00:30 / tegnapelőtt – budapesti idő szerint
const YDAY = `(date_trunc('day', now() AT TIME ZONE 'Europe/Budapest') - interval '12 hours') AT TIME ZONE 'Europe/Budapest'`;
const OLD = `(date_trunc('day', now() AT TIME ZONE 'Europe/Budapest') - interval '30 hours') AT TIME ZONE 'Europe/Budapest'`;
let k = 0;
async function msg(threadId: string, dir: 'in' | 'out', at: string) {
  await q(`INSERT INTO mail_messages (thread_id, provider_message_id, direction, from_addr, subject, sent_at) VALUES ($1, $2, $3, 'x@y.example', 's', ${at})`, [threadId, `ex-${k++}`, dir]);
}

describe('vezetői összefoglaló', () => {
  it('tegnapi beérkezett / elküldött / magától kiment számok pontosan; a tegnapelőtti nem számít', async () => {
    const before = await execSummary({ negatives: 0 });
    const t = (await q1<{ id: string }>(`SELECT id FROM mail_threads WHERE category = 'normal' AND NOT internal ORDER BY created_at LIMIT 1`))!.id;
    const info = (await q1<{ id: string }>(`SELECT id FROM mail_threads WHERE category <> 'normal' LIMIT 1`))!.id;
    await msg(t, 'in', YDAY); await msg(t, 'in', YDAY); await msg(t, 'out', YDAY); await msg(t, 'in', OLD); await msg(info, 'in', YDAY);
    const d = (await q1<{ id: string; version: number }>(`SELECT id, version FROM drafts WHERE status = 'aktiv' LIMIT 1`))!;
    await q(`INSERT INTO auto_sends (category, draft_id, draft_version, thread_id, dry_run, status, body, to_addrs, created_at) VALUES ('store_link', $1, $2, $3, false, 'elkuldve', 'b', '{a@b.example}', ${YDAY})`, [d.id, d.version, t]);
    await q(`INSERT INTO auto_sends (category, draft_id, draft_version, thread_id, dry_run, status, body, to_addrs, created_at) VALUES ('store_link', $1, $2, $3, true, 'proba', 'b', '{a@b.example}', ${YDAY})`, [d.id, d.version + 1, t]);
    await q(`INSERT INTO auto_sends (category, draft_id, draft_version, thread_id, dry_run, status, body, to_addrs, created_at) VALUES ('store_link', $1, $2, $3, true, 'ellenorzes_alatt', 'b', '{a@b.example}', ${YDAY})`, [d.id, d.version + 2, t]);
    const s = await execSummary({ negatives: 0 });
    expect(s.yesterday.inbound - before.yesterday.inbound).toBe(2);
    expect(s.yesterday.informational - before.yesterday.informational).toBe(1);
    expect(s.yesterday.sent - before.yesterday.sent).toBe(1);
    expect(s.yesterday.auto - before.yesterday.auto).toBe(1);                 // a próbaüzem nem számít kimentnek
    expect(s.autoSent.map((a) => a.note)).toContain('Store link / anyag bekérése');
    expect(s.text).toContain(`Tegnap ${s.yesterday.inbound} levél jött`);
    expect(s.text).toContain(`ebből ${s.yesterday.auto} ment ki magától`);
  });

  it('rád vár: minden válaszra váró levelezés szerepel, okkal; a szám egyezik a csempével', async () => {
    const s = await execSummary({ negatives: 0 });
    const o = await overview({ admin: true });
    expect(s.waiting.total).toBe(o.kpis.decisions - o.kpis.projectDecisions + o.kpis.claude);   // rád vár (levél) + a Claude intézi
    expect(s.waiting.soon + s.waiting.writing).toBe(o.kpis.claude);
    expect(s.waiting.lines.length).toBe(s.waiting.total);
    expect(s.waiting.byReason.reduce((a, r) => a + r.n, 0) + s.waiting.soon + s.waiting.writing).toBe(s.waiting.total);
    // „vár a döntésedre” = a „Döntésre vár” csempe levelei közül a válaszra várók (Dani 2026-12-17: ne legyen két különböző szám)
    const human = await humanDecisions();
    const humanLines = s.waiting.lines.filter((l) => l.kind === 'human').map((l) => l.threadId);
    expect(humanLines.length).toBeGreaterThan(0);
    expect(humanLines.every((id) => human.has(id))).toBe(true);
    expect(s.waiting.total - s.waiting.soon - s.waiting.writing).toBe(humanLines.length);
    expect(s.text).toContain(`Most ${humanLines.length} levél vár a döntésedre`);
    expect(s.waiting.lines.every((l) => l.note.length > 0)).toBe(true);
    expect(o.exec?.text).toBe((await execSummary({ negatives: o.kpis.negatives, projectDecisions: o.kpis.projectDecisions })).text);
  });

  it('ami csak a várakozási idő miatt nem ment még ki, az „hamarosan magától kimegy”, nem „rád vár”', async () => {
    const dani = (await q1<{ id: string; role: 'admin' }>(`SELECT id, role FROM users WHERE email = 'dani@arctavia.games'`))!;
    const d = (await q1<{ id: string; thread_id: string }>(`SELECT d.id, d.thread_id FROM drafts d JOIN mail_threads t ON t.id = d.thread_id
       WHERE d.status = 'aktiv' AND t.state = 'valaszra_var' AND t.category = 'normal' AND t.hidden_at IS NULL AND t.project_id IS NULL ORDER BY t.last_message_at DESC LIMIT 1`))!;
    await q(`UPDATE drafts SET auto_category = 'koszono', body = $2, tags = '{}', risk_flags = '{}', source = 'ai', ai_fallback = false, decision_deadline = NULL, updated_at = now() WHERE id = $1`,
      [d.id, 'Hi,\n\nThank you for your email, we will review it and get back to you.\n\nBest regards,\nThe Arctavia Team']);
    await q(`DELETE FROM coach_requests WHERE thread_id = $1`, [d.thread_id]);
    await q(`UPDATE mail_threads SET no_reply_suggested = false, ai_pending_at = NULL WHERE id = $1`, [d.thread_id]);
    await activateCategory('koszono', dani);
    const s = await execSummary({ negatives: 0 });
    const line = s.waiting.lines.find((l) => l.threadId === d.thread_id)!;
    expect(line.note).toBe('hamarosan magától kimegy');
    expect(s.waiting.soon).toBeGreaterThanOrEqual(1);
    expect(s.text).toContain(`; ${s.waiting.soon} hamarosan magától kimegy`);
  });

  it('legjobb játékok: a legutóbbi Publisher Score szerint, az előszűrésen elbukott kimarad', async () => {
    const ts = await q<{ id: string }>(`SELECT id FROM mail_threads WHERE category = 'normal' AND hidden_at IS NULL ORDER BY created_at LIMIT 4`);
    const ps = (id: string, min: number, max: number, pre: string, name: string) => q(`INSERT INTO publisher_scores (thread_id, basis_key, game_name, dims, score_min, score_max, trust, prescreen) VALUES ($1, 'k', $5, '{}', $2, $3, 50, $4)`, [id, min, max, pre, name]);
    await ps(ts[0].id, 90, 95, 'atment', 'Régi pont');
    await new Promise((r) => setTimeout(r, 5));
    await ps(ts[0].id, 40, 70, 'adat_kell', 'Alfa');                       // a legutóbbi számít
    await ps(ts[1].id, 75, 75, 'atment', 'Béta');
    await ps(ts[2].id, 10, 30, 'nem_ment_at', 'Gamma');
    await ps(ts[3].id, 50, 56, 'atment', 'Epszilon');                    // alsó határa nagyobb, de a várható pontja (53) kisebb, mint Alfáé (55)
    await q(`UPDATE mail_threads SET last_message_at = now() WHERE id = ANY($1)`, [ts.map((t) => t.id)]);
    const s = await execSummary({ negatives: 0 });
    // egy szám (Dani 2026-12-16): a várható pont szerint – a hiányzó adat átlagosnak számít
    expect(s.topGames.map((g) => [g.name, g.score])).toEqual([['Béta', 75], ['Alfa', 55], ['Epszilon', 53]]);
    expect(s.text).toContain('Legjobb játékok: Béta 75 pont, Alfa 55 pont, Epszilon 53 pont.');
  });

  it('a szöveg csak a megadott számokból áll, és rövid (≤ 150 szó)', () => {
    const t = execText({ at: '', yesterday: { inbound: 14, informational: 5, pitches: 3, sent: 9, auto: 2 }, today: { inbound: 4, informational: 0, pitches: 0, sent: 1, auto: 0 },
      waiting: { total: 9, soon: 1, writing: 1, byReason: [{ label: 'nem rutin – te döntesz', n: 5 }, { label: 'pénzügy', n: 2 }], lines: [] },
      autoSent: [], topGames: [{ threadId: 'a', name: 'X', scoreMin: 60, scoreMax: 80, score: 70, prescreen: 'adat_kell' }], spam: { folder: 2, inbox: 0 }, negatives: 1, projectDecisions: 0 });
    expect(t).toBe('Tegnap 14 levél jött (3 új játékbeküldés), mellette 5 hírlevél / értesítés. 9 levelet küldtünk, ebből 2 ment ki magától. '
      + 'Ma eddig 4 levél jött, 1 ment ki (0 magától). Most 7 levél vár a döntésedre (5 – nem rutin – te döntesz; 2 – pénzügy); 1 levélre a Claude még ír választ; 1 hamarosan magától kimegy. '
      + 'Legjobb játékok: X 70 pont. 1 negatív fejlemény a projekteknél. 2 levél lehet valódi a Gmail Spam mappájában – nézd át.');
    expect(t.split(/\s+/).length).toBeLessThanOrEqual(150);
    expect(execText({ at: '', yesterday: { inbound: 0, informational: 0, pitches: 0, sent: 0, auto: 0 }, today: { inbound: 0, informational: 0, pitches: 0, sent: 0, auto: 0 },
      waiting: { total: 0, soon: 0, writing: 0, byReason: [], lines: [] }, autoSent: [], topGames: [], spam: { folder: 0, inbox: 0 }, negatives: 0, projectDecisions: 0 })).toContain('Most egy levél sem vár a döntésedre.');
  });
});
