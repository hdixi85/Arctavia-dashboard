import { getSecret } from '../secrets';

/**
 * Gmail-csatlakoztatás az alkalmazásból (OAuth 2.0, webszerver-folyamat, offline hozzáférés).
 * Forrás: developers.google.com/identity/protocols/oauth2/web-server – access_type=offline + prompt=consent → refresh token.
 * A refresh token titkosítva az adatbázisba kerül (secrets.ts), kézen nem megy át.
 */
export const SCOPE_MODIFY = 'https://www.googleapis.com/auth/gmail.modify';
export const SCOPE_CALENDAR = 'https://www.googleapis.com/auth/calendar.events';
/** readonly + send: levelezés; modify: olvasottnak jelölés; calendar.events: meeting létrehozása Meet-linkkel. */
export const GMAIL_SCOPES = ['https://www.googleapis.com/auth/gmail.readonly', 'https://www.googleapis.com/auth/gmail.send', SCOPE_MODIFY, SCOPE_CALENDAR];
export const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
export const TOKEN_URL = 'https://oauth2.googleapis.com/token';

export type GmailCreds = { refreshToken: string; email: string; connectedAt: string; scope?: string };
export async function storedGmail(): Promise<GmailCreds | null> { return getSecret<GmailCreds>('gmail'); }

export function oauthClient() {
  return { clientId: process.env.GOOGLE_CLIENT_ID ?? '', clientSecret: process.env.GOOGLE_CLIENT_SECRET ?? '' };
}

/** Az alkalmazás nyilvános címe: APP_URL → Render által adott RENDER_EXTERNAL_URL → a kérés címe. */
export function baseUrl(req?: Request): string {
  const env = process.env.APP_URL || process.env.RENDER_EXTERNAL_URL;
  if (env) return env.replace(/\/$/, '');
  if (req) {
    const h = req.headers;
    const host = h.get('x-forwarded-host') ?? h.get('host') ?? 'localhost:3000';
    const proto = h.get('x-forwarded-proto') ?? (host.startsWith('localhost') ? 'http' : 'https');
    return `${proto}://${host}`;
  }
  return 'http://localhost:3000';
}
export const redirectUri = (req?: Request) => `${baseUrl(req)}/api/gmail/callback`;

export function buildAuthUrl(state: string, redirect: string, loginHint: string): string {
  const p = new URLSearchParams({
    client_id: oauthClient().clientId, redirect_uri: redirect, response_type: 'code', scope: GMAIL_SCOPES.join(' '),
    access_type: 'offline', prompt: 'consent', state, login_hint: loginHint,
  });
  return `${AUTH_URL}?${p}`;
}

export async function exchangeCode(code: string, redirect: string, f: typeof fetch = fetch): Promise<{ refreshToken: string | null; accessToken: string; scope: string }> {
  const c = oauthClient();
  const r = await f(TOKEN_URL, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ code, client_id: c.clientId, client_secret: c.clientSecret, redirect_uri: redirect, grant_type: 'authorization_code' }),
  });
  const j = (await r.json().catch(() => ({}))) as { refresh_token?: string; access_token?: string; scope?: string; error?: string; error_description?: string };
  if (!r.ok || !j.access_token) throw new Error(`Google tokencsere sikertelen: ${j.error_description ?? j.error ?? r.status}`);
  return { refreshToken: j.refresh_token ?? null, accessToken: j.access_token, scope: j.scope ?? '' };
}
