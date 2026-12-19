import { q, q1, tx, type Tx } from './db';
import { audit } from './audit';
import { ConflictError } from './errors';
import { budapestDay } from './time';

/**
 * Marketingbüdzsé (V1.8 10., Dani 2026-12-18: „B”): játékonként HAVI keret (csak admin állítja) + nem kötelező havi portfólió-plafon
 * az összes játékra. Tételek: tervezett / lekötött / elköltött / visszatérítés, platform és kampány szerint, eredeti devizában + árfolyammal.
 *  - Felhasználás = tervezett + lekötött + elköltött − visszatérítés (a visszavont és a jóváhagyásra váró / elutasított tétel nem számít).
 *  - Új tételnél tranzakcióban (havi zárral) ellenőrizzük a maradék keretet ÉS a plafont: 80%-tól figyelmeztetés,
 *    túllépésnél a tétel csak admin jóváhagyásával kerül be (admin rögzítéskor indokkal azonnal jóváhagyhatja; más rögzítésénél „jóváhagyásra vár”).
 *  - Keret nélküli hónap = 0 Ft keret (minden költés túlkeret).
 *  - Csak tervezés és napló: az app nem fizet, nem költ platformon, nem küld fizetési adatot.
 */
import { STATUSES, STATUS_LABEL, type MkStatus } from './marketing-shared';
export { STATUSES, STATUS_LABEL, type MkStatus };
export const WARN_AT = 0.8;
export const CAP_KEY = 'marketing.portfolio_cap_huf';

type Who = { id: string; role: string };
export const monthOf = (s: string | null | undefined): string => {
  const m = /^(\d{4})-(\d{2})/.exec(s ?? '');
  if (m && Number(m[2]) >= 1 && Number(m[2]) <= 12) return `${m[1]}-${m[2]}-01`;
  return budapestDay(new Date()).slice(0, 7) + '-01';
};

/** Felhasználás egy tétellistából (tiszta függvény – tesztelhető). */
export function usage(entries: { status: MkStatus; amount_huf: number | string; approval: string; cancelled_at: unknown }[]) {
  const by = { tervezett: 0, lekotott: 0, elkoltott: 0, visszaterites: 0 } as Record<MkStatus, number>;
  for (const e of entries) {
    if (e.cancelled_at || e.approval === 'var' || e.approval === 'elutasitva') continue;
    by[e.status] += Number(e.amount_huf);
  }
  return { by, used: by.tervezett + by.lekotott + by.elkoltott - by.visszaterites };
}
export type Level = 'rendben' | 'figyelmeztetes' | 'tullepve' | 'nincs_keret';
export function levelOf(used: number, budget: number | null): Level {
  if (budget === null) return used > 0 ? 'tullepve' : 'nincs_keret';
  if (used > budget) return 'tullepve';
  if (budget > 0 && used >= WARN_AT * budget) return 'figyelmeztetes';
  if (budget === 0 && used > 0) return 'tullepve';
  return 'rendben';
}

export async function portfolioCap(c?: Tx): Promise<number | null> {
  const r = c ? (await c.query<{ value: unknown }>(`SELECT value FROM app_settings WHERE key = $1`, [CAP_KEY])).rows[0] : await q1<{ value: unknown }>(`SELECT value FROM app_settings WHERE key = $1`, [CAP_KEY]);
  const v = r?.value;
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null;
}
export async function setPortfolioCap(value: number | null, userId: string) {
  if (value !== null && (!Number.isFinite(value) || value < 0)) throw new ConflictError('INVALID', 'A plafon nem lehet negatív.');
  if (value === null) await q(`DELETE FROM app_settings WHERE key = $1`, [CAP_KEY]);
  else await q(`INSERT INTO app_settings (key, value, updated_by, updated_at) VALUES ($1, $2, $3, now())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`, [CAP_KEY, JSON.stringify(value), userId]);
  await audit({ userId, action: 'marketing_cap_set', entityType: 'app_settings', entityId: null, details: { value } });
}

