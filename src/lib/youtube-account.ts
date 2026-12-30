import { audit } from './audit';
import { baseUrl, exchangeCode, oauthClient, AUTH_URL, TOKEN_URL } from './mail/gmail-oauth';
import { deleteSecret, getSecret, setSecret } from './secrets';

/**
 * Saját YouTube-csatorna összekapcsolása (Dani 2026-12-29: videós terv). Külön Google-hozzáférés, nem a levelezésé.
 * youtube.upload: csak feltöltés; youtube.readonly: a csatorna neve és a videó állapota / számai. Törölni, átírni, kommentelni ezzel nem lehet.
 * Hivatalos forrás: developers.google.com/youtube/v3/docs/videos/insert, developers.google.com/identity/protocols/oauth2
 * („Testing” állapotú Google-projektnél a hozzáférés 7 nap után lejár → „In production” kell).
 */
export const YT_SCOPES = ['https://www.googleapis.com/auth/youtube.upload', 'https://www.googleapis.com/auth/youtube.readonly'];
export const YT_API = 'https://www.googleapis.com/youtube/v3';
export type YtAccount = { refreshToken: string; channelId: string; title: string; connectedAt: string; broken?: boolean };
export class YtError extends Error { constructor(m: string, public code: 'nincs' | 'lejart' | 'halozat' | 'elutasitva', public status = 0) { super(m); this.name = 'YtError'; } }

export const ytRedirect = (req?: Request) => `${baseUrl(req)}/api/settings/video/youtube/callback`;
export const ytClientReady = () => !!(oauthClient().clientId && oauthClient().clientSecret);
export function ytAuthUrl(state: string, redirect: string): string {
  return `${AUTH_URL}?${new URLSearchParams({ client_id: oauthClient().clientId, redirect_uri: redirect, response_type: 'code', scope: YT_SCOPES.join(' '), access_type: 'offline', prompt: 'consent select_account', state })}`;
}
export const ytAccount = () => getSecret<YtAccount>('youtube');
/** A felületnek: titok nélkül. */
export async function ytView(): Promise<{ title: string; channelId: string; connectedAt: string; broken: boolean } | null> {
  const a = await ytAccount();
  return a ? { title: a.title, channelId: a.channelId, connectedAt: a.connectedAt, broken: a.broken === true } : null;
}
export const ytConnected = async () => { const a = await ytAccount(); return !!a && !a.broken; };

export type ConnectResult = 'ok' | 'nincs_refresh' | 'nincs_jog' | 'nincs_csatorna';
export async function connectYoutube(code: string, redirect: string, userId: string): Promise<ConnectResult> {
  const t = await exchangeCode(code, redirect);
  if (!t.refreshToken) return 'nincs_refresh';
  if (!YT_SCOPES.every((s) => t.scope.split(' ').includes(s))) return 'nincs_jog';      // a Google-ablakban mindkét pipát be kell jelölni
  const r = await fetch(`${YT_API}/channels?part=snippet&mine=true`, { headers: { authorization: `Bearer ${t.accessToken}` }, signal: AbortSignal.timeout(20_000) });
  const c = r.ok ? ((await r.json()) as { items?: { id: string; snippet?: { title?: string } }[] }).items?.[0] : null;
  if (!r.ok) throw new YtError(`A YouTube nem adta vissza a csatornát (HTTP ${r.status}).`, 'elutasitva', r.status);
  if (!c?.id) return 'nincs_csatorna';
  await setSecret('youtube', { refreshToken: t.refreshToken, channelId: c.id, title: c.snippet?.title ?? c.id, connectedAt: new Date().toISOString() } satisfies YtAccount, userId);
  cache = null;
  await audit({ userId, action: 'youtube_connected', entityType: 'settings', entityId: 'youtube', details: { channel: c.snippet?.title ?? c.id } });
  return 'ok';
}
export async function disconnectYoutube(userId: string): Promise<void> {
  // a Google-nél szándékosan NEM vonjuk vissza: ugyanazzal a fiókkal és klienssel a visszavonás a Gmail-hozzáférést is megszüntetheti
  await deleteSecret('youtube');
  cache = null;
  await audit({ userId, action: 'youtube_disconnected', entityType: 'settings', entityId: 'youtube' });
}

let cache: { refresh: string; token: string; until: number } | null = null;
export const resetYtCache = () => { cache = null; };
export async function ytToken(): Promise<string> {
  const a = await ytAccount();
  if (!a) throw new YtError('Nincs összekapcsolt YouTube-csatorna.', 'nincs');
  if (a.broken) throw new YtError('A YouTube-kapcsolat lejárt, újra össze kell kapcsolni.', 'lejart');
  if (cache && cache.refresh === a.refreshToken && cache.until > Date.now()) return cache.token;
  const c = oauthClient();
  let r: Response;
  try { r = await fetch(TOKEN_URL, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, signal: AbortSignal.timeout(20_000),
    body: new URLSearchParams({ client_id: c.clientId, client_secret: c.clientSecret, refresh_token: a.refreshToken, grant_type: 'refresh_token' }) }); }
  catch { throw new YtError('A Google most nem érhető el.', 'halozat'); }
  const j = (await r.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error?: string };
  if (j.error === 'invalid_grant') {       // visszavonták vagy lejárt: magától nem javul meg
    await setSecret('youtube', { ...a, broken: true }, null);
    throw new YtError('A YouTube-kapcsolat lejárt, újra össze kell kapcsolni.', 'lejart');
  }
  if (!r.ok || !j.access_token) throw new YtError(`A Google nem adott hozzáférést (HTTP ${r.status}).`, 'halozat', r.status);
  cache = { refresh: a.refreshToken, token: j.access_token, until: Date.now() + ((j.expires_in ?? 3600) - 120) * 1000 };
  return cache.token;
}
