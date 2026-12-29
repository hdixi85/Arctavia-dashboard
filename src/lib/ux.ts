import { cache } from 'react';
import { z } from 'zod';
import { audit } from './audit';
import { q, q1 } from './db';
import { ConflictError } from './errors';
import { budapestDay } from './time';
import { budapestParts, fromBudapest } from './tz';
import { type Case, type Finding, type GoalStat, goalLabel, goalStats, KEEP_DAYS, rank, type StuckKind, type UxRow } from './ux-analysis';
import { elemText, KIND_TEXT, knownText, pageText, RESULT_TEXT } from './ux-labels';
import { ACT_WORDS, cleanElem, maskPath, UX_KINDS, UX_RESULTS, type UxKind } from './ux-shared';
import { reportWeek } from './weekly-report';

/**
 * Használhatósági mérés (Dani 2026-12-29: „nezze hogy melyik gomb utan mit nyomtunk … es az alapjan tudnank a UXen javitani” → „Igen, add át a UX szálnak”).
 * Saját adatbázis, külső szolgáltatás nélkül. A felhasználóhoz nem kötjük, csak a szerepét tároljuk. Alapból KI: Dani kapcsolja be, miután szólt a tesztelőnek.
 */
const KEY = 'ux.recording', DAILY = 'ux.daily', WEEK = 'ux.week', DAY = 'ux.day', READY = '07:00';

export const uxEnabled = cache(async (): Promise<boolean> => (await q1<{ value: { enabled?: boolean } }>(`SELECT value FROM app_settings WHERE key = $1`, [KEY]))?.value?.enabled === true);
export async function setUxEnabled(enabled: boolean, u: { id: string; role: string }): Promise<void> {
  if (u.role !== 'admin') throw new ConflictError('FORBIDDEN', 'A rögzítést csak Admin kapcsolhatja.');
  await q(`INSERT INTO app_settings (key, value, updated_by, updated_at) VALUES ($1, $2, $3, now())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`, [KEY, JSON.stringify({ enabled }), u.id]);
  await audit({ userId: u.id, action: enabled ? 'ux_on' : 'ux_off', entityType: 'app_settings', entityId: null });
}

/** Napi lista (Dani 2026-12-29: „Naponta kerem amlistat az elejen”) – alapból BE; kikapcsolva hetente, hétfőn készül. */
export const uxDaily = cache(async (): Promise<boolean> => (await q1<{ value: { enabled?: boolean } }>(`SELECT value FROM app_settings WHERE key = $1`, [DAILY]))?.value?.enabled !== false);
export async function setUxDaily(enabled: boolean, u: { id: string; role: string }): Promise<void> {
  if (u.role !== 'admin') throw new ConflictError('FORBIDDEN', 'Ezt csak Admin állíthatja.');
  await q(`INSERT INTO app_settings (key, value, updated_by, updated_at) VALUES ($1, $2, $3, now())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`, [DAILY, JSON.stringify({ enabled }), u.id]);
  await audit({ userId: u.id, action: enabled ? 'ux_daily' : 'ux_weekly', entityType: 'app_settings', entityId: null });
}

/* ───────── rögzítés ───────── */
export const UxBatch = z.object({ sid: z.string().uuid(), sent: z.number().finite(), ev: z.array(z.unknown()).min(1).max(100) });
const Ev = z.object({ n: z.number().int().min(1).max(1_000_000), t: z.number().finite(), k: z.enum(UX_KINDS), p: z.string().max(300), pn: z.number().int().min(0).max(1000),
  e: z.string().max(80).optional(), r: z.enum(UX_RESULTS).optional(), a: z.string().max(30).optional(), s: z.number().int().min(0).max(599).optional() });

