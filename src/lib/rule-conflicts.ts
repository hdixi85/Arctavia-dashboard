import { z } from 'zod';
import { audit } from './audit';
import type { Category } from './autonomy-categories';
import { categoriesForScopes } from './autonomy-reset';
import { q, q1, tx, type Tx } from './db';
import { pushToUsers } from './push';

/**
 * Ütköző közös szabályok (V1.8 5.2: „konfliktusjelzés”; 22.: „ütköző szabály megállítja az automatizációt”).
 * Dani döntése (2026-12-19): „álljon meg a küldés” – amíg egy ütközés nyitott, az érintett témá(k)ban nincs önálló küldés;
 * ha az egyik szabály minden levélre szól (vagy a hatóköre nem egy téma neve), minden témában.
 *
 * Hogy két szabály ellentmond-e, azt a Claude dönti el (külső AI mód), de csak szó szerinti idézettel mindkét szabályból –
 * az app ellenőrzi az idézetet, a szabály állapotát és verzióját. Ha bármelyik szabály közben változik, a jelzés magától lezárul
 * („elavult”), és a következő ellenőrzés újranézi. Döntés (kikapcsolás / „nem ütközik”) csak admin.
 */

/** Összehasonlításhoz: kisbetű, egyforma idézőjelek / kötőjelek, egy szóköz. */
export function normText(s: string): string {
  return s.toLowerCase().replace(/[„”“"«»]/g, '"').replace(/[’‘`´]/g, "'").replace(/[–—]/g, '-').replace(/\s+/g, ' ').trim();
}
/** Szó szerinti idézet-e (legalább 8 karakter, a normalizált szövegben benne van). */
export function quoteIn(quote: string, text: string): boolean {
  const qn = normText(quote);
  return qn.length >= 8 && normText(text).includes(qn);
}

export const CONFLICT_CHECK_KEY = 'rule_conflict_checked';

/** Az aktív közös szabályok „ujjlenyomata” (azonosító + verzió): ha bármelyik változik (szöveg, ki- / bekapcsolás, új aktív szabály), újra kell nézni. Új javaslat nem számít. */
export async function rulesStamp(c?: Tx): Promise<string> {
  const sql = `SELECT count(*)::text || '|' || coalesce(md5(string_agg(id::text || ':' || version::text, ',' ORDER BY id)), '-') AS s FROM reply_rules WHERE kind = 'vallalati' AND status = 'aktiv'`;
  return c ? (await c.query<{ s: string }>(sql)).rows[0].s : (await q1<{ s: string }>(sql))!.s;
}

type ActiveRule = { id: string; version: number; text: string; scope: string; exceptions: string };
const activeRules = () => q<ActiveRule>(`SELECT id, version, text, scope, exceptions FROM reply_rules WHERE kind = 'vallalati' AND status = 'aktiv' ORDER BY approved_at NULLS LAST, created_at`);

/** Kell-e ellenőrzés (a pendingben csak ez a jelzés megy). */
export async function conflictCheckNeeded(): Promise<boolean> {
  const saved = await q1<{ value: { stamp?: string } }>(`SELECT value FROM app_settings WHERE key = $1`, [CONFLICT_CHECK_KEY]);
  const n = (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM reply_rules WHERE kind = 'vallalati' AND status = 'aktiv'`))!.n;
  return n >= 2 && saved?.value?.stamp !== (await rulesStamp());
}

/** A Claude-nak: az aktív közös szabályok + a már eldöntött („nem ütközik”) és a nyitott párok, hogy ne jelezze újra. */
export async function conflictCheckForChat() {
  const stamp = await rulesStamp();
  const rules = await activeRules();
  const decided = await q<{ ruleA: string; versionA: number; ruleB: string; versionB: number; status: string }>(
    `SELECT rule_a AS "ruleA", version_a AS "versionA", rule_b AS "ruleB", version_b AS "versionB", status FROM rule_conflicts WHERE status IN ('nyitott', 'nem_utkozes')`);
  return { needed: await conflictCheckNeeded(), stamp, companyRules: rules, alreadyKnown: decided };
}

export const ConflictIngest = z.object({
  stamp: z.string().min(1).max(80),
  conflicts: z.array(z.object({
    ruleA: z.string().uuid(), versionA: z.number().int().positive(), quoteA: z.string().trim().min(8).max(300),
    ruleB: z.string().uuid(), versionB: z.number().int().positive(), quoteB: z.string().trim().min(8).max(300),
    explanation: z.string().trim().min(10).max(600),
  })).max(20),
});

/** Egy pár ellenőrzése: mindkét szabály aktív közös szabály, a verzió stimmel, az idézet szó szerint benne van. */
async function verifyPair(c: Tx, a: { id: string; version: number; quote: string }, b: { id: string; version: number; quote: string }): Promise<{ ok: true; cats: Category[] } | { ok: false; reason: string }> {
  if (a.id === b.id) return { ok: false, reason: 'Ugyanaz a szabály kétszer.' };
  const rows = (await c.query<ActiveRule & { kind: string; status: string }>(`SELECT id, version, text, scope, exceptions, kind, status FROM reply_rules WHERE id = ANY($1)`, [[a.id, b.id]])).rows;
  const ra = rows.find((r) => r.id === a.id), rb = rows.find((r) => r.id === b.id);
  if (!ra || !rb) return { ok: false, reason: 'Nincs ilyen szabály.' };
  for (const [r, x] of [[ra, a], [rb, b]] as const) {
    if (r.kind !== 'vallalati' || r.status !== 'aktiv') return { ok: false, reason: 'Csak aktív közös szabályok ütközése jelezhető.' };
    if (r.version !== x.version) return { ok: false, reason: 'A szabály közben megváltozott – kérd le újra.' };
    if (!quoteIn(x.quote, `${r.text} ${r.exceptions}`)) return { ok: false, reason: 'Az idézet nem szerepel szó szerint a szabályban.' };
  }
  return { ok: true, cats: categoriesForScopes([ra.scope, rb.scope]) };
}

/** Nyitott ütközés felvétele (ha ez a pár már nyitott, nem duplikál; ha ugyanezekkel a verziókkal „nem ütközik” lett, nem nyitja újra). */
export async function insertConflict(c: Tx, a: { id: string; version: number; quote: string }, b: { id: string; version: number; quote: string }, explanation: string,
  source: 'ellenorzes' | 'javaslat'): Promise<{ ok: boolean; reason?: string; id?: string }> {
  const v = await verifyPair(c, a, b);
  if (!v.ok) return v;
  const dismissed = (await c.query(`SELECT 1 FROM rule_conflicts WHERE status = 'nem_utkozes' AND ((rule_a = $1 AND version_a = $2 AND rule_b = $3 AND version_b = $4) OR (rule_a = $3 AND version_a = $4 AND rule_b = $1 AND version_b = $2))`,
    [a.id, a.version, b.id, b.version])).rowCount;
  if (dismissed) return { ok: false, reason: 'Erről a párról az admin már döntött: nem ütközik.' };
  const ins = await c.query<{ id: string }>(`INSERT INTO rule_conflicts (rule_a, rule_b, version_a, version_b, quote_a, quote_b, explanation, categories, source)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT DO NOTHING RETURNING id`, [a.id, b.id, a.version, b.version, a.quote, b.quote, explanation, v.cats, source]);
  if (!ins.rowCount) return { ok: false, reason: 'Ez az ütközés már nyitott.' };
  return { ok: true, id: ins.rows[0].id };
}

/** A Claude ellenőrzésének betöltése. Az ujjlenyomat csak akkor kerül mentésre, ha közben nem változott szabály (különben újra kell nézni). */
export async function ingestConflicts(input: z.infer<typeof ConflictIngest>, keyId: string) {
  const results: { i: number; ok: boolean; reason?: string }[] = [];
  const saved = await tx(async (c) => {
    for (const [i, x] of input.conflicts.entries()) {
      const r = await insertConflict(c, { id: x.ruleA, version: x.versionA, quote: x.quoteA }, { id: x.ruleB, version: x.versionB, quote: x.quoteB }, x.explanation, 'ellenorzes');
      results.push({ i, ok: r.ok, ...(r.reason ? { reason: r.reason } : {}) });
    }
    const cur = await rulesStamp(c);
    if (cur !== input.stamp) return false;
    await c.query(`INSERT INTO app_settings (key, value, updated_at) VALUES ($1, $2, now()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
      [CONFLICT_CHECK_KEY, JSON.stringify({ stamp: cur, at: new Date().toISOString() })]);
    return true;
  });
  const accepted = results.filter((r) => r.ok).length;
  if (accepted) await notifyAdmins('Két szabály ütközik', `${accepted} új ütközés a közös szabályok között – amíg nem döntesz, az érintett témákban nem megy ki levél magától.`);
  await audit({ action: 'ingest_rule_conflicts', entityType: 'ingest_key', entityId: keyId, details: { sent: input.conflicts.length, accepted: results.filter((r) => r.ok).length, saved } });
  return { ok: true, accepted: results.filter((r) => r.ok).length, results, checkSaved: saved, ...(saved ? {} : { note: 'Közben változott egy szabály – a következő futás újra ellenőriz.' }) };
}

/** Ha egy szabály változik (szöveg, állapot, visszaállítás), a rá vonatkozó nyitott jelzés lezárul – a következő ellenőrzés újranézi. */
export async function staleConflictsFor(c: Tx, ruleId: string) {
  await c.query(`UPDATE rule_conflicts SET status = 'elavult', decided_at = now() WHERE status = 'nyitott' AND (rule_a = $1 OR rule_b = $1)`, [ruleId]);
}

/** Csak az érvényes nyitott ütközés számít: mindkét szabály aktív, és a jelzés óta nem változott. */
const VALID_OPEN = `c.status = 'nyitott' AND ra.status = 'aktiv' AND rb.status = 'aktiv' AND ra.version = c.version_a AND rb.version = c.version_b`;

export type OpenConflict = { id: string; categories: string[]; explanation: string; source: string; created_at: string;
  a: { id: string; text: string; scope: string; version: number; quote: string }; b: { id: string; text: string; scope: string; version: number; quote: string } };

export async function openConflicts(): Promise<OpenConflict[]> {
  const rows = await q<{ id: string; categories: string[]; explanation: string; source: string; created_at: string; a_id: string; a_text: string; a_scope: string; a_version: number; quote_a: string;
    b_id: string; b_text: string; b_scope: string; b_version: number; quote_b: string }>(
    `SELECT c.id, c.categories, c.explanation, c.source, c.created_at, ra.id AS a_id, ra.text AS a_text, ra.scope AS a_scope, ra.version AS a_version, c.quote_a,
            rb.id AS b_id, rb.text AS b_text, rb.scope AS b_scope, rb.version AS b_version, c.quote_b
       FROM rule_conflicts c JOIN reply_rules ra ON ra.id = c.rule_a JOIN reply_rules rb ON rb.id = c.rule_b WHERE ${VALID_OPEN} ORDER BY c.created_at`);
  return rows.map((r) => ({ id: r.id, categories: r.categories, explanation: r.explanation, source: r.source, created_at: r.created_at,
    a: { id: r.a_id, text: r.a_text, scope: r.a_scope, version: r.a_version, quote: r.quote_a }, b: { id: r.b_id, text: r.b_text, scope: r.b_scope, version: r.b_version, quote: r.quote_b } }));
}

export const openConflictCount = async (): Promise<number> => (await q1<{ n: number }>(
  `SELECT count(*)::int AS n FROM rule_conflicts c JOIN reply_rules ra ON ra.id = c.rule_a JOIN reply_rules rb ON rb.id = c.rule_b WHERE ${VALID_OPEN}`))!.n;

/** Az önálló küldést megállító témák (az érvényes nyitott ütközésekből). */
export async function conflictCategories(): Promise<Set<Category>> {
  const rows = await q<{ cats: string[] }>(`SELECT c.categories AS cats FROM rule_conflicts c JOIN reply_rules ra ON ra.id = c.rule_a JOIN reply_rules rb ON rb.id = c.rule_b WHERE ${VALID_OPEN}`);
  return new Set(rows.flatMap((r) => r.cats) as Category[]);
}

/** A „Mit változtassak?”-ból / a javításokból jött szabályjavaslat ütközés-jelzése: csak a szó szerint ellenőrzött hivatkozás marad meg. */
export const ConflictRef = z.object({ ruleId: z.string().uuid(), quote: z.string().trim().min(8).max(300), newQuote: z.string().trim().min(8).max(300), explanation: z.string().trim().min(10).max(600) });
export type StoredConflictRef = { ruleId: string; version: number; quote: string; newQuote: string; explanation: string; ruleText: string };

export async function verifyConflictRefs(newText: string, refs: z.infer<typeof ConflictRef>[] | undefined): Promise<StoredConflictRef[]> {
  const out: StoredConflictRef[] = [];
  for (const r of refs ?? []) {
    const rule = await q1<{ version: number; text: string; exceptions: string }>(`SELECT version, text, exceptions FROM reply_rules WHERE id = $1 AND kind = 'vallalati' AND status = 'aktiv'`, [r.ruleId]);
    if (!rule || !quoteIn(r.quote, `${rule.text} ${rule.exceptions}`) || !quoteIn(r.newQuote, newText)) continue;
    if (out.some((o) => o.ruleId === r.ruleId)) continue;
    out.push({ ruleId: r.ruleId, version: rule.version, quote: r.quote, newQuote: r.newQuote, explanation: r.explanation, ruleText: rule.text });
  }
  return out.slice(0, 5);
}

/** Értesítés az adminoknak (app + push) – ütközésnél és új szabályjavaslatnál. Hiba nem állítja meg a betöltést. */
export async function notifyAdmins(title: string, body: string, url = '/levelek/szabalyok') {
  const admins = (await q<{ id: string }>(`SELECT id FROM users WHERE active AND role = 'admin'`)).map((x) => x.id);
  if (!admins.length) return;
  await q(`INSERT INTO notifications (user_id, title, body, url) SELECT unnest($1::uuid[]), $2, $3, $4`, [admins, title, body, url]).catch(() => {});
  await pushToUsers(admins, { title, body, url }).catch(() => {});
}
