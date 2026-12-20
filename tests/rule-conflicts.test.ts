import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { activateCategory, autoSendTick, autoWaiting, setThresholds } from '@/lib/autonomy';
import { CAT_LABEL, CATEGORIES } from '@/lib/autonomy-categories';
import { createRule, decideConflict, decideSuggestion, setRuleStatus, updateRule } from '@/lib/coach';
import { updateDraft } from '@/lib/inbox';
import { createIngestKey, pendingForChat } from '@/lib/ingest';
import { apiDenied } from '@/lib/permissions';
import { conflictCategories, conflictCheckForChat, conflictCheckNeeded, openConflicts, quoteIn, verifyConflictRefs } from '@/lib/rule-conflicts';
import { correctionsForChat, newCorrectionCount } from '@/lib/rule-suggest';
import { resetSendAsCache } from '@/lib/send';
import { GET as confGET, POST as confPOST } from '@/app/api/ingest/rule-conflicts/route';
import { GET as sugGET, POST as sugPOST } from '@/app/api/ingest/rule-suggestions/route';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';
import { scoreSeedPitches } from './_scored-pitches';

/**
 * Ütköző szabályok + szabályjavaslat a javításokból (V1.8 5.2; Dani 2026-12-19: „Mehet, álljon meg a küldés”).
 * Az ütközést a Claude jelzi szó szerinti idézettel – az app ellenőriz; nyitott ütközésnél az érintett témában nincs önálló küldés.
 */