export async function setBudget(gameId: string, month: string, amountHuf: number, note: string, user: Who) {
  if (user.role !== 'admin') throw new ConflictError('FORBIDDEN', 'Marketingkeretet csak admin állíthat be.');
  if (!Number.isFinite(amountHuf) || amountHuf < 0) throw new ConflictError('INVALID', 'A keret nem lehet negatív.');
  const m = monthOf(month);
  if (!(await q1(`SELECT 1 FROM games WHERE id = $1 AND merged_into IS NULL`, [gameId]))) throw new ConflictError('NOT_FOUND', 'Nincs ilyen játék.');
  await q(`INSERT INTO marketing_budgets (game_id, month, amount_huf, note, set_by, set_at) VALUES ($1, $2, $3, $4, $5, now())
    ON CONFLICT (game_id, month) DO UPDATE SET amount_huf = EXCLUDED.amount_huf, note = EXCLUDED.note, set_by = EXCLUDED.set_by, set_at = now()`, [gameId, m, amountHuf, note, user.id]);
  await audit({ userId: user.id, action: 'marketing_budget_set', entityType: 'game', entityId: gameId, details: { month: m, amountHuf } });
}

type EntryRow = {
  id: string; game_id: string; month: string; status: MkStatus; platform: string; campaign: string; partner: string; amount: string; currency: string;
  fx_rate_to_huf: string | null; fx_date: string | null; amount_huf: string; note: string; approval: 'nem' | 'var' | 'jovahagyva' | 'elutasitva';
  approval_reason: string | null; approved_by_name: string | null; created_by_name: string | null; created_at: string; cancelled_at: string | null;
};
const ENTRY_SQL = `SELECT e.id, e.game_id, e.month::text, e.status, e.platform, e.campaign, e.partner, e.amount::text, e.currency, e.fx_rate_to_huf::text, e.fx_date::text,
    e.amount_huf::text, e.note, e.approval, e.approval_reason, a.name AS approved_by_name, c.name AS created_by_name, e.created_at, e.cancelled_at
  FROM marketing_entries e LEFT JOIN users a ON a.id = e.approved_by LEFT JOIN users c ON c.id = e.created_by`;

async function monthUsage(c: Tx, gameId: string | null, month: string) {
  const rows = (await c.query<{ status: MkStatus; amount_huf: string; approval: string; cancelled_at: unknown }>(
    `SELECT status, amount_huf, approval, cancelled_at FROM marketing_entries WHERE month = $1 AND ($2::uuid IS NULL OR game_id = $2)`, [month, gameId])).rows;
  return usage(rows).used;
}

export type EntryInput = {
  month: string; status: MkStatus; platform: string; campaign?: string; partner?: string; amount: number; currency: string;
  fxRateToHuf?: number | null; fxDate?: string | null; note?: string; approveOverBudget?: boolean; approvalReason?: string;
};
export type AddResult = { id: string; approval: 'nem' | 'var' | 'jovahagyva'; warnings: string[] };

/** Új tétel: havi zárral (párhuzamos rögzítés sem lépheti át a keretet). */
export async function addEntry(gameId: string, inp: EntryInput, user: Who): Promise<AddResult> {
  return tx((c) => addEntryIn(c, gameId, inp, user));
}

