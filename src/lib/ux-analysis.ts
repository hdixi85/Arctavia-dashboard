import type { UxKind, UxResult } from './ux-shared';

/** Használhatósági elemzés (Dani 2026-12-29) – tiszta függvények: elakadás-jelek, célok, a legrosszabb esetek sorrendje. Kevés a felhasználó, ezért konkrét eseteket adunk, nem százalékot. */
export type UxRow = { sid: string; n: number; at: string | Date; role: string; kind: UxKind; page: string; pn: number; elem: string | null; result: UxResult | null; act: string | null; status: number | null };
export type Step = { k: UxKind; p: string; e?: string; r?: UxResult; a?: string };
export type StuckKind = 'nemezt' | 'ismetles' | 'hiba' | 'odavissza' | 'felbehagyva' | 'tiltott' | 'lassu' | 'holt' | 'semmi';
export type Case = { at: string; role: string; kind: StuckKind; steps: Step[] };
export type Stuck = { kind: StuckKind; page: string; elem: string | null; goal: string | null; at: Date; role: string; steps: Step[] };
export type Finding = { key: string; kind: StuckKind; page: string; elem: string | null; goal: string | null; n: number; score: number; kinds: Partial<Record<StuckKind, number>>; roles: string[]; cases: Case[] };

/** Mennyire súlyos egy jel (app-szabály): a kimondott „nem ezt akartam” a legerősebb, az egyszeri hatástalan koppintás a leggyengébb. */
export const WEIGHT: Record<StuckKind, number> = { nemezt: 10, ismetles: 5, hiba: 4, odavissza: 3, felbehagyva: 3, tiltott: 2, lassu: 2, holt: 2, semmi: 1 };
/** Ennyi pont alatt nem kerül a listába (egyetlen gyenge jel még nem elakadás). */
export const MIN_SCORE = 3;
/** Ennyi nap után törlődik minden rögzített lépés és lista (Dani 2026-12-29). */
export const KEEP_DAYS = 90;
export const TOP = 5, CASES = 3, STEPS = 8;
const GOAL_MS = 10 * 60_000;

