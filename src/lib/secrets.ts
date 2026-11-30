import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { q, q1 } from './db';

/**
 * Adatbázisban tárolt titkok (Gmail refresh token, VAPID privát kulcs) titkosítva: AES-256-GCM,
 * kulcs = SHA-256(SESSION_SECRET + cél). A SESSION_SECRET csak a szerver környezetében van, a repóban soha.
 */
function key(purpose: string): Buffer {
  const s = process.env.SESSION_SECRET;
  if (!s || s.length < 16) throw new Error('SESSION_SECRET hiányzik vagy túl rövid.');
  return createHash('sha256').update(`${s}:${purpose}`).digest();
}
export function encrypt(plain: string, purpose: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key(purpose), iv);
  const enc = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), enc].map((b) => b.toString('base64url')).join('.');
}
export function decrypt(box: string, purpose: string): string {
  const [iv, tag, enc] = box.split('.').map((x) => Buffer.from(x, 'base64url'));
  const d = createDecipheriv('aes-256-gcm', key(purpose), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(enc), d.final()]).toString('utf8');
}

export async function getSecret<T>(name: string): Promise<T | null> {
  const r = await q1<{ value: { box: string } }>(`SELECT value FROM app_settings WHERE key = $1`, ['secret.' + name]);
  if (!r?.value?.box) return null;
  try { return JSON.parse(decrypt(r.value.box, name)) as T; } catch { return null; }   // más SESSION_SECRET-tel titkosítva → újra kell csatlakoztatni
}
export async function setSecret(name: string, value: unknown, userId: string | null) {
  await q(`INSERT INTO app_settings (key, value, updated_by, updated_at) VALUES ($1, $2, $3, now())
           ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`,
    ['secret.' + name, JSON.stringify({ box: encrypt(JSON.stringify(value), name) }), userId]);
}
export async function deleteSecret(name: string) { await q(`DELETE FROM app_settings WHERE key = $1`, ['secret.' + name]); }