/** Ugyanaz egy már futó tranzakcióban (pl. a fizetett creator-együttműködés költsége a megállapodással együtt kerül be). */
export async function addEntryIn(c: Tx, gameId: string, inp: EntryInput, user: Who): Promise<AddResult> {
  if (user.role !== 'admin' && user.role !== 'csapattag') throw new ConflictError('FORBIDDEN', 'Marketingkiadást csak Admin vagy Csapattag rögzíthet.');
  const cur = (inp.currency || '').toUpperCase().trim();
  if (!/^[A-Z]{3}$/.test(cur)) throw new ConflictError('INVALID', 'A deviza 3 betűs kód legyen (pl. HUF, EUR, USD).');
  if (!(inp.amount > 0) || !Number.isFinite(inp.amount)) throw new ConflictError('INVALID', 'Az összeg legyen pozitív szám.');
  if (!inp.platform?.trim()) throw new ConflictError('INVALID', 'Add meg a platformot / csatornát.');
  let fx = 1, fxDate: string | null = null;
  if (cur !== 'HUF') {
    if (!inp.fxRateToHuf || !(inp.fxRateToHuf > 0)) throw new ConflictError('INVALID', `Add meg az árfolyamot (1 ${cur} = ? Ft).`);
    if (!inp.fxDate || !/^\d{4}-\d{2}-\d{2}$/.test(inp.fxDate)) throw new ConflictError('INVALID', 'Add meg az árfolyam dátumát.');
    fx = inp.fxRateToHuf; fxDate = inp.fxDate;
  }
  const amountHuf = Math.round(inp.amount * fx * 100) / 100;
  const m = monthOf(inp.month);
  {
    if (!(await c.query(`SELECT 1 FROM games WHERE id = $1 AND merged_into IS NULL`, [gameId])).rowCount) throw new ConflictError('NOT_FOUND', 'Nincs ilyen játék.');
    // havi zár: a keret- és a plafon-ellenőrzés így nem versenyezhet egy másik rögzítéssel
    await c.query(`SELECT pg_advisory_xact_lock(hashtext('marketing:' || $1))`, [m]);
    const warnings: string[] = [];
    let approval: AddResult['approval'] = 'nem';
    if (inp.status !== 'visszaterites') {
      const b = (await c.query<{ amount_huf: string }>(`SELECT amount_huf FROM marketing_budgets WHERE game_id = $1 AND month = $2`, [gameId, m])).rows[0];
      const budget = b ? Number(b.amount_huf) : null;
      const used = await monthUsage(c, gameId, m);
      const after = used + amountHuf;
      const cap = await portfolioCap(c);
      const allAfter = cap !== null ? (await monthUsage(c, null, m)) + amountHuf : null;
      const over: string[] = [];
      if (budget === null) over.push('ehhez a hónaphoz nincs beállítva keret (0 Ft)');
      else if (after > budget) over.push(`a játék havi keretét (${fmt(budget)}) ${fmt(after - budget)}-tal túllépné`);
      if (cap !== null && allAfter !== null && allAfter > cap) over.push(`az összes játék havi plafonját (${fmt(cap)}) ${fmt(allAfter - cap)}-tal túllépné`);
      if (over.length) {
        if (user.role === 'admin' && inp.approveOverBudget) {
          if (!inp.approvalReason?.trim() || inp.approvalReason.trim().length < 5) throw new ConflictError('REASON', 'A túlkeret jóváhagyásához írj indoklást (legalább 5 karakter).');
          approval = 'jovahagyva';
          warnings.push(`Túlkeret, admin jóváhagyással: ${over.join('; ').replace(/túllépné/g, 'túllépi')}.`);
        } else if (user.role === 'admin') {
          throw new ConflictError('OVER_BUDGET', `A tétel ${over.join('; ')}. Ha mégis kell, jelöld be a jóváhagyást, és írj indoklást.`);
        } else {
          approval = 'var';
          warnings.push(`A tétel ${over.join('; ')} – jóváhagyásra vár (admin dönt), addig nem számít bele a keretbe.`);
        }
      } else {
        if (budget !== null && budget > 0 && after >= WARN_AT * budget) warnings.push(`A játék havi keretének ${Math.round((after / budget) * 100)}%-a felhasználva.`);
        if (cap !== null && allAfter !== null && cap > 0 && allAfter >= WARN_AT * cap) warnings.push(`Az összes játék havi plafonjának ${Math.round((allAfter / cap) * 100)}%-a felhasználva.`);
      }
    }
    const id = (await c.query<{ id: string }>(`INSERT INTO marketing_entries (game_id, month, status, platform, campaign, partner, amount, currency, fx_rate_to_huf, fx_date, amount_huf, note,
        approval, approval_reason, approved_by, approved_at, created_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) RETURNING id`,
      [gameId, m, inp.status, inp.platform.trim().slice(0, 60), (inp.campaign ?? '').trim().slice(0, 120), (inp.partner ?? '').trim().slice(0, 120), inp.amount, cur, fx, fxDate, amountHuf,
        (inp.note ?? '').trim().slice(0, 500), approval, approval === 'jovahagyva' ? inp.approvalReason!.trim().slice(0, 500) : null,
        approval === 'jovahagyva' ? user.id : null, approval === 'jovahagyva' ? new Date() : null, user.id])).rows[0].id;
    await audit({ userId: user.id, action: approval === 'jovahagyva' ? 'marketing_entry_over_budget_approved' : 'marketing_entry_added', entityType: 'marketing_entry', entityId: id,
      details: { gameId, month: m, status: inp.status, amountHuf, approval } }, c);
    return { id, approval, warnings };
  }
}

