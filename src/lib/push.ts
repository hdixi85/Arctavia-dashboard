import * as webpush from 'web-push';
import { q } from './db';
import { encrypt, getSecret } from './secrets';

/**
 * Web Push (VAPID). Ha nincs VAPID kulcs a környezetben, az első használatkor a szerver generál egyet,
 * és titkosítva az adatbázisban tárolja (így élesítéskor nincs vele teendő). A webes és a háttérfolyamat ugyanazt használja.
 */
type Vapid = { publicKey: string; privateKey: string };
let cached: Vapid | null = null;
export async function vapidKeys(): Promise<Vapid | null> {
  if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) return { publicKey: process.env.VAPID_PUBLIC_KEY, privateKey: process.env.VAPID_PRIVATE_KEY };
  if (cached) return cached;
  if (!process.env.SESSION_SECRET) return null;
  let k = await getSecret<Vapid>('vapid');
  if (!k) {
    const gen = webpush.generateVAPIDKeys();
    // versenyhelyzet: ha közben a másik folyamat már mentett, azt használjuk
    await q(`INSERT INTO app_settings (key, value) VALUES ('secret.vapid', $1) ON CONFLICT (key) DO NOTHING`,
      [JSON.stringify({ box: encrypt(JSON.stringify(gen), 'vapid') })]);
    k = await getSecret<Vapid>('vapid');
  }
  cached = k;
  return k;
}
export async function pushConfigured(): Promise<boolean> { return !!(await vapidKeys()); }
let ready = false;
async function init() {
  if (ready) return true;
  const k = await vapidKeys();
  if (!k) return false;
  webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'mailto:info@arctavia.games', k.publicKey, k.privateKey);
  ready = true;
  return true;
}

export type PushPayload = { title: string; body: string; url: string };
type Sender = (sub: { endpoint: string; keys: { p256dh: string; auth: string } }, payload: string) => Promise<unknown>;
let sender: Sender | null = null;
export function setPushSenderForTests(s: Sender | null) { sender = s; }

export async function pushToAll(p: PushPayload): Promise<{ sent: number; failed: number }> {
  return pushWhere(p, `u.role IN ('admin', 'csapattag')`, []);
}
/** Csak a megadott felhasználóknak (pl. a tesztelőnek a saját feladatáról). */
export async function pushToUsers(userIds: string[], p: PushPayload): Promise<{ sent: number; failed: number }> {
  if (!userIds.length) return { sent: 0, failed: 0 };
  return pushWhere(p, `u.id = ANY($1::uuid[])`, [userIds]);
}
async function pushWhere(p: PushPayload, where: string, params: unknown[]): Promise<{ sent: number; failed: number }> {
  if (!sender && !(await init())) return { sent: 0, failed: 0 };
  const subs = await q<{ id: string; endpoint: string; p256dh: string; auth: string }>(
    `SELECT s.id, s.endpoint, s.p256dh, s.auth FROM push_subscriptions s JOIN users u ON u.id = s.user_id WHERE u.active AND ${where}`, params);
  let sent = 0, failed = 0;
  for (const s of subs) {
    try {
      await (sender ?? ((sub, pl) => webpush.sendNotification(sub, pl, { TTL: 3600, timeout: 15_000 })))({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(p));
      sent++;
    } catch (e) {
      failed++;
      const code = (e as { statusCode?: number }).statusCode;
      if (code === 404 || code === 410) await q('DELETE FROM push_subscriptions WHERE id = $1', [s.id]); // lejárt feliratkozás
      else await q('UPDATE push_subscriptions SET last_error = $2 WHERE id = $1', [s.id, String((e as Error).message).slice(0, 300)]);
    }
  }
  return { sent, failed };
}
