import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { humanDecisions } from '@/lib/decisions';
import { eveningReportTick, recentEveningReports } from '@/lib/evening-report';
import { items, kpiList, kpis, overview, readyDrafts } from '@/lib/overview';
import { apiDenied } from '@/lib/permissions';
import { dailySummary } from '@/lib/summary';
import { waitingItems } from '@/lib/waiting';
import { OwnersIn, setWaitingOwners, waitingOwners } from '@/lib/waiting-owners';
import { isMine, topicOf, type TopicInput, type Viewer, WAITING_TOPICS } from '@/lib/waiting-topics';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';
import { scoreSeedPitches } from './_scored-pitches';

/** Dani 2026-12-28: „Mehet a Rád vár személyre szólóan” → „Téma szerint magától”: témánként egy ember, a többi az adminnál marad, és semmi nem vész el. */
let dani: Viewer, kata: Viewer;
beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false); await seed(false); await scoreSeedPitches();
  dani = (await q1<Viewer>(`SELECT id, role FROM users WHERE email = 'dani@arctavia.games'`))!;
  await q(`UPDATE users SET active = false WHERE role = 'csapattag'`);
  kata = (await q1<Viewer>(`INSERT INTO users (email, name, password_hash, role) VALUES ('kata@example.test', 'Teszt Kata', 'x', 'csapattag') RETURNING id, role`))!;
}, 30000);
afterAll(closePool);
const T = (o: Partial<TopicInput> = {}): TopicInput => ({ codes: [], category: null, mailKind: null, isPitch: false, hasGame: false, projectKind: null, ...o });
const ids = async (u?: Viewer, others = false) => (await kpiList('dontes', u, { others })).map((r) => `${r.type}:${r.id}`).sort();

describe('téma', () => {
  it('minden levél pontosan egy témába esik; a szerződés / pénz mindent megelőz', () => {
    expect(topicOf(T({ codes: ['jogi'], category: 'creator_rutin', projectKind: 'futo' }))).toBe('szerzodes');
    expect(topicOf(T({ codes: ['penzugy'], isPitch: true }))).toBe('szerzodes');
    expect(topicOf(T({ mailKind: 'befektetes' }))).toBe('szerzodes');
    expect(topicOf(T({ category: 'qa_visszajelzes', hasGame: true }))).toBe('teszt');
    expect(topicOf(T({ mailKind: 'sajto', hasGame: true }))).toBe('creator');
    expect(topicOf(T({ projectKind: 'futo', hasGame: true }))).toBe('projekt');
    expect(topicOf(T({ projectKind: 'asztalon' }))).toBe('jatek');
    expect(topicOf(T({ isPitch: true, codes: ['nincs_tema'] }))).toBe('jatek');
    expect(topicOf(T({ mailKind: 'rendezveny' }))).toBe('egyeb');
  });
  it('gazda nélküli téma csak az adminé', () => {
    for (const t of WAITING_TOPICS) expect([isMine(t, dani, {}), isMine(t, kata, {})]).toEqual([true, false]);
    const o = { creator: { id: kata.id, name: 'Kata' } };
    expect([isMine('creator', dani, o), isMine('creator', kata, o), isMine('jatek', dani, o)]).toEqual([false, true, true]);
  });
});