type U = { id: string; role: 'admin' | 'csapattag' };
let dani: U, mark: U, key = '';
const req = (url: string, body?: unknown) => new Request(`http://x${url}`, { method: body ? 'POST' : 'GET',
  headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` }, body: body ? JSON.stringify(body) : undefined });
const STORE = CAT_LABEL.store_link;
const ver = async (id: string) => (await q1<{ version: number }>(`SELECT version FROM reply_rules WHERE id = $1`, [id]))!.version;
async function postConflicts(conflicts: unknown[], stamp?: string) {
  const s = stamp ?? (await (await confGET(req('/api/ingest/rule-conflicts'))).json() as { stamp: string }).stamp;
  const r = await confPOST(req('/api/ingest/rule-conflicts', { stamp: s, conflicts }));
  return { status: r.status, data: await r.json() as { accepted: number; results: { ok: boolean; reason?: string }[]; checkSaved: boolean } };
}
/** Két ütköző közös szabály a „store link” témára. */
async function pair(scopeB = STORE) {
  const a = await createRule(dani, { text: 'Always ask for the Steam store link in the first reply.', scope: STORE, kind: 'vallalati' });
  const b = await createRule(dani, { text: 'Never ask for a store link before we have played the build.', scope: scopeB, kind: 'vallalati' });
  return { a, b };
}
const conflict = (a: string, va: number, b: string, vb: number) => ({ ruleA: a, versionA: va, quoteA: 'ask for the Steam store link', ruleB: b, versionB: vb, quoteB: 'Never ask for a store link',
  explanation: 'Az egyik mindig kéri a store linket, a másik tiltja – ugyanannál a levélnél nem tartható be mindkettő.' });

beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  await scoreSeedPitches();
  resetSendAsCache();
  dani = (await q1<U>(`SELECT id, role FROM users WHERE email = 'dani@arctavia.games'`))!;
  mark = (await q1<U>(`SELECT id, role FROM users WHERE email = 'mark.ablonczy@arctavia.games'`))!;
  key = (await createIngestKey(dani.id, 'teszt')).key;
});
afterAll(closePool);

describe('ütközés jelzése (Claude → app ellenőriz)', () => {
  it('idézet, verzió, aktív állapot ellenőrizve; duplikáció nincs; az érintett témák a hatókörből', async () => {
    const { a, b } = await pair();
    const va = await ver(a), vb = await ver(b);
    const g = await (await confGET(req('/api/ingest/rule-conflicts'))).json() as { needed: boolean; companyRules: { id: string; version: number; text: string }[]; rules: unknown[] };
    expect(g.needed).toBe(true);
    expect(g.companyRules.map((r) => r.id).sort()).toEqual([a, b].sort());          // a szabálylista nem ütközik az utasításokkal (rules)
    expect(g.rules.every((r) => typeof r === 'string')).toBe(true);
    const bad = await postConflicts([
      { ...conflict(a, va, b, vb), quoteA: 'always send the build first' },      // nincs a szabályban
      { ...conflict(a, va + 1, b, vb) },                                           // rossz verzió
      { ...conflict(a, va, a, va) },                                               // ugyanaz kétszer
    ]);
    expect(bad.data.accepted).toBe(0);
    expect(bad.data.results.map((r) => r.reason)).toEqual(['Az idézet nem szerepel szó szerint a szabályban.', 'A szabály közben megváltozott – kérd le újra.', 'Ugyanaz a szabály kétszer.']);
    const ok = await postConflicts([conflict(a, va, b, vb)]);
    expect(ok.data.accepted).toBe(1);
    const c0 = conflict(a, va, b, vb);
    const again = await postConflicts([{ ...conflict(b, vb, a, va), quoteA: c0.quoteB, quoteB: c0.quoteA }]);   // fordított sorrendben is ugyanaz a pár
    expect(again.data.results[0].reason).toBe('Ez az ütközés már nyitott.');
    expect([...(await conflictCategories())]).toEqual(['store_link']);
    const open = await openConflicts();
    expect(open).toHaveLength(1);
    expect(open[0].a.text).toContain('Always ask');
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM notifications WHERE title = 'Két szabály ütközik' AND user_id = $1`, [dani.id]))!.n).toBe(1);
  });

  it('minden levélre szóló szabálynál minden téma megáll', async () => {
    const { a, b } = await pair('');
    await postConflicts([conflict(a, await ver(a), b, await ver(b))]);
    expect([...(await conflictCategories())].sort()).toEqual([...CATEGORIES].sort());
  });

  it('kikapcsolt vagy személyes szabály nem jelezhető; az ellenőrzés csak változás után kell', async () => {
    const { a, b } = await pair();
    expect(await conflictCheckNeeded()).toBe(true);
    await setRuleStatus(b, dani, 'inaktiv');
    const r = await postConflicts([conflict(a, await ver(a), b, await ver(b))]);
    expect(r.data.results[0].reason).toBe('Csak aktív közös szabályok ütközése jelezhető.');
    expect(r.data.checkSaved).toBe(true);
    expect(await conflictCheckNeeded()).toBe(false);
    expect((await pendingForChat() as unknown as { ruleConflicts: { needed: boolean } }).ruleConflicts.needed).toBe(false);
    await setRuleStatus(b, dani, 'aktiv');
    expect(await conflictCheckNeeded()).toBe(true);
    // ha közben változott egy szabály, az ujjlenyomat nem mentődik (a következő futás újranézi)
    const stale = (await conflictCheckForChat()).stamp;
    await updateRule(a, dani, { text: 'Always ask for the Steam store link in the first reply, politely.', scope: STORE, exceptions: '', expectVersion: await ver(a) });
    const r2 = await postConflicts([], stale);
    expect(r2.data.checkSaved).toBe(false);
    expect(await conflictCheckNeeded()).toBe(true);
  });
});