/** Amit nem a program saját szavai közül küldtek, az nem kerül be. A felirat ellenőrzőszáma csak akkor marad, ha a program egyik állandó felirata. */
function safeElem(e?: string): string | null {
  const x = cleanElem(e), h = x && /^(.*)>[a-z]+#([0-9a-z]+)$/i.exec(x);
  return !h ? x : knownText(h[2]) ? x : h[1] || null;
}
export async function recordUx(b: z.infer<typeof UxBatch>, role: string, now = Date.now()): Promise<number> {
  const rows = b.ev.flatMap((x) => {
    const p = Ev.safeParse(x);
    if (!p.success) return [];
    const e = p.data, ago = Math.min(Math.max(0, b.sent - e.t), 60 * 60_000);   // a készülék órája eltérhet: csak az eltelt időt vesszük át
    return [{ n: e.n, at: new Date(now - ago).toISOString(), kind: e.k, page: maskPath(e.p), pn: e.pn, elem: safeElem(e.e), result: e.r ?? null, act: e.a && ACT_WORDS.has(e.a) ? e.a : null, status: e.s ?? null }];
  });
  if (!rows.length) return 0;
  const r = await q(`INSERT INTO ux_events (sid, n, at, role, kind, page, pn, elem, result, act, status)
    SELECT $1::uuid, x.n, x.at, $2, x.kind, x.page, x.pn, x.elem, x.result, x.act, x.status
    FROM jsonb_to_recordset($3::jsonb) AS x(n int, at timestamptz, kind text, page text, pn int, elem text, result text, act text, status int)
    ON CONFLICT (sid, n) DO NOTHING RETURNING n`, [b.sid, role, JSON.stringify(rows)]);
  return r.length;
}

/* ───────── elemzés ───────── */
const eventsBetween = (from: Date, to: Date) => q<UxRow>(`SELECT sid, n, at, role, kind, page, pn, elem, result, act, status FROM ux_events WHERE at >= $1 AND at < $2 ORDER BY at DESC LIMIT 20000`, [from, to]);
/** Amire Dani azt mondta: „Nem kell” – nem jön elő újra, csak ha valaki ott nyomja meg a „Nem ezt akartam” gombot. */
const dismissed = async () => new Set((await q<{ key: string }>(`SELECT DISTINCT key FROM ux_findings WHERE decision = 'nem_kell'`)).map((r) => r.key));

