import { q, q1 } from '../db';
import { PRICE_PER_MTOK, WEB_SEARCH_USD } from './prices';
import { spendStopped } from '../stops';

/**
 * AI-költségvédelem:
 *  1) havi keret (alap: 80 USD, AI_MONTHLY_BUDGET_USD vagy a Beállításokban): a háttérfeladatok 100%-nál, a kézzel indított
 *     funkciók (pl. „Van új?”, piacelemzés, influencer-keresés) 120%-nál állnak le;
 *  2) vészfék: elfogyott kredit / érvénytelen kulcs / fizetési hiba után 30 percre minden AI-hívás szünetel (nem ostromoljuk az API-t),
 *     az adminok egyszer értesítést kapnak;
 *  3) tételenkénti visszalépés: ha egy levél / játék feldolgozása hibázik, nem próbálja percenként újra – egyre ritkábban, 5 hiba után feladja.
 */
export const DEFAULT_MONTHLY_BUDGET = 80;
/** Kézzel indított funkciók (a többi háttérfeladat: triázs, összefoglaló, játékadatlap, értékelés, követés, spam, áttekintés…). */
const isBackground = (purpose: string) => !USER_PURPOSES.has(purpose);
const USER_PURPOSES = new Set(['van_uj', 'piacelemzes', 'influencer_kereses', 'creator_megkereses', 'kampany_tartalom', 'meeting']);

let failures = 0;
/** Folyamaton belüli számláló: a háttér-ciklusok ebből látják, hogy egy tétel AI-hívása hibázott-e. */
export const aiFailureCount = () => failures;
export const noteAiFailure = () => { failures += 1; };