describe('nyitott ütközés megállítja az önálló küldést (Dani: „álljon meg a küldés”)', () => {
  async function liveStoreLink() {
    for (let i = 0; i < 20; i++) await q(`INSERT INTO autonomy_cases (category, source, verdict, critical, ref_id) VALUES ('store_link', 'proba', 'jo', false, gen_random_uuid())`);
    await activateCategory('store_link', dani);
    await setThresholds({ minCases: 20, minAcceptPct: 90, samplePct: 10, dailyLimit: 10, graceMinutes: 10 }, dani);
    const d = (await q1<{ id: string; thread_id: string }>(`SELECT d.id, d.thread_id FROM drafts d JOIN mail_threads t ON t.id = d.thread_id WHERE d.status = 'aktiv' AND t.subject ILIKE '%Lantern%'`))!;
    await q(`UPDATE drafts SET auto_category = 'store_link', updated_at = now() - interval '1 hour' WHERE id = $1`, [d.id]);
    return d;
  }
  const reasonsOf = async (threadId: string) => (await autoWaiting()).find((w) => w.threadId === threadId)?.reasons.map((r) => r.code) ?? [];

  it('a téma levele vár, amíg az admin nem dönt; „nem ütközik” után megy', async () => {
    const d = await liveStoreLink();
    const { a, b } = await pair();
    await postConflicts([conflict(a, await ver(a), b, await ver(b))]);
    expect(await reasonsOf(d.thread_id)).toEqual(['szabaly_utkozes']);     // egyedül ez tartja vissza
    expect(await autoSendTick()).toMatchObject({ sent: 0 });
    const k = (await openConflicts())[0];
    await expect(decideConflict(k.id, 'nem_utkozes', mark)).rejects.toThrow(/csak admin/);
    await decideConflict(k.id, 'nem_utkozes', dani);
    expect(await reasonsOf(d.thread_id)).not.toContain('szabaly_utkozes');
    expect(await conflictCategories()).toEqual(new Set());
    expect(await autoSendTick()).toMatchObject({ sent: 1 });
    // ugyanez a pár ugyanazzal a verzióval nem nyitható újra
    const r = await postConflicts([conflict(a, await ver(a), b, await ver(b))]);
    expect(r.data.results[0].reason).toBe('Erről a párról az admin már döntött: nem ütközik.');
  });

  it('más téma nem áll meg; a szabály átírása / kikapcsolása lezárja a jelzést', async () => {
    const d = await liveStoreLink();
    await q(`UPDATE drafts SET auto_category = 'elso_pitch' WHERE id = $1`, [d.id]);
    const { a, b } = await pair();
    await postConflicts([conflict(a, await ver(a), b, await ver(b))]);
    expect(await reasonsOf(d.thread_id)).not.toContain('szabaly_utkozes');
    await q(`UPDATE drafts SET auto_category = 'store_link' WHERE id = $1`, [d.id]);
    expect(await reasonsOf(d.thread_id)).toContain('szabaly_utkozes');
    await updateRule(b, dani, { text: 'Never ask for a store link before we have played the build, unless it is VR.', scope: STORE, exceptions: '', expectVersion: await ver(b) });
    expect(await openConflicts()).toEqual([]);
    expect((await q1<{ status: string }>(`SELECT status FROM rule_conflicts`))!.status).toBe('elavult');
    expect(await reasonsOf(d.thread_id)).not.toContain('szabaly_utkozes');
  });

  it('„1. kikapcsolása”: az 1. szabály inaktív, az ütközés megoldva, a többi jelzése lezárul', async () => {
    const { a, b } = await pair();
    const c = await createRule(dani, { text: 'Do not ask for the Steam store link in the first reply to Quest games.', scope: STORE, kind: 'vallalati' });
    await postConflicts([conflict(a, await ver(a), b, await ver(b)), { ...conflict(a, await ver(a), c, await ver(c)), quoteB: 'Do not ask for the Steam store link' }]);
    expect(await openConflicts()).toHaveLength(2);
    const k = (await openConflicts()).find((x) => x.b.id === b)!;
    await decideConflict(k.id, 'a_ki', dani);
    expect((await q1<{ status: string }>(`SELECT status FROM reply_rules WHERE id = $1`, [a]))!.status).toBe('inaktiv');
    expect((await q1<{ status: string; decision: string }>(`SELECT status, decision FROM rule_conflicts WHERE id = $1`, [k.id]))).toEqual({ status: 'megoldva', decision: 'a_ki' });
    expect(await openConflicts()).toEqual([]);
    await expect(decideConflict(k.id, 'b_ki', dani)).rejects.toThrow(/már döntöttek/);
  });
});

