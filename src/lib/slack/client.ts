import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Slack Web API – vékony kliens. Token és signing secret CSAK a szerver környezetéből (Render env):
 * SLACK_BOT_TOKEN, SLACK_SIGNING_SECRET. A repóban, adatbázisban, naplóban soha.
 * Ellenőrizve (docs.slack.dev, 2026-12-10): aláírás „v0:{timestamp}:{nyers body}”, HMAC-SHA256 hex, „v0=” előtag, 5 perces időablak;
 * chat.postMessage / chat.update: chat:write; chat.getPermalink és views.open: nincs scope; conversations.info privát csatornánál groups:read;
 * message.groups esemény: groups:history.
 */
export type SlackResult = { ok: boolean; error?: string; ts?: string; channel?: string; permalink?: string; retryAfter?: number; [k: string]: unknown };
type Fetcher = (method: string, body: Record<string, unknown>) => Promise<SlackResult>;
let testFetch: Fetcher | null = null;
export function setSlackFetchForTests(f: Fetcher | null) { testFetch = f; }

export const slackToken = () => process.env.SLACK_BOT_TOKEN ?? '';
export const signingSecret = () => process.env.SLACK_SIGNING_SECRET ?? '';
export const slackConfigured = () => !!(testFetch || (slackToken() && signingSecret()));

/**
 * Ezek a metódusok a Slack leírása szerint csak űrlap-formátumot fogadnak; a JSON-törzs mezőit figyelmen kívül hagyják
 * (docs.slack.dev/reference/methods, 2026-12-23) – JSON-nal a csatorna-ellenőrzés „invalid_arguments” hibát adott.
 */
const FORM_METHODS = new Set(['conversations.info', 'chat.getPermalink']);

export async function slackApi(method: string, body: Record<string, unknown>): Promise<SlackResult> {
  if (testFetch) return testFetch(method, body);
  const token = slackToken();
  if (!token) return { ok: false, error: 'not_configured' };
  const form = FORM_METHODS.has(method);
  const r = await fetch(`https://slack.com/api/${method}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': form ? 'application/x-www-form-urlencoded' : 'application/json; charset=utf-8' },
    body: form ? new URLSearchParams(Object.entries(body).map(([k, v]) => [k, String(v)])).toString() : JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  });
  if (r.status === 429) return { ok: false, error: 'ratelimited', retryAfter: Number(r.headers.get('retry-after') ?? '30') || 30 };
  const j = (await r.json().catch(() => null)) as SlackResult | null;
  return j ?? { ok: false, error: `http_${r.status}` };
}

/** Slack-kérés hitelesítése a nyers body alapján (replay ellen: legfeljebb 5 perces időbélyeg). */
export function verifySlackSignature(rawBody: string, timestamp: string | null, signature: string | null, secret = signingSecret(), now = Date.now()): boolean {
  if (!secret || !timestamp || !signature || !/^\d+$/.test(timestamp)) return false;
  if (Math.abs(now / 1000 - Number(timestamp)) > 60 * 5) return false;
  const mine = 'v0=' + createHmac('sha256', secret).update(`v0:${timestamp}:${rawBody}`).digest('hex');
  const a = Buffer.from(mine), b = Buffer.from(signature);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Válasz egy interakció response_url-jére (csak a kattintónak látszó, ideiglenes üzenet). */
type Responder = (url: string, body: Record<string, unknown>) => Promise<void>;
let testRespond: Responder | null = null;
export function setSlackRespondForTests(f: Responder | null) { testRespond = f; }
export async function slackRespond(url: string, body: Record<string, unknown>) {
  if (testRespond) return testRespond(url, body);
  if (!/^https:\/\/hooks\.slack\.com\//.test(url)) return;   // csak a Slack saját válaszcíme
  await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(5000) }).catch(() => undefined);
}
