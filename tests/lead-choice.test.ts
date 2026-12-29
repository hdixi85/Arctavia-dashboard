import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { autoBlockNow } from '@/lib/autonomy';
import { ingestCoach } from '@/lib/coach';
import { closePool, pool, q, q1 } from '@/lib/db';
import { autoNotes, humanDecisions } from '@/lib/decisions';
import { featuredGames, platformOf } from '@/lib/featured';
import { createIngestKey } from '@/lib/ingest';
import { chooseLead, leadChoiceTick, leadChoicesFor, undoLead } from '@/lib/lead-choice';
import { resetSendAsCache } from '@/lib/send';
import { setStop } from '@/lib/stops';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';
import { scoreSeedPitches } from './_scored-pitches';

/**
 * Kiemelt lehetőségek húzása (Dani 2026-12-25): jobbra = Asztalon-projekt („Kell” nélkül), balra = elutasító levél 10 perc visszavonható várakozással;
 * kész levél nélkül semmi nem megy ki; a küldés minden védelme él; csak admin.
 */
let dani: { id: string; role: 'admin' }, keyId = '', tid = '';
const REJ = 'Hi,\n\nThank you for sharing your game with us. At the moment it is not a fit for our publishing portfolio. We wish you the best of luck with it.\n\nBest regards,\nArctavia Games\narctavia.games';
const outN = async () => Number((await q1<{ n: string }>(`SELECT count(*) AS n FROM demo_mailbox WHERE direction = 'out' AND provider_message_id LIKE 'demo-out-%'`))!.n);
const row = async () => (await q1<{ status: string; result: string; project_id: string | null; coach_request_id: string | null; draft_id: string | null }>(`SELECT * FROM lead_choices WHERE thread_id = $1 ORDER BY created_at DESC LIMIT 1`, [tid]))!;
const decisions = async () => (await q<{ decision: string }>(`SELECT decision FROM publisher_decisions WHERE thread_id = $1 ORDER BY created_at`, [tid])).map((x) => x.decision);
const due = () => q(`UPDATE lead_choices SET execute_at = now() - interval '1 second' WHERE status = 'varakozik'`);
/** a Claude kész elutasító tervezete (önálló küldés témája: elutasítás) */
const rejectDraft = () => q(`UPDATE drafts SET body = $2, auto_category = 'elutasitas', edited = false, risk_flags = '{}', tags = '{}' WHERE thread_id = $1 AND status = 'aktiv'`, [tid, REJ]);
const coachAnswer = async (body: string) => {
  const r = await row();
  const d = await q1<{ version: number }>(`SELECT version FROM drafts WHERE thread_id = $1 AND status = 'aktiv'`, [tid]);
  return ingestCoach({ items: [{ requestId: r.coach_request_id!, answer: 'Megírtam az elutasítást.', drafts: [{ threadId: tid, expectVersion: d?.version ?? null, body, lang: 'en', summary: 'Udvarias elutasítás.' }] }] } as never, keyId);
};

beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false); await seed(false); await scoreSeedPitches(); resetSendAsCache();
  dani = (await q1<{ id: string; role: 'admin' }>(`SELECT id, role FROM users WHERE email = 'dani@arctavia.games'`))!;
  keyId = (await createIngestKey(dani.id, 'teszt')).id;
  tid = (await q1<{ id: string }>(`SELECT t.id FROM mail_threads t JOIN drafts d ON d.thread_id = t.id AND d.status = 'aktiv' JOIN publisher_scores s ON s.thread_id = t.id
    WHERE t.is_pitch AND t.state = 'valaszra_var' AND t.category = 'normal' AND t.hidden_at IS NULL AND t.project_id IS NULL AND d.reply_to_message_id = t.last_inbound_id
      AND t.subject NOT LIKE '[Demó-teszt]%' ORDER BY t.subject LIMIT 1`))!.id;   // a szándékosan hibázó mintalevél az adatbázis ABC-rendjétől függően első lehetne (GitHub, 2026-12-28)
}, 30000);
afterAll(closePool);