/** Napi listánál: amire a napokban azt mondta, „Javítsuk”, azt ne kérdezzük meg másnap újra. */
const approvedLately = (now: Date) => q<{ key: string }>(`SELECT DISTINCT key FROM ux_findings WHERE decision = 'javitsuk' AND decided_at > $1`, [new Date(now.getTime() - 7 * 86_400_000)]);
/** Tegnap (Budapest), és mikortól készülhet róla a lista. */
export function reportDay(now: Date) {
  const p = budapestParts(now), [h, m] = READY.split(':').map(Number), from = fromBudapest(p.y, p.mo, p.d - 1, 0, 0);
  return { day: budapestDay(from), from, to: fromBudapest(p.y, p.mo, p.d, 0, 0), dueAt: fromBudapest(p.y, p.mo, p.d, h, m) };
}
const mark = async (key: string) => (await q1<{ value: string }>(`SELECT value FROM app_settings WHERE key = $1`, [key]))?.value;
const setMark = (key: string, v: string) => q(`INSERT INTO app_settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [key, JSON.stringify(v)]);

/** 5 percenként fut: a 90 napnál régebbi lépések és listák törlése; reggel 7 után az előző nap (vagy hétfőn az előző hét) listája, egyszer. */
export async function uxTick(now = new Date()): Promise<{ deleted: number; found: number | null }> {
  const old = new Date(now.getTime() - KEEP_DAYS * 86_400_000);
  const del = await q1<{ n: number }>(`WITH a AS (DELETE FROM ux_events WHERE at < $1 RETURNING 1), b AS (DELETE FROM ux_findings WHERE created_at < $1 RETURNING 1)
    SELECT ((SELECT count(*) FROM a) + (SELECT count(*) FROM b))::int AS n`, [old]);
  const none = { deleted: del?.n ?? 0, found: null }, w = reportWeek(now, READY), d = reportDay(now), daily = await uxDaily();
  if (daily ? now < d.dueAt || (await mark(DAY)) === d.day : now < w.dueAt || (await mark(WEEK)) === w.weekStart) return none;
  const skip = await dismissed();
  if (daily) for (const r of await approvedLately(now)) skip.add(r.key);
  const [start, days, from, to] = daily ? [d.day, 1, d.from, d.to] as const : [w.weekStart, 7, w.from, w.to] as const;
  const list = rank(await eventsBetween(from, to), { now, skip });
  for (const [i, f] of list.entries()) await q(`INSERT INTO ux_findings (week_start, days, key, rank, kind, page, elem, goal, n, kinds, roles, cases) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) ON CONFLICT (week_start, days, key) DO NOTHING`,
    [start, days, f.key, i + 1, f.kind, f.page, f.elem, f.goal, f.n, JSON.stringify(f.kinds), f.roles, JSON.stringify(f.cases)]);
  if (daily) await setMark(DAY, d.day);
  if (!daily || now >= w.dueAt) await setMark(WEEK, w.weekStart);   // napi módban is: hetire váltva ne jöjjön még egyszer, amit naponta már láttunk
  return { deleted: del?.n ?? 0, found: list.length };
}

/* ───────── megjelenítés ───────── */
const ROLE: Record<string, string> = { admin: 'admin', csapattag: 'csapattag', kozremukodo: 'közreműködő', olvaso: 'olvasó', tesztelo: 'tesztelő' };
const OP: Partial<Record<UxKind, string>> = { nemezt: '„Nem ezt akartam” gomb', muvelet: 'mentés / küldés' };
export type FindingView = { id: string | null; week: string | null; days: number; title: string; where: string; what: string[]; roles: string; cases: { at: string; role: string; what: string; steps: string[] }[]; suggestion: string | null; decision: string | null };
const stepText = (s: Case['steps'][number]) => {
  const page = pageText(s.p), res = s.r ? RESULT_TEXT[s.r] : '';
  if (s.k === 'oldal') return `Oldal: ${page}`;
  if (s.k === 'nemezt' || s.k === 'muvelet') return `${OP[s.k]}${res ? `: ${res}` : ''}`;
  return `${s.k === 'gomb' ? 'Gomb' : 'Koppintás'}: ${elemText(s.e) ?? 'név nélkül'} (${page})${res ? ` → ${res}` : ''}`;
};
type Raw = Pick<Finding, 'kind' | 'page' | 'elem' | 'goal' | 'kinds' | 'roles' | 'cases'> & { id?: string; week_start?: string; days?: number; open?: boolean; suggestion?: string | null; decision?: string | null };
function view(f: Raw): FindingView {
  return { id: f.id ?? null, week: f.week_start ?? null, days: f.days ?? 7, title: f.goal ? goalLabel(f.goal) : elemText(f.elem) ?? pageText(f.page), where: pageText(f.page),
    what: (Object.entries(f.kinds) as [StuckKind, number][]).map(([k, n]) => `${KIND_TEXT[k]}: ${n}×`), roles: f.roles.map((r) => ROLE[r] ?? r).join(', '),
    cases: f.cases.map((c) => ({ at: c.at, role: ROLE[c.role] ?? c.role, what: KIND_TEXT[c.kind], steps: c.steps.map(stepText) })), suggestion: f.suggestion ?? null, decision: f.decision ?? null };
}
const COLS = `id, week_start::text AS week_start, days, kind, page, elem, goal, kinds, roles, cases, suggestion, decision`;

/** Amiről még dönteni kell: az utolsó lista és az azt megelőző 7 nap nyitott tételei; ha ugyanaz később újra előjött, csak a legfrissebb. */
const OPEN = `(f.decision IS NULL AND f.week_start + f.days > (SELECT max(week_start + days) - 7 FROM ux_findings)
  AND NOT EXISTS (SELECT 1 FROM ux_findings g WHERE g.key = f.key AND (g.week_start + g.days, g.days) > (f.week_start + f.days, f.days)))`;
const ORDER = `f.week_start + f.days DESC, f.days DESC, f.rank`;
export type UxList = { week: string; days: number; items: FindingView[] };

export type UxPage = { enabled: boolean; daily: boolean; events: number; since: string | null; current: FindingView[]; goals: (GoalStat & { label: string })[]; last: UxList | null; earlier: FindingView[]; older: UxList[] };
/** A „Használhatóság” oldal adatai (csak admin): a legfrissebb lista, a korábbról nyitva maradt tételek, ez a hét eddig, és az utolsó 4 hét listái. */
export async function uxPage(now = new Date()): Promise<UxPage> {
  const w = reportWeek(now), [y, m, d] = w.weekStart.split('-').map(Number);
  const rows = await eventsBetween(w.to, new Date(now.getTime() + 60_000));
  const [enabled, daily, skip, past, all, two] = await Promise.all([uxEnabled(), uxDaily(), dismissed(),
    q<Raw & { week_start: string; days: number; open: boolean }>(`SELECT ${COLS}, ${OPEN} AS open FROM ux_findings f WHERE week_start >= $1::date - 21 ORDER BY ${ORDER}`, [w.weekStart]),
    q1<{ n: number; since: string | null }>(`SELECT count(*)::int AS n, min(at) AS since FROM ux_events`), eventsBetween(fromBudapest(y, m, d, 0, 0), new Date(now.getTime() + 60_000))]);
  const same = (f: { week_start: string; days: number }) => f.week_start === past[0].week_start && f.days === past[0].days;
  const older = new Map<string, UxList>();
  for (const f of past) if (!same(f) && !f.open) {
    const k = `${f.week_start}/${f.days}`, l = older.get(k) ?? { week: f.week_start, days: f.days, items: [] };
    l.items.push(view(f)); older.set(k, l);
  }
  return { enabled, daily, events: all?.n ?? 0, since: all?.since ?? null, current: rank(rows, { now, skip }).map(view), goals: goalStats(two, now).map((g) => ({ ...g, label: goalLabel(g.goal) })), 
    last: past.length ? { week: past[0].week_start, days: past[0].days, items: past.filter(same).map(view) } : null, earlier: past.filter((f) => !same(f) && f.open).map(view), older: [...older.values()] };
}

/** „Még rád vár”: a kész javaslatok, amelyekről még nincs döntés. */
export const uxTodo = async () => (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM ux_findings f WHERE ${OPEN} AND f.suggestion IS NOT NULL`))?.n ?? 0;
export async function decideUx(id: string, decision: 'javitsuk' | 'nem_kell' | null, u: { id: string; role: string }): Promise<void> {
  if (u.role !== 'admin') throw new ConflictError('FORBIDDEN', 'Erről csak Admin dönt.');
  const r = await q(`UPDATE ux_findings SET decision = $2, decided_by = $3, decided_at = CASE WHEN $2::text IS NULL THEN NULL ELSE now() END WHERE id = $1 RETURNING key`, [id, decision, decision ? u.id : null]);
  if (!r.length) throw new ConflictError('NOT_FOUND', 'Ez a tétel már nincs a listában.');
  await audit({ userId: u.id, action: 'ux_decision', entityType: 'ux_finding', entityId: id, details: { decision } });
}