describe('Rád vár', () => {
  it('beállítás nélkül minden az adminnál van, mint eddig; a csapattagnál semmi, de látja, hogy másnál vár', async () => {
    const all = await kpis(), d = await kpis(dani), k = await kpis(kata);
    expect(all.decisions).toBeGreaterThan(1);
    expect(d).toEqual({ ...all, others: 0 });
    expect(k).toMatchObject({ decisions: 0, projectDecisions: 0, others: all.decisions, claude: all.claude });
    expect(await ids(kata)).toEqual([]);
    expect(await ids(kata, true)).toEqual(await ids());
  });
  it('kiosztás után: a két lista együtt pontosan a teljes, átfedés nélkül; csempe = lista; a kártyák, a „Minden OK” és az összefoglaló is a sajátot mutatja', async () => {
    const one = [...(await humanDecisions()).keys()][0], full = await ids();
    await q(`UPDATE mail_threads SET mail_kind = 'creator', project_id = NULL WHERE id = $1`, [one]);
    await q(`UPDATE drafts SET risk_flags = '{}', tags = '{}', source = 'ai', edited = false, decision_deadline = NULL WHERE thread_id = $1 AND status = 'aktiv'`, [one]);
    expect((await humanDecisions()).get(one)?.topic).toBe('creator');
    await setWaitingOwners({ creator: kata.id, projekt: kata.id }, dani.id);
    const d = await ids(dani), k = await ids(kata);
    expect(k).toContain(`level:${one}`); expect(d).not.toContain(`level:${one}`);
    expect(k.some((x) => x.startsWith('dontes:'))).toBe(true); expect(d.some((x) => x.startsWith('dontes:'))).toBe(false);
    expect([...d, ...k].sort()).toEqual(full);
    expect(await ids(dani, true)).toEqual(k); expect(await ids(kata, true)).toEqual(d);
    for (const [u, l, o] of [[dani, d, k], [kata, k, d]] as const) expect(await kpis(u)).toMatchObject({ decisions: l.length, others: o.length });
    expect((await kpiList('dontes', dani, { others: true })).every((r) => r.owner === 'Teszt Kata')).toBe(true);
    expect((await kpiList('dontes', kata, { others: true })).every((r) => r.owner === 'Admin')).toBe(true);
    // másnál váró levél se „Rád vár”-ként, se „A Claude intézi”-ként nem jelenik meg
    expect((await items(200, dani)).some((x) => x.id === one)).toBe(false);
    expect((await items(200, kata)).find((x) => x.id === one)?.decision).toBeTruthy();
    expect((await kpiList('claude', dani)).some((x) => x.id === one)).toBe(false);
    const draft = (await q1<{ id: string }>(`SELECT id FROM drafts WHERE thread_id = $1 AND status = 'aktiv'`, [one]))!.id;
    await q(`UPDATE mail_threads SET state = 'valaszra_var', category = 'normal', hidden_at = NULL, no_reply_suggested = false, spam_verdict = NULL WHERE id = $1`, [one]);
    expect((await readyDrafts()).ids).toContain(draft);
    const od = await overview({ admin: true, user: dani }), ok = await overview({ user: kata });
    expect(od.ready!.ids).not.toContain(draft); expect(ok.ready!.ids).toContain(draft);
    expect(od.exec!.waiting.lines.some((x) => x.threadId === one)).toBe(false);
    expect(od.exec!.text).toContain(`Másnál ${od.kpis.others} döntés vár.`);
    expect(ok.exec!.waiting.lines.filter((x) => x.kind === 'human').length).toBe(ok.kpis.decisions - ok.kpis.projectDecisions);
    expect(od.stale).toBe(ok.stale);                                       // a közös összefoglaló nem lesz megtekintőnként elavult
  });
  it('„Még rád vár”: a creator-megkeresések és a tesztre javasolt játékok is a téma gazdájánál', async () => {
    const g = (await q1<{ id: string }>(`INSERT INTO games (name, norm_name) VALUES ('Kitalált Játék', 'kitalalt jatek') RETURNING id`))!.id;
    await q(`DELETE FROM qa_suggestions`);
    await q(`INSERT INTO qa_suggestions (game_id, access, build_url) VALUES ($1, 'link', 'https://example.com/build')`, [g]);
    const keys = async (u: Viewer) => (await waitingItems(u)).map((x) => x.key);
    expect(await keys(dani)).toContain('tesztre'); expect(await keys(kata)).not.toContain('tesztre');
    await setWaitingOwners({ teszt: kata.id }, dani.id);
    expect(await keys(dani)).not.toContain('tesztre'); expect(await keys(kata)).toContain('tesztre');
  });
});