describe('balra húzott levelezés máshol', () => {
  it('nem kérdezi meg újra, és az önálló küldés sem viheti el; ha a levél kiment, egy későbbi válasz már a szokásos módon kezelhető', async () => {
    await rejectDraft();
    const id = (await q1<{ id: string }>(`SELECT id FROM drafts WHERE thread_id = $1 AND status = 'aktiv'`, [tid]))!.id;
    await chooseLead(tid, 'elutasit', dani);
    expect(await autoBlockNow(id)).toContain('huzas_elutasit');
    expect((await humanDecisions()).has(tid)).toBe(false);
    expect((await autoNotes()).get(tid)?.why).toContain('már elutasítottad');
    await q(`UPDATE lead_choices SET status = 'elkuldve' WHERE thread_id = $1`, [tid]);
    expect(await autoBlockNow(id)).not.toContain('huzas_elutasit');
  });
});

describe('jobbra: továbbvisszük', () => {
  it('a továbbvitt játék kész elutasító levele nem mehet ki magától; visszavonva a tiltás megszűnik', async () => {
    await rejectDraft();
    const id = (await q1<{ id: string }>(`SELECT id FROM drafts WHERE thread_id = $1 AND status = 'aktiv'`, [tid]))!.id;
    expect(await autoBlockNow(id)).not.toContain('huzas_tovabb');
    await chooseLead(tid, 'tovabb', dani);
    expect(await autoBlockNow(id)).toContain('huzas_tovabb');
    await undoLead(tid, dani);
    expect(await autoBlockNow(id)).not.toContain('huzas_tovabb');
  });
  it('jobbra húzva a Játékok közé kerül: projekt, „Kell” és levél nem lesz belőle; az Asztalra később, külön gombbal', async () => {
    const n = await outN();
    expect(await chooseLead(tid, 'tovabb', dani)).toMatchObject({ choice: 'tovabb', undo: true, text: 'Érdekel – a Játékok között van' });
    expect((await row()).project_id).toBeNull();
    await expect(chooseLead(tid, 'tovabb', dani)).rejects.toThrow('már döntöttél');
    expect((await chooseLead(tid, 'tovabb', dani, { desk: true })).text).toContain('a Projektek között van');
    expect(await q1(`SELECT count(*)::int AS n FROM lead_choices WHERE thread_id = $1`, [tid])).toEqual({ n: 1 });
    expect((await row()).project_id).not.toBeNull();
    await expect(chooseLead(tid, 'tovabb', dani, { desk: true })).rejects.toThrow('már döntöttél');
    expect(await decisions()).toEqual([]); expect(await outN()).toBe(n);
  });
  it('az Asztalra téve: Asztalon-projekt lesz, „Kell” és levél nem; visszavonva a projekt a kukába kerül, a levelezés leválik', async () => {
    const n = await outN();
    const s = await chooseLead(tid, 'tovabb', dani, { desk: true });
    expect(s).toMatchObject({ choice: 'tovabb', undo: true });
    const p = (await q1<{ kind: string; deleted_at: string | null; id: string }>(`SELECT p.* FROM projects p JOIN mail_threads t ON t.project_id = p.id WHERE t.id = $1`, [tid]))!;
    expect(p.kind).toBe('asztalon');
    expect(await decisions()).toEqual([]);
    expect((await featuredGames({ limit: 50 })).some((g) => g.threadId === tid)).toBe(false);          // a sávból kikerül
    expect((await featuredGames({ all: true })).find((g) => g.threadId === tid)?.choice?.choice).toBe('tovabb');
    await expect(chooseLead(tid, 'elutasit', dani)).rejects.toThrow('már döntöttél');
    await undoLead(tid, dani);
    expect((await q1<{ project_id: string | null }>(`SELECT project_id FROM mail_threads WHERE id = $1`, [tid]))!.project_id).toBeNull();
    expect((await q1<{ d: string | null }>(`SELECT deleted_at AS d FROM projects WHERE id = $1`, [p.id]))!.d).not.toBeNull();
    expect((await featuredGames({ limit: 50 })).some((g) => g.threadId === tid)).toBe(true);
    expect(await outN()).toBe(n);
  });
});