describe('javaslatnál jelzett ütközés', () => {
  it('csak a szó szerint ellenőrzött hivatkozás marad; bekapcsoláskor nyitott ütközés lesz', async () => {
    const a = await createRule(dani, { text: 'Always ask for the Steam store link in the first reply.', scope: STORE, kind: 'vallalati' });
    const a2 = await createRule(dani, { text: 'Ask for a gameplay trailer in every first reply.', scope: STORE, kind: 'vallalati' });
    const newText = 'Never ask for a store link before we have played the build.';
    const refs = await verifyConflictRefs(newText, [
      { ruleId: a, quote: 'ask for the Steam store link', newQuote: 'Never ask for a store link', explanation: 'Ellentmond a store link kérésének.' },
      { ruleId: a2, quote: 'ask for a demo video', newQuote: 'Never ask for a store link', explanation: 'Nem szerepel ilyen a szabályban.' },
      { ruleId: a2, quote: 'gameplay trailer in every', newQuote: 'played the build quickly', explanation: 'Az új szabályban nincs ilyen rész.' },
    ]);
    expect(refs).toHaveLength(1);
    expect(refs[0]).toMatchObject({ ruleId: a, version: await ver(a) });
    const s = (await q1<{ id: string }>(`INSERT INTO reply_rules (text, scope, kind, status, proposed_by, conflicts) VALUES ($1, $2, 'vallalati', 'javaslat', 'ai', $3) RETURNING id`,
      [newText, STORE, JSON.stringify(refs)]))!.id;
    await expect(decideSuggestion(s, 'kozos', mark)).rejects.toThrow(/dönt/);
    await decideSuggestion(s, 'kozos', dani);
    const open = await openConflicts();
    expect(open).toHaveLength(1);
    expect(open[0].source).toBe('javaslat');
    expect(quoteIn('NEVER  ask for a store link', newText)).toBe(true);
  });
});