/** Tétel módosítása: állapotváltás (a visszatérítés külön tétel), visszavonás, túlkeret jóváhagyása / elutasítása (csak admin). */
export async function updateEntry(gameId: string, entryId: string, a: { action: 'status'; status: MkStatus } | { action: 'cancel' } | { action: 'approve'; reason: string } | { action: 'reject'; reason: string }, user: Who): Promise<{ warnings: string[] }> {
  if (user.role !== 'admin' && user.role !== 'csapattag') throw new ConflictError('FORBIDDEN', 'Ehhez Admin vagy Csapattag kell.');
  return tx(async (c) => {
    const e = (await c.query<{ month: string; status: MkStatus; approval: string; cancelled_at: unknown; amount_huf: string }>(
      `SELECT month::text, status, approval, cancelled_at, amount_huf FROM marketing_entries WHERE id = $1 AND game_id = $2 FOR UPDATE`, [entryId, gameId])).rows[0];
    if (!e) throw new ConflictError('NOT_FOUND', 'Nincs ilyen tétel.');
    if (e.cancelled_at) throw new ConflictError('CANCELLED', 'Ez a tétel már vissza van vonva.');
    const warnings: string[] = [];
    if (a.action === 'cancel') {
      await c.query(`UPDATE marketing_entries SET cancelled_at = now(), cancelled_by = $2 WHERE id = $1`, [entryId, user.id]);
    } else if (a.action === 'status') {
      if (e.status === 'visszaterites' || a.status === 'visszaterites') throw new ConflictError('INVALID', 'A visszatérítést külön tételként rögzítsd.');
      if (e.approval === 'var' || e.approval === 'elutasitva') throw new ConflictError('INVALID', 'Jóváhagyásra váró / elutasított tétel állapota nem módosítható.');
      await c.query(`UPDATE marketing_entries SET status = $2 WHERE id = $1`, [entryId, a.status]);
    } else {
      if (user.role !== 'admin') throw new ConflictError('FORBIDDEN', 'Túlkeretet csak admin hagyhat jóvá vagy utasíthat el.');
      if (e.approval !== 'var') throw new ConflictError('INVALID', 'Ez a tétel nem vár jóváhagyásra.');
      if (!a.reason?.trim() || a.reason.trim().length < 5) throw new ConflictError('REASON', 'Írj indoklást (legalább 5 karakter).');
      if (a.action === 'approve') {
        await c.query(`SELECT pg_advisory_xact_lock(hashtext('marketing:' || $1))`, [e.month]);
        const b = (await c.query<{ amount_huf: string }>(`SELECT amount_huf FROM marketing_budgets WHERE game_id = $1 AND month = $2`, [gameId, e.month])).rows[0];
        const after = (await monthUsage(c, gameId, e.month)) + Number(e.amount_huf);
        if (!b || after > Number(b.amount_huf)) warnings.push(`Jóváhagyva túlkeretként (felhasználás utána: ${fmt(after)}${b ? ` / ${fmt(Number(b.amount_huf))}` : ', keret nincs'}).`);
        const cap = await portfolioCap(c);
        if (cap !== null) {
          const allAfter = (await monthUsage(c, null, e.month)) + Number(e.amount_huf);
          if (allAfter > cap) warnings.push(`Az összes játék havi plafonját (${fmt(cap)}) ${fmt(allAfter - cap)}-tal túllépi.`);
        }
      }
      await c.query(`UPDATE marketing_entries SET approval = $2, approval_reason = $3, approved_by = $4, approved_at = now() WHERE id = $1`,
        [entryId, a.action === 'approve' ? 'jovahagyva' : 'elutasitva', a.reason.trim().slice(0, 500), user.id]);
    }
    await audit({ userId: user.id, action: `marketing_entry_${a.action}`, entityType: 'marketing_entry', entityId: entryId, details: { gameId, ...(a.action === 'status' ? { status: a.status } : {}) } }, c);
    return { warnings };
  });
}

