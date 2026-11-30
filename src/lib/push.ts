import * as webpush from 'web-push';
import { q } from './db';

/** Web Push (VAPID). Kulcs nélkül csendben kimarad – az alkalmazáson belüli értesítés ettől még működik. */
export function pushConfigured(): boolean {
  return !!(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY);
}
let ready = false;
function init() {
  if (ready || !pushConfigured()) return;
  webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'mailto:info@arctavia.games', process.env.VAPID_PUBLIC_KEY!, process.env.VAPID_PRIVATE_KEY!);
  ready = true;
}

export type PushPayload = { title: string; body: string; url: string };
type Sender = (sub: { endpoint: string; keys: { p256dh: string; auth: string } }, payload: string) => Promise<unknown>;
let sender: Sender | null = null;
export function setPushSenderForTests(s: Sender | null) { sender = s; }

export async function pushToAll(p: PushPayload): Promise<{ sent: number; failed: number }> {
  if (!sender && !pushConfigured()) return { sent: 0, failed: 0 };
  init();
  const subs = await q<{ id: string; endpoint: string; p256dh: string; auth: string }>(
    `SELECT s.id, s.endpoint, s.p256dh, s.auth FROM push_subscriptions s JOIN users u ON u.id = s.user_id WHERE u.active`);
  let sent = 0, failed = 0;
  for (const s of subs) {
    try {
      await (sender ?? ((sub, pl) => webpush.sendNotification(sub, pl, { TTL: 3600 })))({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(p));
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