/* ───────── a Claude javaslata ───────── */
export const uxFindingsOpen = async () => (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM ux_findings f WHERE ${OPEN} AND f.suggestion IS NULL`))?.n ?? 0;
export const UX_RULES = [
  'Minden tétel egy valódi elakadás az appban: hol (where), melyik gombnál vagy célnál (title), mi történt (what), és legfeljebb három konkrét eset lépésről lépésre (cases).',
  'Tételenként írj egy javaslatot (suggestion): 1–3 rövid, egyszerű magyar mondat, technikai szó nélkül: mi lehetett a baj, és mit változtatnál a képernyőn. Csak a lépésekből következtess; ha nem egyértelmű, írd azt, hogy „Nem egyértelmű”, és mit kellene megkérdezni.',
  'Ne írj százalékot, ne általánosíts egy-két esetből, és ne találd ki, mire gondolt a felhasználó. Biztonsági vagy jóváhagyási lépés kivételét soha ne javasold.',
  'Kódot ne módosíts. A javítás csak akkor készülhet el, ha Dani a „Javítsuk” gombot megnyomta (approved lista), és azt a UX szál építi meg.',
];
export async function uxForChat() {
  const get = (where: string) => q<Raw & { id: string }>(`SELECT ${COLS} FROM ux_findings f WHERE ${where} ORDER BY ${ORDER}`);
  const [open, ok] = await Promise.all([get(`${OPEN} AND f.suggestion IS NULL`), get(`decision = 'javitsuk'`)]);
  return { items: open.map(view), approved: ok.map(view), rules: UX_RULES, submit: '/api/ingest/ux' };
}
export const UxSuggestionsIn = z.object({ items: z.array(z.object({ id: z.string().uuid(), suggestion: z.string().trim().min(10).max(600) })).min(1).max(20) });
export async function ingestUx(b: z.infer<typeof UxSuggestionsIn>): Promise<{ saved: number; skipped: string[] }> {
  const skipped: string[] = [];
  for (const x of b.items) {
    const r = await q(`UPDATE ux_findings SET suggestion = $2, suggested_at = now() WHERE id = $1 AND decision IS NULL RETURNING id`, [x.id, x.suggestion]);
    if (!r.length) skipped.push(x.id);
  }
  return { saved: b.items.length - skipped.length, skipped };
}