export type BudgetView = {
  month: string; budgetHuf: number | null; budgetNote: string; used: number; by: Record<MkStatus, number>; level: Level; pct: number | null;
  byPlatform: { platform: string; huf: number }[]; entries: EntryRow[]; pending: number;
  portfolio: { capHuf: number | null; used: number; level: Level; pct: number | null };
  months: { month: string; budgetHuf: number | null; used: number }[];
};
export async function budgetView(gameId: string, month?: string | null): Promise<BudgetView> {
  const m = monthOf(month);
  const [b, entries, cap, allRows, hist] = await Promise.all([
    q1<{ amount_huf: string; note: string }>(`SELECT amount_huf, note FROM marketing_budgets WHERE game_id = $1 AND month = $2`, [gameId, m]),
    q<EntryRow>(`${ENTRY_SQL} WHERE e.game_id = $1 AND e.month = $2 ORDER BY e.created_at DESC`, [gameId, m]),
    portfolioCap(),
    q<{ status: MkStatus; amount_huf: string; approval: string; cancelled_at: unknown }>(`SELECT status, amount_huf, approval, cancelled_at FROM marketing_entries WHERE month = $1`, [m]),
    q<{ month: string; budget: string | null; used: string }>(`SELECT x.month::text, b.amount_huf::text AS budget,
        coalesce((SELECT sum(CASE WHEN e.status = 'visszaterites' THEN -e.amount_huf ELSE e.amount_huf END) FROM marketing_entries e
          WHERE e.game_id = $1 AND e.month = x.month AND e.cancelled_at IS NULL AND e.approval IN ('nem', 'jovahagyva')), 0)::text AS used
      FROM (SELECT month FROM marketing_budgets WHERE game_id = $1 UNION SELECT month FROM marketing_entries WHERE game_id = $1) x
      LEFT JOIN marketing_budgets b ON b.game_id = $1 AND b.month = x.month ORDER BY x.month DESC LIMIT 12`, [gameId]),
  ]);
  const u = usage(entries);
  const budget = b ? Number(b.amount_huf) : null;
  const plat = new Map<string, number>();
  for (const e of entries) {
    if (e.cancelled_at || e.approval === 'var' || e.approval === 'elutasitva') continue;
    plat.set(e.platform, (plat.get(e.platform) ?? 0) + (e.status === 'visszaterites' ? -1 : 1) * Number(e.amount_huf));
  }
  const all = usage(allRows).used;
  return {
    month: m, budgetHuf: budget, budgetNote: b?.note ?? '', used: u.used, by: u.by, level: levelOf(u.used, budget), pct: budget ? u.used / budget : null,
    byPlatform: [...plat].map(([platform, huf]) => ({ platform, huf })).sort((x, y) => y.huf - x.huf), entries, pending: entries.filter((e) => e.approval === 'var' && !e.cancelled_at).length,
    portfolio: { capHuf: cap, used: all, level: cap === null ? 'nincs_keret' : levelOf(all, cap), pct: cap ? all / cap : null },
    months: hist.map((h) => ({ month: h.month, budgetHuf: h.budget === null ? null : Number(h.budget), used: Number(h.used) })),
  };
}

/** A játék teljes marketingköltése (minden hónap) a pénzügyi kalkulátorhoz: tervezett + lekötött + elköltött − visszatérítés (jóváhagyásra váró / elutasított / visszavont nélkül). */
export async function gameMarketingTotal(gameId: string): Promise<{ usedHuf: number; by: Record<MkStatus, number> }> {
  const rows = await q<{ status: MkStatus; amount_huf: string; approval: string; cancelled_at: unknown }>(`SELECT status, amount_huf, approval, cancelled_at FROM marketing_entries WHERE game_id = $1`, [gameId]);
  const u = usage(rows);
  return { usedHuf: u.used, by: u.by };
}

function fmt(x: number) { return `${Math.round(x).toLocaleString('hu-HU')} Ft`; }