async function setting<T>(key: string): Promise<T | null> {
  const r = await q1<{ value: T }>(`SELECT value FROM app_settings WHERE key = $1`, [key]).catch(() => null);
  return r?.value ?? null;
}
async function setSetting(key: string, value: unknown) {
  await q(`INSERT INTO app_settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [key, JSON.stringify(value)]).catch(() => {});
}

export async function monthlyBudget(): Promise<number> {
  const s = await setting<number>('ai.monthly_budget_usd');
  const env = Number(process.env.AI_MONTHLY_BUDGET_USD);
  return typeof s === 'number' && s > 0 ? s : Number.isFinite(env) && env > 0 ? env : DEFAULT_MONTHLY_BUDGET;
}

let cache: { at: number; usd: number } | null = null;
/** E havi becsült költés (listaár; budapesti hónap), 60 másodpercig gyorsítótárazva. */
export async function monthSpend(force = false): Promise<number> {
  if (!force && cache && Date.now() - cache.at < 60_000) return cache.usd;
  const rows = await q<{ model: string; i: string; o: string; s: number }>(`SELECT model, coalesce(sum(input_tokens),0) AS i, coalesce(sum(output_tokens),0) AS o, coalesce(sum(web_searches),0)::int AS s
    FROM ai_calls WHERE at >= date_trunc('month', now() AT TIME ZONE 'Europe/Budapest') AT TIME ZONE 'Europe/Budapest' GROUP BY model`).catch(() => []);
  let usd = 0;
  for (const r of rows) { const p = PRICE_PER_MTOK[r.model] ?? PRICE_PER_MTOK['claude-sonnet-5-5']; usd += (Number(r.i) * p.in + Number(r.o) * p.out) / 1e6 + r.s * WEB_SEARCH_USD; }
  cache = { at: Date.now(), usd };
  return usd;
}
export function resetBudgetCacheForTests() { cache = null; }

export type Gate = { ok: true } | { ok: false; code: 'PAUSED' | 'BUDGET'; message: string };
/** Hívás előtt: szünetel-e az AI (vészfék), és belefér-e a havi keretbe. */
export async function aiGate(purpose: string): Promise<Gate> {
  // külső AI mód: az app semmilyen célra nem hívja az API-t (a web-keresős funkciók is ide futnak be)
  const mode = await q1<{ value: unknown }>(`SELECT value FROM app_settings WHERE key = 'ai.mode'`).catch(() => null);
  if ((mode?.value ?? (process.env.AI_MODE === 'api' ? 'api' : 'kulso')) === 'kulso')
    return { ok: false, code: 'PAUSED', message: 'Külső AI mód: az app nem hívja az AI-t – ezt a chat készíti (kérd a chatben, vagy a reggeli futás elvégzi).' };
  if (await spendStopped()) return { ok: false, code: 'PAUSED', message: 'Vészleállítás: a költés le van állítva (Beállítások → Vészleállítás) – fizetős AI-hívás nincs.' };
  const until = await setting<string>('ai.paused_until');
  if (until && new Date(until) > new Date()) return { ok: false, code: 'PAUSED', message: `Az AI szünetel ${new Date(until).toLocaleTimeString('hu-HU', { timeZone: 'Europe/Budapest', hour: '2-digit', minute: '2-digit' })}-ig (elfogyott kredit vagy fizetési hiba).` };
  const [spent, budget] = [await monthSpend(), await monthlyBudget()];
  const limit = isBackground(purpose) ? budget : budget * 1.2;
  if (spent >= limit) return { ok: false, code: 'BUDGET', message: `Elérte a havi AI-keretet (${spent.toFixed(2)} / ${budget.toFixed(0)} USD) – ${isBackground(purpose) ? 'a háttérfeladatok' : 'ez a funkció'} a hónap végéig, vagy a keret emeléséig szünetel.` };
  return { ok: true };
}

/** Hívás után, hiba esetén: elfogyott kredit, érvénytelen kulcs, fizetési hiba → 30 perc szünet + egyszeri értesítés az adminoknak. */
export async function aiHttpFailure(status: number, message: string) {
  noteAiFailure();
  const fatal = /credit balance|billing|purchase credits/i.test(message) || status === 401 || status === 402 || status === 403;
  if (!fatal) return;
  const until = new Date(Date.now() + 30 * 60_000).toISOString();
  const was = await setting<string>('ai.paused_until');
  await setSetting('ai.paused_until', until);
  if (!was || new Date(was) < new Date(Date.now() - 6 * 3600_000)) {
    await q(`INSERT INTO notifications (user_id, title, body, url) SELECT id, $1, $2, '/beallitasok' FROM users WHERE active AND role = 'admin'`,
      ['Az AI szünetel', `${message.slice(0, 200)} – 30 percenként újrapróbálja. Tölts fel kreditet (platform.claude.com → Settings → Billing).`]).catch(() => {});
  }
}

// ---------------------------------------------------------------------------------------------
/** Tételenkénti visszalépés: hiba után 5 perc, 10, 20, 40… (max. 12 óra); 5 egymás utáni hiba után feladja (kézzel újraindítható). */
export async function backoffActive(key: string): Promise<boolean> {
  const r = await q1<{ retry_at: string; fails: number }>(`SELECT retry_at, fails FROM ai_backoff WHERE key = $1`, [key]).catch(() => null);
  return !!r && (r.fails >= 5 || new Date(r.retry_at) > new Date());
}
export async function backoffFail(key: string) {
  await q(`INSERT INTO ai_backoff (key, fails, retry_at) VALUES ($1, 1, now() + interval '5 minutes')
    ON CONFLICT (key) DO UPDATE SET fails = ai_backoff.fails + 1, retry_at = now() + least(interval '12 hours', interval '5 minutes' * power(2, ai_backoff.fails)), updated_at = now()`, [key]).catch(() => {});
}
export async function backoffClear(key: string) { await q(`DELETE FROM ai_backoff WHERE key = $1`, [key]).catch(() => {}); }

/** Háttér-ciklus segédje: kihagyja a visszaléptetett tételt; ha a feldolgozás közben AI-hiba történt, visszalépteti. */
export async function withBackoff<T>(key: string, fn: () => Promise<T>): Promise<T | undefined> {
  if (await backoffActive(key)) return undefined;
  const before = aiFailureCount();
  const r = await fn();
  if (aiFailureCount() > before) await backoffFail(key); else await backoffClear(key);
  return r;
}

/** Beállítások: költés célonként (e hónap), a keret és a szünet állapota. */
export async function aiCostByPurpose(): Promise<{ purpose: string; calls: number; failed: number; usd: number }[]> {
  const rows = await q<{ purpose: string; model: string; calls: number; failed: number; i: string; o: string; s: number }>(`SELECT purpose, model, count(*)::int AS calls, count(*) FILTER (WHERE NOT ok)::int AS failed,
      coalesce(sum(input_tokens),0) AS i, coalesce(sum(output_tokens),0) AS o, coalesce(sum(web_searches),0)::int AS s
    FROM ai_calls WHERE at >= date_trunc('month', now() AT TIME ZONE 'Europe/Budapest') AT TIME ZONE 'Europe/Budapest' GROUP BY purpose, model`);
  const by = new Map<string, { purpose: string; calls: number; failed: number; usd: number }>();
  for (const r of rows) {
    const p = PRICE_PER_MTOK[r.model] ?? PRICE_PER_MTOK['claude-sonnet-5-5'];
    const x = by.get(r.purpose) ?? { purpose: r.purpose, calls: 0, failed: 0, usd: 0 };
    x.calls += r.calls; x.failed += r.failed; x.usd += (Number(r.i) * p.in + Number(r.o) * p.out) / 1e6 + r.s * WEB_SEARCH_USD;
    by.set(r.purpose, x);
  }
  return [...by.values()].sort((a, b) => b.usd - a.usd);
}
export async function aiGuardStatus() {
  return { budget: await monthlyBudget(), spent: await monthSpend(true), pausedUntil: await setting<string>('ai.paused_until') };
}
export async function setMonthlyBudget(usd: number) { await setSetting('ai.monthly_budget_usd', usd); cache = null; }
export async function resumeAi() { await setSetting('ai.paused_until', null); }
