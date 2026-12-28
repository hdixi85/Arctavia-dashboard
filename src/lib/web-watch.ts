import { q1 } from './db';
import { getSlackSettings } from './slack/settings';

/**
 * A weboldal figyelése a workerből (Dani 2026-12-28, 3. tétel): ha az oldal két egymás utáni ellenőrzésnél nem válaszol, az adminok
 * értesítést (app + push) kapnak, egyszer; ha újra él, arról is egyet. A worker külön gép, ezért akkor is szól, ha a web áll.
 * Ha az adatbázis áll, innen értesítés sem mehet – arra a GitHub-figyelés (.github/workflows/uptime.yml) és a Render e-mailje van.
 */
export const WEB_FAILS_ALERT = 2;
const KEY = 'web.watch';
type State = { fails: number; since: string | null; alerted: boolean };
type Probe = (url: string) => Promise<boolean>;
const probeWeb: Probe = async (url) => {
  try { const r = await fetch(url, { signal: AbortSignal.timeout(20_000), headers: { 'User-Agent': 'ArctaviaDesk-worker' } }); await r.body?.cancel(); return r.status === 200; }
  catch { return false; }
};

/** Az oldal címe; a workeren nincs RENDER_EXTERNAL_URL, ezért a Renderen a rögzített cím a tartalék. Helyben (cím nélkül) nincs figyelés. */
export async function webUrl(): Promise<string | null> {
  const u = process.env.APP_URL || process.env.RENDER_EXTERNAL_URL || (await getSlackSettings()).appUrl || (process.env.RENDER ? 'https://arctavia-desk.onrender.com' : '');
  return u ? u.replace(/\/$/, '') : null;
}

export async function watchWeb(opts: { probe?: Probe; url?: string; now?: Date } = {}): Promise<'nincs_cim' | 'rendben' | 'hiba' | 'jelezve' | 'helyreallt'> {
  const url = opts.url ?? await webUrl();
  if (!url) return 'nincs_cim';
  const now = opts.now ?? new Date();
  const st = (await q1<{ value: State }>(`SELECT value FROM app_settings WHERE key = $1`, [KEY]))?.value ?? { fails: 0, since: null, alerted: false };
  const save = async (s: State) => { await q1(`INSERT INTO app_settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [KEY, JSON.stringify(s)]); };
  const { notifyAdmins } = await import('./rule-conflicts');
  if (await (opts.probe ?? probeWeb)(`${url}/api/health`)) {
    if (st.fails) await save({ fails: 0, since: null, alerted: false });
    if (!st.alerted) return 'rendben';
    await notifyAdmins('✅ Az Arctavia Desk újra elérhető', 'Az oldal megint válaszol, nincs teendőd.', '/ma');
    return 'helyreallt';
  }
  const next: State = { fails: st.fails + 1, since: st.since ?? now.toISOString(), alerted: st.alerted || st.fails + 1 >= WEB_FAILS_ALERT };
  await save(next);
  if (st.alerted || !next.alerted) return 'hiba';
  await notifyAdmins('⚠ Az Arctavia Desk nem elérhető', 'Az oldal két egymás utáni ellenőrzésnél nem válaszolt. A Renderben az arctavia-desk szolgáltatás „Events” és „Logs” lapján látszik az ok.', '/beallitasok#hatter');
  return 'jelezve';
}