describe('balra: elutasítás', () => {
  it('kész tervezet: 10 perc várakozás, addig nem megy ki és az önálló küldés sem viheti el; utána kimegy, és „Nem kell”', async () => {
    await rejectDraft(); const n = await outN();
    const s = await chooseLead(tid, 'elutasit', dani);
    expect(s.status).toBe('varakozik');
    expect((await q1<{ c: string | null }>(`SELECT auto_category AS c FROM drafts WHERE thread_id = $1 AND status = 'aktiv'`, [tid]))!.c).toBeNull();
    expect(await leadChoiceTick()).toEqual({ ready: 0, sent: 0, failed: 0 });
    expect(await outN()).toBe(n); expect(await decisions()).toEqual([]);
    await due();
    expect((await leadChoiceTick()).sent).toBe(1);
    expect(await outN()).toBe(n + 1); expect(await decisions()).toEqual(['nem_kell']);
    expect((await row()).status).toBe('elkuldve');
    await expect(undoLead(tid, dani)).rejects.toThrow('Már nem vonható vissza');
    await leadChoiceTick(); expect(await outN()).toBe(n + 1);
  });
  it('visszavonva semmi nem megy ki, a tervezet nem kapja vissza a témáját (magától nem mehet ki), döntés nem marad', async () => {
    await rejectDraft(); const n = await outN();
    await chooseLead(tid, 'elutasit', dani); await undoLead(tid, dani); await due(); await leadChoiceTick();
    expect(await outN()).toBe(n); expect(await decisions()).toEqual([]);
    expect((await q1<{ c: string | null }>(`SELECT auto_category AS c FROM drafts WHERE thread_id = $1 AND status = 'aktiv'`, [tid]))!.c).toBeNull();   // 2026-12-28: a visszavont elutasítás nem mehet ki magától
    expect((await leadChoicesFor([tid])).size).toBe(0);
  });
  it('nincs elutasító tervezet: most semmi nem megy ki; a Claude levele után indul a 10 perc, értesítéssel', async () => {
    const n = await outN();
    const s = await chooseLead(tid, 'elutasit', dani);
    expect(s.status).toBe('level_keszul'); expect(s.text).toContain('még készül');
    expect(await leadChoiceTick()).toEqual({ ready: 0, sent: 0, failed: 0 });
    const res = await coachAnswer(REJ); expect(res.results[0]).toMatchObject({ ok: true });
    expect((await leadChoiceTick()).ready).toBe(1);
    expect((await row()).status).toBe('varakozik'); expect(await outN()).toBe(n);
    expect(await q1(`SELECT 1 FROM notifications WHERE user_id = $1 AND title LIKE 'Elutasító levél kész%'`, [dani.id])).not.toBeNull();
    await due(); await leadChoiceTick();
    // ha a küldés elakad, az oka itt látszódjon
    expect(await q1(`SELECT status, last_error FROM send_jobs ORDER BY created_at DESC LIMIT 1`)).toEqual({ status: 'elkuldve', last_error: null });
    expect(await outN()).toBe(n + 1);
    expect((await q1<{ b: string }>(`SELECT body_text AS b FROM mail_messages WHERE thread_id = $1 AND direction = 'out' ORDER BY sent_at DESC LIMIT 1`, [tid]))!.b).toContain('not a fit');
  });
  it('a készülő levél visszavonásakor a Claude-kérés is törlődik', async () => {
    await chooseLead(tid, 'elutasit', dani); const c = (await row()).coach_request_id;
    await undoLead(tid, dani);
    expect((await q1<{ status: string }>(`SELECT status FROM coach_requests WHERE id = $1`, [c]))!.status).toBe('visszavonva');
  });
  it('pénzügyi ajánlat a levélben: nem megy ki magától, értesít', async () => {
    const n = await outN();
    await chooseLead(tid, 'elutasit', dani);
    await q(`UPDATE coach_requests SET status = 'kesz' WHERE id = $1`, [(await row()).coach_request_id]);
    const d = (await q1<{ id: string; version: number }>(`SELECT id, version FROM drafts WHERE thread_id = $1 AND status = 'aktiv'`, [tid]))!;
    await q(`UPDATE drafts SET body = 'We can offer you a 70/30 revenue share and an advance payment instead.', version = version + 1 WHERE id = $1`, [d.id]);
    await q(`INSERT INTO draft_versions (draft_id, version, body, to_addrs, cc_addrs, reply_all, source, coach_request_id, summary) VALUES ($1, $2, 'x', '{}', '{}', false, 'coach', $3, '')`, [d.id, d.version + 1, (await row()).coach_request_id]);
    expect((await leadChoiceTick()).failed).toBe(1);
    expect(await row()).toMatchObject({ status: 'sikertelen' }); expect(await outN()).toBe(n);
  });
  it('közben új levél jött vagy átírták a tervezetet: nem megy ki, döntés sem születik', async () => {
    await rejectDraft(); const n = await outN();
    await chooseLead(tid, 'elutasit', dani);
    await q(`UPDATE drafts SET version = version + 1, body = body || ' x' WHERE thread_id = $1 AND status = 'aktiv'`, [tid]);
    await due(); expect((await leadChoiceTick()).failed).toBe(1);
    expect(await outN()).toBe(n); expect(await decisions()).toEqual([]);
  });
  it('vészleállításnál nem indítható, és a már várakozó sem megy ki', async () => {
    await rejectDraft(); const n = await outN();
    await chooseLead(tid, 'elutasit', dani); await due();
    await setStop('email', true, dani, 'teszt');
    expect(await leadChoiceTick()).toEqual({ ready: 0, sent: 0, failed: 0 });
    expect(await outN()).toBe(n); expect((await row()).status).toBe('varakozik');
    await undoLead(tid, dani);
    await expect(chooseLead(tid, 'elutasit', dani)).rejects.toThrow('vészleállítás');
  });
  it('„Kell” döntés után és nem adminként nem lehet', async () => {
    await expect(chooseLead(tid, 'elutasit', { id: dani.id, role: 'csapattag' })).rejects.toThrow('csak admin');
    const s = await q1<{ id: string }>(`SELECT id FROM publisher_scores WHERE thread_id = $1 LIMIT 1`, [tid]);
    await q(`INSERT INTO publisher_decisions (thread_id, score_id, decision, reason, gate_status, against_gate, snapshot, created_by) VALUES ($1, $2, 'kell', 'teszt', 'QA', true, '{}', $3)`, [tid, s!.id, dani.id]);
    await expect(chooseLead(tid, 'elutasit', dani)).rejects.toThrow('Kell');
  });
  it('már megválaszolt levelezésnél levél nem megy, csak a döntés rögzül', async () => {
    const n = await outN();
    await q(`UPDATE mail_threads SET state = 'megvalaszolva' WHERE id = $1`, [tid]);
    expect((await chooseLead(tid, 'elutasit', dani)).text).toContain('levél nem megy');
    await due(); await leadChoiceTick();
    expect(await outN()).toBe(n); expect(await decisions()).toEqual(['nem_kell']);
  });
});

describe('PC / VR címke', () => {
  it('bolti adatból vagy az adatlapról; ismeretlennél nem mond PC-t', () => {
    expect(platformOf(null, false, null, null).label).toBe('Platform nem ismert');
    expect(platformOf(null, false, 'egyeb', []).kind).toBe('ismeretlen');
    expect(platformOf({ vr: false }, false, null, null).label).toBe('PC');
    expect(platformOf({ vr: true, vrOnly: true }, false, 'vr', ['PC VR']).label).toBe('VR');
    expect(platformOf({ vr: true, vrOnly: false }, false, null, null).label).toBe('PC + VR');
    expect(platformOf(null, true, null, null).label).toBe('VR');
    expect(platformOf(null, false, 'mobil', ['Android']).label).toBe('Mobil');
  });
});