type Goal = { key: string; label: string; start: RegExp; done: { path: RegExp; act?: string[] }[] };
/** Célok: melyik gombbal indul, és melyik sikeres művelettel ér véget. */
export const GOALS: Goal[] = [
  { key: 'level', label: 'Levél elküldése', start: /^(ov-ok|ov-ok-all|quick-send|detail-send|confirm-send|batch-send)$/, done: [{ path: /^\/api\/drafts\/:x\/send$/ }, { path: /^\/api\/batch\/approve$/ }] },
  { key: 'lezaras', label: 'Levél lezárása válasz nélkül', start: /^(ov-noreply|bar-no-reply)$/, done: [{ path: /^\/api\/threads\/:x\/action$/, act: ['nem_igenyel'] }] },
  { key: 'teszt', label: 'Teszt kiosztása', start: /^(qa-new-save|qa-again-go|qa-sugg-assign|desk-assign)$/, done: [{ path: /^\/api\/qa$/ }, { path: /^\/api\/qa\/:x$/, act: ['again'] }, { path: /^\/api\/qa\/suggestions$/, act: ['assign'] }, { path: /^\/api\/games\/:x\/desk$/, act: ['assign'] }] },
  { key: 'bekuldes', label: 'Értékelés beküldése', start: /^qa-submit$/, done: [{ path: /^\/api\/qa\/:x$/, act: ['submit'] }] },
  { key: 'tovabb', label: 'Játék továbbvitele', start: /^(ma-test-tovabb|qa-decide-(tovabb|folytatjuk)|lead-yes|lead-again|swipe-yes|deck-yes|drop-again)$/,
    done: [{ path: /^\/api\/qa\/:x$/, act: ['tovabb', 'folytatjuk'] }, { path: /^\/api\/threads\/:x\/lead-choice$/, act: ['tovabb'] }, { path: /^\/api\/games\/:x\/scout$/, act: ['erdekel'] }, { path: /^\/api\/deck$/, act: ['erdekel'] }] },
  { key: 'elutasitas', label: 'Játék elutasítása', start: /^(ma-test-nem|qa-decide-nem_folytatjuk|lead-no|swipe-no|deck-no)$/,
    done: [{ path: /^\/api\/qa\/:x$/, act: ['nem_folytatjuk'] }, { path: /^\/api\/threads\/:x\/lead-choice$/, act: ['elutasit'] }, { path: /^\/api\/games\/:x\/scout$/, act: ['nem_erdekel'] }, { path: /^\/api\/deck$/, act: ['nem_erdekel'] }] },
  { key: 'visszavonas', label: 'Döntés visszavonása', start: /^(swipe-undo|lead-undo|deck-undo|topic-undo|topic-restore|desk-tidy-undo|restore)$/,
    done: [{ path: /^\/api\/deck$/ }, { path: /^\/api\/games\/:x\/scout$/ }, { path: /^\/api\/threads\/:x\/lead-choice$/ }, { path: /^\/api\/topics\// }, { path: /^\/api\/desk\/tidy$/ }, { path: /^\/api\/projects\/:x\/action$/ }] },
];
export const goalLabel = (key: string) => GOALS.find((g) => g.key === key)?.label ?? key;
const isDone = (g: Goal, e: UxRow) => e.kind === 'muvelet' && e.result === 'siker' && g.done.some((d) => d.path.test(e.page) && (!d.act || (!!e.act && d.act.includes(e.act))));

const ts = (e: UxRow) => new Date(e.at).getTime();
const isTap = (e: UxRow) => e.kind === 'gomb' || e.kind === 'koppintas';
const step = (e: UxRow): Step => ({ k: e.kind, p: e.page, ...(e.elem ? { e: e.elem } : {}), ...(e.result ? { r: e.result } : {}), ...(e.act ? { a: e.act } : {}) });
const upTo = (ev: UxRow[], i: number) => ev.slice(Math.max(0, i - STEPS + 1), i + 1).map(step);

export function sessionsOf(rows: UxRow[]): UxRow[][] {
  const m = new Map<string, UxRow[]>();
  for (const r of rows) { const a = m.get(r.sid); if (a) a.push(r); else m.set(r.sid, [r]); }
  return [...m.values()].map((a) => a.sort((x, y) => x.n - y.n));
}

export type GoalTry = { goal: string; at: Date; role: string; done: boolean; dropped: boolean; steps: number; page: string; elem: string | null; path: Step[] };
/** Kísérletek: az indító gombtól a sikeres műveletig. A böngésző kérdésére adott „Mégse” vagy a küldő ablak „Vissza” gombja meggondolás, nem elakadás; a még folyamatban lévőt nem számoljuk. */
export function goalTries(ev: UxRow[], now: Date): GoalTry[] {
  const out: GoalTry[] = [];
  for (const g of GOALS) {
    for (let i = 0; i < ev.length; i++) {
      if (ev[i].kind !== 'gomb' || !g.start.test(ev[i].elem ?? '')) continue;
      const t0 = ts(ev[i]); let j = i, done = false;
      for (let k = i + 1; k < ev.length && ts(ev[k]) - t0 <= GOAL_MS; k++) { j = k; if (isDone(g, ev[k])) { done = true; break; } }
      if (!done && now.getTime() - t0 <= GOAL_MS) break;
      const part = ev.slice(i, j + 1), starts = part.filter((e) => e.kind === 'gomb' && g.start.test(e.elem ?? ''));
      const dropped = !done && (starts[starts.length - 1].result === 'megse' || part.some((e) => e.kind === 'gomb' && e.elem === 'sheet-back'));
      out.push({ goal: g.key, at: new Date(ev[i].at), role: ev[i].role, done, dropped, steps: part.filter(isTap).length, page: ev[i].page, elem: ev[i].elem, path: part.slice(0, STEPS).map(step) });
      i = j;
    }
  }
  return out;
}

/** Elakadás-jelek egy használatban. */
export function stucksOf(ev: UxRow[], now: Date): Stuck[] {
  const out: Stuck[] = [];
  const add = (kind: StuckKind, i: number, at: UxRow, goal: string | null = null) => out.push({ kind, page: at.page, elem: at.elem, goal, at: new Date(ev[i].at), role: ev[i].role, steps: upTo(ev, i) });
  let lastRun = -1, lastLoop = -1;
  ev.forEach((e, i) => {
    if (e.kind === 'nemezt') {
      const prev = ev.slice(0, i).reverse().find((x) => isTap(x) && ts(e) - ts(x) < 10 * 60_000);
      add('nemezt', i, prev ?? e); return;
    }
    if (e.kind === 'muvelet') {
      // húzás közben elszállt művelet: koppintás nincs hozzá, különben a gomb már jelzi
      if (e.result === 'hiba' && !ev.some((x) => isTap(x) && x.result === 'hiba' && x.n < e.n && ts(e) - ts(x) < 60_000)) add('hiba', i, e);
      return;
    }
    if (e.kind === 'oldal') {
      const p: number[] = []; let k = i;
      for (; k > lastLoop && p.length < 4 && ts(e) - ts(ev[k]) < 60_000; k--) { if (ev[k].kind === 'muvelet' && ev[k].result === 'siker') break; if (ev[k].kind === 'oldal') p.push(k); }
      if (p.length === 4 && ev[p[0]].pn === ev[p[2]].pn && ev[p[1]].pn === ev[p[3]].pn && ev[p[0]].pn !== ev[p[1]].pn) { add('odavissza', i, { ...e, elem: null }); lastLoop = i; }
      return;
    }
    if (e.kind === 'gomb') {
      if (e.result === 'hiba' || e.result === 'tiltott' || e.result === 'lassu' || e.result === 'semmi') add(e.result, i, e);
      const run: number[] = [];
      for (let k = i; k > lastRun && ts(e) - ts(ev[k]) <= 10_000; k--) if (ev[k].kind === 'oldal') break; else if (isTap(ev[k])) { if (ev[k].elem !== e.elem || ev[k].pn !== e.pn || !e.elem) break; run.push(k); }
      if (run.length >= 3 && run.some((k) => ['semmi', 'gyors', 'hiba', 'lassu', 'tiltott'].includes(ev[k].result ?? ''))) { add('ismetles', i, e); lastRun = i; }
      return;
    }
    // nem gomb: csak a gyors ismétlés jelez (egy koppintás lehet görgetés-megállítás is)
    const prev = ev[i - 1];
    if (e.result === 'semmi' && e.elem && prev?.kind === 'koppintas' && prev.elem === e.elem && prev.pn === e.pn && ts(e) - ts(prev) < 3000) add('holt', i, e);
  });
  for (const g of goalTries(ev, now)) if (!g.done && !g.dropped) out.push({ kind: 'felbehagyva', page: g.page, elem: null, goal: g.goal, at: g.at, role: g.role, steps: g.path });
  return out;
}

/** A legrosszabb elakadások: ugyanaz az oldal + gomb egy tétel, a jelek súlya összeadódik. skip: amit már elvetettek („Nem kell”) – új „Nem ezt akartam” visszahozza. */
export function rank(rows: UxRow[], opts: { now: Date; skip?: Set<string>; top?: number }): Finding[] {
  const m = new Map<string, Stuck[]>();
  for (const s of sessionsOf(rows).flatMap((ev) => stucksOf(ev, opts.now))) {
    const key = s.goal ? `cel:${s.goal}` : `${s.page}|${s.elem ?? ''}`;
    m.set(key, [...(m.get(key) ?? []), s]);
  }
  return [...m].map(([key, list]): Finding => {
    const kinds: Finding['kinds'] = {};
    for (const s of list) kinds[s.kind] = (kinds[s.kind] ?? 0) + 1;
    const sorted = [...list].sort((a, b) => WEIGHT[b.kind] - WEIGHT[a.kind] || b.at.getTime() - a.at.getTime());
    return { key, kind: sorted[0].kind, page: sorted[0].page, elem: sorted[0].elem, goal: sorted[0].goal, n: list.length, score: list.reduce((x, s) => x + WEIGHT[s.kind], 0), kinds,
      roles: [...new Set(list.map((s) => s.role))].sort(), cases: sorted.slice(0, CASES).map((s) => ({ at: s.at.toISOString(), role: s.role, kind: s.kind, steps: s.steps })) };
  }).filter((f) => f.score >= MIN_SCORE && (!opts.skip?.has(f.key) || !!f.kinds.nemezt))
    .sort((a, b) => b.score - a.score || b.n - a.n || a.key.localeCompare(b.key)).slice(0, opts.top ?? TOP);
}

export type GoalStat = { goal: string; started: number; done: number; dropped: number; steps: number | null };
/** Célonként: hányszor indult, hányszor ért célba, és általában hány koppintásból (középső érték). */
export function goalStats(rows: UxRow[], now: Date): GoalStat[] {
  const tries = sessionsOf(rows).flatMap((ev) => goalTries(ev, now));
  return GOALS.map((g) => {
    const t = tries.filter((x) => x.goal === g.key), ok = t.filter((x) => x.done).map((x) => x.steps).sort((a, b) => a - b);
    return { goal: g.key, started: t.length, done: ok.length, dropped: t.filter((x) => x.dropped).length, steps: ok.length ? ok[Math.floor((ok.length - 1) / 2)] : null };
  }).filter((g) => g.started > 0);
}