describe('„Még rád vár”: szabály-ütközés és spam (Dani 2026-12-28: külön „Döntések” képernyő helyett)', () => {
  it('a spam-gyanú száma a Spam-ellenőrzés listája, a „Minden egyéb” gazdájánál; eldöntve eltűnik', async () => {
    await q(`DELETE FROM spam_candidates`); await q(`UPDATE mail_threads SET spam_verdict = NULL`);
    const spam = async (u: Viewer) => (await waitingItems(u)).find((x) => x.key === 'spam');
    expect(await spam(dani)).toBeUndefined();
    await q(`INSERT INTO spam_candidates (provider, provider_thread_id, from_addr, from_name, subject, snippet, legit, reason) VALUES ('demo','sp1','a@kitalalt.example','A','x','x',true,'valódi'), ('demo','sp2','b@kitalalt.example','B','x','x',NULL,'a Claude még nézi')`);
    await q(`UPDATE mail_threads SET spam_verdict = 'ketes', spam_reason = 'teszt', spam_decided = NULL WHERE id = (SELECT id FROM mail_threads WHERE category = 'normal' AND hidden_at IS NULL LIMIT 1)`);
    expect(await spam(dani)).toMatchObject({ n: 2, href: '/levelek?f=spam' }); expect(await spam(kata)).toBeUndefined();
    await setWaitingOwners({ egyeb: kata.id }, dani.id);
    expect(await spam(dani)).toBeUndefined(); expect((await spam(kata))?.n).toBe(2);
    await q(`UPDATE spam_candidates SET status = 'spam'`); await q(`UPDATE mail_threads SET spam_decided = 'nem_spam'`);
    expect(await spam(kata)).toBeUndefined();
  });
  it('a nyitott szabály-ütközés csak adminnál; ha a szabály változott, már nem vár', async () => {
    const rule = async (t: string) => (await q1<{ id: string; version: number }>(`INSERT INTO reply_rules (kind, text, status, approved_by) VALUES ('vallalati', $1, 'aktiv', $2) RETURNING id, version`, [t, dani.id]))!;
    const a = await rule('Always ask for the Steam link.'), b = await rule('Never ask for a store link.');
    await q(`INSERT INTO rule_conflicts (rule_a, rule_b, version_a, version_b, quote_a, quote_b, explanation, categories, source) VALUES ($1,$2,$3,$4,'x','y','ellentmond','{}','ellenorzes')`, [a.id, b.id, a.version, b.version]);
    const n = async (u: Viewer) => (await waitingItems(u)).find((x) => x.key === 'utkozes')?.n;
    expect(await n(dani)).toBe(1); expect(await n(kata)).toBeUndefined();
    await q(`UPDATE reply_rules SET version = version + 1 WHERE id = $1`, [a.id]);
    expect(await n(dani)).toBeUndefined();
  });
});

describe('beállítás', () => {
  it('csak admin; csak aktív Admin / Csapattag kaphat témát; részleges mentés; eltávolított embertől visszakerül az adminhoz', async () => {
    expect(apiDenied({ role: 'csapattag' }, 'PUT', '/api/settings/waiting-owners')).toBeTruthy();
    expect(apiDenied({ role: 'admin' }, 'PUT', '/api/settings/waiting-owners')).toBeNull();
    expect(OwnersIn.safeParse({ owners: { nincs_ilyen: kata.id } }).success).toBe(false);
    expect(OwnersIn.safeParse({ owners: { creator: 'x' } }).success).toBe(false);
    await expect(setWaitingOwners({ creator: randomUUID() }, dani.id)).rejects.toThrow('aktív Admin vagy Csapattag');
    await setWaitingOwners({ creator: kata.id }, dani.id); await setWaitingOwners({ projekt: kata.id }, dani.id);
    expect(Object.keys(await waitingOwners()).sort()).toEqual(['creator', 'projekt']);
    await setWaitingOwners({ creator: null }, dani.id);
    expect(Object.keys(await waitingOwners())).toEqual(['projekt']);
    for (const s of [`role = 'tesztelo'`, `role = 'csapattag', active = false`]) {
      await q(`UPDATE users SET ${s} WHERE id = $1`, [kata.id]);
      expect(await waitingOwners()).toEqual({});
      expect((await kpis(dani)).others).toBe(0);
    }
  });
});

describe('értesítések', () => {
  const body = async (title: string, u: Viewer) => (await q1<{ body: string }>(`SELECT body FROM notifications WHERE title = $1 AND user_id = $2`, [title, u.id]))!.body;
  it('a napi összefoglalóban és az esti jelentésben mindenki a saját számát kapja', async () => {
    await setWaitingOwners({ projekt: kata.id }, dani.id);
    const d = await kpis(dani), k = await kpis(kata);
    expect(k.projectDecisions).toBeGreaterThan(0);
    expect((await dailySummary(new Date('2026-12-28T09:00:00Z'))).sent).toBe(true);
    expect(await body('Napi összefoglaló', dani)).toContain(`${d.decisions - d.projectDecisions} levél vár rád`);
    expect(await body('Napi összefoglaló', kata)).toContain(`${k.decisions - k.projectDecisions} levél vár rád`);
    expect((await eveningReportTick(new Date('2026-12-28T18:00:00Z'))).sent).toBe(true);
    for (const [u, x] of [[dani, d], [kata, k]] as const) {
      const r = (await recentEveningReports(1, u.id))[0];
      expect(r.data).toMatchObject({ decisions: x.decisions, decisionsProject: x.projectDecisions });
      expect(r.data).not.toHaveProperty('byUser');
      expect(await body('🌙 Esti jelentés', u)).toBe(r.headline);
    }
  });
});
