import { q, q1 } from './db';
import { isValidEmail } from './email';

export type SendConfig = {
  fromAddress: string;
  /** Márk címe: minden kimenő válasz másolatot kap róla (tervezetenként kivehető). A kulcs neve történeti okból „bcc”. */
  bccAddress: string;
  /** Hogyan kap másolatot Márk: 'cc' (alapértelmezés, V1.8) vagy 'bcc' – egyszerre csak az egyik. */
  copyMode: CopyMode;
};
export type CopyMode = 'cc' | 'bcc';

const DEFAULTS = (): SendConfig => ({
  fromAddress: process.env.MAIL_FROM_ADDRESS ?? 'info@arctavia.games',
  bccAddress: process.env.MAIL_BCC_ADDRESS ?? 'mark.ablonczy@arctavia.games',
  copyMode: 'cc',
});

export async function getSendConfig(): Promise<SendConfig> {
  const d = DEFAULTS();
  const rows = await q<{ key: string; value: unknown }>(
    "SELECT key, value FROM app_settings WHERE key IN ('mail_from_address', 'mail_bcc_address', 'mail_copy_mode')",
  );
  const map = new Map(rows.map((r) => [r.key, r.value]));
  return {
    fromAddress: typeof map.get('mail_from_address') === 'string' ? (map.get('mail_from_address') as string) : d.fromAddress,
    bccAddress: typeof map.get('mail_bcc_address') === 'string' ? (map.get('mail_bcc_address') as string) : d.bccAddress,
    copyMode: map.get('mail_copy_mode') === 'bcc' ? 'bcc' : map.get('mail_copy_mode') === 'cc' ? 'cc' : d.copyMode,
  };
}

export async function setSetting(key: 'mail_from_address' | 'mail_bcc_address' | 'mail_copy_mode', value: string, userId: string): Promise<void> {
  await q(
    `INSERT INTO app_settings (key, value, updated_by, updated_at) VALUES ($1, $2, $3, now())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`,
    [key, JSON.stringify(value), userId],
  );
}

export type ConfigProblem = { code: 'FROM_INVALID' | 'BCC_MISSING' | 'BCC_INVALID' | 'FROM_NOT_AUTHORIZED' | 'MAIL_NOT_CONNECTED'; message: string };

/** Küldés előtti beállítás-ellenőrzés. Bármely probléma blokkolja a küldést. */
export function checkSendConfig(cfg: SendConfig, canSendAs: boolean): ConfigProblem[] {
  const out: ConfigProblem[] = [];
  if (!isValidEmail(cfg.fromAddress)) out.push({ code: 'FROM_INVALID', message: `Érvénytelen feladói cím: „${cfg.fromAddress || '(üres)'}”.` });
  if (!cfg.bccAddress) out.push({ code: 'BCC_MISSING', message: 'Hiányzik Márk másolat-címe (mark.ablonczy@arctavia.games). A küldés blokkolva.' });
  else if (!isValidEmail(cfg.bccAddress)) out.push({ code: 'BCC_INVALID', message: `Érvénytelen másolat-cím (Márk): „${cfg.bccAddress}”. A küldés blokkolva.` });
  if (isValidEmail(cfg.fromAddress) && !canSendAs) out.push({ code: 'FROM_NOT_AUTHORIZED', message: `A csatlakoztatott fiók nem jogosult a(z) ${cfg.fromAddress} címről küldeni.` });
  return out;
}

export async function settingRow(key: string) {
  return q1<{ value: unknown; updated_at: string }>('SELECT value, updated_at FROM app_settings WHERE key = $1', [key]);
}

// ---------------------------------------------------------------------------------------------
// Pénzügyi alapértékek (admin szerkeszti a Beállításokban)
// ---------------------------------------------------------------------------------------------
export type FinanceSettings = {
  teamMonthlyCostHuf: number | null;   // pl. marketing divízió havi díja
  teamSize: number | null;
  hoursPerPersonMonth: number | null;  // feltételezés, szerkeszthető
  platformFeePct: number | null;
  targetMarginPct: number | null;
  companyMinFeeHuf: number | null;
  weights: { fedezet: number; kockazat: number; illeszkedes: number; kapacitas: number; esely: number };
};
export const FINANCE_KEYS = ['teamMonthlyCostHuf', 'teamSize', 'hoursPerPersonMonth', 'platformFeePct', 'targetMarginPct', 'companyMinFeeHuf'] as const;

export async function getFinanceSettings(): Promise<FinanceSettings> {
  const r = await q<{ key: string; value: unknown }>(`SELECT key, value FROM app_settings WHERE key LIKE 'finance.%'`);
  const m = new Map(r.map((x) => [x.key.slice(8), x.value]));
  const n = (k: string, d: number | null) => (typeof m.get(k) === 'number' ? (m.get(k) as number) : m.has(k) ? null : d);
  const w = m.get('weights') as FinanceSettings['weights'] | undefined;
  return {
    teamMonthlyCostHuf: n('teamMonthlyCostHuf', null), teamSize: n('teamSize', null), hoursPerPersonMonth: n('hoursPerPersonMonth', 168),
    platformFeePct: n('platformFeePct', 30), targetMarginPct: n('targetMarginPct', null), companyMinFeeHuf: n('companyMinFeeHuf', null),
    weights: w ?? { fedezet: 35, kockazat: 25, illeszkedes: 15, kapacitas: 10, esely: 15 },
  };
}

export async function setFinanceSetting(key: string, value: unknown, userId: string | null) {
  await q(`INSERT INTO app_settings (key, value, updated_by, updated_at) VALUES ($1, $2, $3, now())
           ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`,
    ['finance.' + key, JSON.stringify(value), userId]);
}

/** Óraköltség = csapat havi költsége / (létszám × havi óra/fő). Hiányzó adatnál null. */
export function hourlyCost(s: FinanceSettings): number | null {
  if (!s.teamMonthlyCostHuf || !s.teamSize || !s.hoursPerPersonMonth) return null;
  return s.teamMonthlyCostHuf / (s.teamSize * s.hoursPerPersonMonth);
}
