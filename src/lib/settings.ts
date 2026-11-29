import { q, q1 } from './db';
import { isValidEmail } from './email';

export type SendConfig = {
  fromAddress: string;
  bccAddress: string;
};

const DEFAULTS = (): SendConfig => ({
  fromAddress: process.env.MAIL_FROM_ADDRESS ?? 'info@arctavia.games',
  bccAddress: process.env.MAIL_BCC_ADDRESS ?? 'mark.ablonczy@arctavia.games',
});

export async function getSendConfig(): Promise<SendConfig> {
  const d = DEFAULTS();
  const rows = await q<{ key: string; value: unknown }>(
    "SELECT key, value FROM app_settings WHERE key IN ('mail_from_address', 'mail_bcc_address')",
  );
  const map = new Map(rows.map((r) => [r.key, r.value]));
  return {
    fromAddress: typeof map.get('mail_from_address') === 'string' ? (map.get('mail_from_address') as string) : d.fromAddress,
    bccAddress: typeof map.get('mail_bcc_address') === 'string' ? (map.get('mail_bcc_address') as string) : d.bccAddress,
  };
}

export async function setSetting(key: 'mail_from_address' | 'mail_bcc_address', value: string, userId: string): Promise<void> {
  await q(
    `INSERT INTO app_settings (key, value, updated_by, updated_at) VALUES ($1, $2, $3, now())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`,
    [key, JSON.stringify(value), userId],
  );
}

export type ConfigProblem = { code: 'FROM_INVALID' | 'BCC_MISSING' | 'BCC_INVALID' | 'FROM_NOT_AUTHORIZED'; message: string };

/** Küldés előtti beállítás-ellenőrzés. Bármely probléma blokkolja a küldést. */
export function checkSendConfig(cfg: SendConfig, canSendAs: boolean): ConfigProblem[] {
  const out: ConfigProblem[] = [];
  if (!isValidEmail(cfg.fromAddress)) out.push({ code: 'FROM_INVALID', message: `Érvénytelen feladói cím: „${cfg.fromAddress || '(üres)'}”.` });
  if (!cfg.bccAddress) out.push({ code: 'BCC_MISSING', message: 'Hiányzik Márk BCC-címe (mark.ablonczy@arctavia.games). A küldés blokkolva.' });
  else if (!isValidEmail(cfg.bccAddress)) out.push({ code: 'BCC_INVALID', message: `Érvénytelen BCC-cím: „${cfg.bccAddress}”. A küldés blokkolva.` });
  if (isValidEmail(cfg.fromAddress) && !canSendAs) out.push({ code: 'FROM_NOT_AUTHORIZED', message: `A csatlakoztatott fiók nem jogosult a(z) ${cfg.fromAddress} címről küldeni.` });
  return out;
}

export async function settingRow(key: string) {
  return q1<{ value: unknown; updated_at: string }>('SELECT value, updated_at FROM app_settings WHERE key = $1', [key]);
}