describe('szabályjavaslat ismétlődő javításból', () => {
  async function twoEdits() {
    const ds = await q<{ id: string; version: number; body: string; to_addrs: string[]; cc_addrs: string[]; reply_all: boolean; thread_id: string }>(
      `SELECT d.id, d.version, d.body, d.to_addrs, d.cc_addrs, d.reply_all, d.thread_id FROM drafts d JOIN mail_threads t ON t.id = d.thread_id WHERE d.status = 'aktiv' AND NOT t.internal ORDER BY t.subject LIMIT 3`);
    expect(ds.length).toBeGreaterThanOrEqual(2);
    for (const d of ds.slice(0, 2))
      await updateDraft(d.id, d.version, { body: `${d.body}\n\nCould you also share a short gameplay video?`, to: d.to_addrs, cc: d.cc_addrs, replyAll: d.reply_all }, dani.id);
    return ds;
  }
  async function postSug(suggestions: unknown[]) {
    const g = await (await sugGET(req('/api/ingest/rule-suggestions'))).json() as { until: string };
    const r = await sugPOST(req('/api/ingest/rule-suggestions', { until: g.until, suggestions }));
    return { status: r.status, data: await r.json() as { accepted: number; results: { ok: boolean; id?: string; reason?: string }[] } };
  }

  it('a javítások listája: AI-szöveg + kézi változat; 2 különböző levelezés kell, szó szerinti, javításra mutató idézettel', async () => {
    expect(await newCorrectionCount()).toBe(0);
    const ds = await twoEdits();
    expect(await newCorrectionCount()).toBe(2);
    const c = await correctionsForChat();
    expect(c.needed).toBe(true);
    expect(c.edits).toHaveLength(2);
    expect(c.edits[0].humanText).toContain('gameplay video');
    expect(c.edits[0].aiText).not.toContain('gameplay video');
    const [e1, e2] = c.edits;
    const rule = { text: 'In the first reply always ask for a short gameplay video.', scope: '', exceptions: '' };
    const r = await postSug([
      { ...rule, evidence: [{ kind: 'edit', id: e1.id, quote: 'share a short gameplay video' }, { kind: 'edit', id: e1.id, quote: 'Could you also share' }] },    // ugyanaz a levelezés
      { ...rule, evidence: [{ kind: 'edit', id: e1.id, quote: 'share a short gameplay video' }, { kind: 'edit', id: e2.id, quote: e2.aiText.replace(/\s+/g, ' ').trim().slice(0, 30) }] },  // a 2. idézet mindkét változatban benne van → nem javítás
      { ...rule, evidence: [{ kind: 'edit', id: e1.id, quote: 'share a short gameplay video' }, { kind: 'edit', id: e2.id, quote: 'Could you also share a short' }] },
      { ...rule, evidence: [{ kind: 'edit', id: e1.id, quote: 'share a short gameplay video' }, { kind: 'edit', id: e2.id, quote: 'Could you also share a short' }] },   // duplikáció
    ]);
    expect(r.data.results.map((x) => x.ok)).toEqual([false, false, true, false]);
    expect(r.data.results[3].reason).toBe('Ilyen szabály (vagy javaslat) már van.');
    const s = (await q1<{ status: string; kind: string; owner_id: string | null; evidence: { threadId: string }[] }>(`SELECT status, kind, owner_id, evidence FROM reply_rules WHERE id = $1`, [r.data.results[2].id]))!;
    expect(s).toMatchObject({ status: 'javaslat', kind: 'vallalati', owner_id: null });
    expect(new Set(s.evidence.map((e) => e.threadId)).size).toBe(2);
    expect(await newCorrectionCount()).toBe(0);                     // a feldolgozott időszak mentve
    // csak admin kapcsolhatja be; magától nem aktív
    await expect(decideSuggestion(r.data.results[2].id!, 'kozos', mark)).rejects.toThrow(/dönt/);
    await decideSuggestion(r.data.results[2].id!, 'kozos', dani);
    expect((await q1<{ status: string }>(`SELECT status FROM reply_rules WHERE id = $1`, [r.data.results[2].id]))!.status).toBe('aktiv');
  });

  it('formátumhiba: 400; egy bizonyítékkal nem fogadható el', async () => {
    const r = await sugPOST(req('/api/ingest/rule-suggestions', { until: new Date().toISOString(), suggestions: [{ text: 'Rövid szabály szöveg', evidence: [{ kind: 'edit', id: 'x'.repeat(20), quote: 'egy idézet itt' }] }] }));
    expect(r.status).toBe(400);
  });
});

describe('jogosultság és a chat-feed', () => {
  it('Közreműködő / Olvasó nem dönthet ütközésről; a pendingben ott a két új feladat', () => {
    expect(apiDenied({ role: 'kozremukodo' }, 'POST', '/api/rules/conflicts/x')).toBeTruthy();
    expect(apiDenied({ role: 'olvaso', areas: ['levelek'] } as never, 'POST', '/api/rules/conflicts/x')).toBeTruthy();
    expect(apiDenied({ role: 'csapattag' }, 'POST', '/api/rules/conflicts/x')).toBeNull();     // a döntést a decideConflict tiltja (csak admin)
  });
  it('pending: ruleConflicts + ruleSuggestions', async () => {
    const p = await pendingForChat() as unknown as { ruleConflicts: { needed: boolean; fetch: string }; ruleSuggestions: { newCorrections: number; fetch: string } };
    expect(p.ruleConflicts.fetch).toBe('/api/ingest/rule-conflicts');
    expect(p.ruleSuggestions).toMatchObject({ newCorrections: 0, fetch: '/api/ingest/rule-suggestions' });
  });
});
