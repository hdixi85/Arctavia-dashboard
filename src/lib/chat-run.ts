import { refreshAiMode } from './ai';
import { audit } from './audit';
import { q, q1 } from './db';
import { pendingForChat } from './ingest';
import { SCOUT_WINDOW_KEY, scoutPending } from './scout-vr';
import { isStopped } from './stops';

/**
 * Kézi frissítéskor a chat (Claude ütemezett feladat) azonnali indítása – Dani kérése (2026-12-15): ne kelljen a következő
 * 2 órás futásra várni. A Claude „API-indítója” (kísérleti funkció): POST a Fire URL-re a feladat saját tokenjével → új futás.
 * Hivatalos leírás: code.claude.com/docs/en/routines („Add an API trigger”), platform.claude.com/docs/en/api/claude-code/routines-fire.
 *  - Titok csak a Render env-ben: CLAUDE_ROUTINE_FIRE_URL + CLAUDE_ROUTINE_TOKEN. A token soha nem kerül naplóba, hibaüzenetbe, válaszba.
 *  - A token csak a hivatalos címre mehet (api.anthropic.com/v1/claude_code/routines/trig_…/fire) – más címre nem küldjük.
 *  - Csak külső AI módban, csak ha van mit feldolgozni, legfeljebb 10 percenként egyszer (a Claude óránként 30-at enged feladatonként).
 *  - A futás levelet nem küld (az ütemezett feladat promptja szerint); a „Háttérfolyamatok” vészleállítás alatt nem indít.
 */
export const CHAT_RUN_GAP_MIN = 10;
const FIRE_RE = /^https:\/\/api\.anthropic\.com\/v1\/claude_code\/routines\/trig_[A-Za-z0-9]+\/fire$/;
const KEY = 'chat_run.last';

export type ChatRunResult =
  | { status: 'inditva'; work: number }
  | { status: 'nincs_teendo' }
  | { status: 'nemreg'; waitMin: number }
  | { status: 'nincs_beallitva' }
  | { status: 'api_mod' }
  | { status: 'leallitva' }
  | { status: 'hiba'; reason: string };

function config(): { url: string; token: string } | null {
  const url = (process.env.CLAUDE_ROUTINE_FIRE_URL ?? '').trim();
  const token = (process.env.CLAUDE_ROUTINE_TOKEN ?? '').trim();
  if (!url || !token || !FIRE_RE.test(url)) return null;
  return { url, token };
}
export const chatRunConfigured = () => config() !== null;

/** Ami miatt érdemes a chatet elindítani: válaszra váró levelezés és „Mit változtassak?” kérés (a háttérmunkák a rendes futásra várnak). */
export async function chatWork(): Promise<number> {
  const p = await pendingForChat();
  // proaktív fejlesztő-megkeresés: az admin „Megkeresés” kérése is elindíthatja (Dani ne várjon a következő kétórás futásig)
  return p.threads.length + (p.coachRequests?.open ?? 0) + (p.devOutreach?.open ?? 0) + (p.divisionTasks?.open ?? 0);
}

/** scout: a „Frissítés most” gomb – ez a futás a várakozó VR-játékokat is pontozhatja, és emiatt akkor is elindul, ha levél nincs (Dani 2026-12-25). */
export async function maybeStartChatRun(userId: string, fetchImpl: typeof fetch = fetch, opts: { scout?: boolean } = {}): Promise<ChatRunResult> {
  const cfg = config();
  if (!cfg) return { status: 'nincs_beallitva' };
  if ((await refreshAiMode()) !== 'kulso') return { status: 'api_mod' };
  if (await isStopped('workers')) return { status: 'leallitva' };
  const work = (await chatWork()) + (opts.scout ? (await scoutPending()).open : 0);
  if (!work) return { status: 'nincs_teendo' };
  // 10 percenként legfeljebb egyszer – atomikus foglalás (két gyors kattintás vagy két felhasználó sem indít kettőt)
  const prev = await q1<{ at: string }>(`SELECT value #>> '{}' AS at FROM app_settings WHERE key = $1`, [KEY]);
  const claimed = await q(`INSERT INTO app_settings (key, value, updated_by) VALUES ($1, to_jsonb(now()::text), $2)
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()
      WHERE (app_settings.value #>> '{}')::timestamptz < now() - make_interval(mins => $3) RETURNING key`, [KEY, userId, CHAT_RUN_GAP_MIN]);
  if (!claimed.length) {
    const last = await q1<{ m: number }>(`SELECT extract(epoch FROM now() - (value #>> '{}')::timestamptz) / 60 AS m FROM app_settings WHERE key = $1`, [KEY]);
    return { status: 'nemreg', waitMin: Math.max(1, Math.ceil(CHAT_RUN_GAP_MIN - Number(last?.m ?? 0))) };
  }
  if (opts.scout) await q(`INSERT INTO app_settings (key, value, updated_by) VALUES ($1, to_jsonb(now()::text), $2)
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`, [SCOUT_WINDOW_KEY, userId]);
  const unscout = () => (opts.scout ? q(`DELETE FROM app_settings WHERE key = $1`, [SCOUT_WINDOW_KEY]) : Promise.resolve([]));
  const release = async () => { await unscout(); return (prev ? q(`UPDATE app_settings SET value = to_jsonb($2::text) WHERE key = $1`, [KEY, prev.at]) : q(`DELETE FROM app_settings WHERE key = $1`, [KEY])); };
  let status = 0;
  try {
    const r = await fetchImpl(cfg.url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${cfg.token}`, 'anthropic-version': '2023-06-01', 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Kézi frissítés az Arctavia Desk appból.' }),
      signal: AbortSignal.timeout(15_000),
    });
    status = r.status;
  } catch {
    await release();
    await audit({ userId, action: 'chat_run_failed', entityType: 'chat_run', details: { reason: 'network' } });
    return { status: 'hiba', reason: 'A Claude nem érhető el – próbáld később.' };
  }
  if (status !== 200) {
    await release();
    await audit({ userId, action: 'chat_run_failed', entityType: 'chat_run', details: { status } });
    const reason = status === 401 || status === 403 ? 'A Claude-indító kulcsa nem érvényes (Render: CLAUDE_ROUTINE_TOKEN).'
      : status === 429 ? 'A Claude óránkénti indítási kerete elfogyott – próbáld később.'
      : status === 400 ? 'A Claude-feladat szünetel vagy a kérés hibás.'
      : status === 404 ? 'A Claude-feladat nem található (Render: CLAUDE_ROUTINE_FIRE_URL).'
      : 'A Claude most nem indította el – próbáld később.';
    return { status: 'hiba', reason };
  }
  await audit({ userId, action: 'chat_run_started', entityType: 'chat_run', details: { work } });
  return { status: 'inditva', work };
}

/** Rövid magyar üzenet a felületre. */
export function chatRunText(r: ChatRunResult): string {
  switch (r.status) {
    case 'inditva': return `A Claude elindult (${r.work} feldolgozandó) – az új tervezetek pár perc múlva jelennek meg.`;
    case 'nincs_teendo': return 'A Claude-nak nincs feldolgozandó levele.';
    case 'nemreg': return `A Claude nemrég indult – újra ${r.waitMin} perc múlva indítható.`;
    case 'leallitva': return 'A háttérfolyamatok le vannak állítva (Vészleállítás) – a Claude nem indult.';
    case 'hiba': return r.reason;
    default: return '';
  }
}
