/**
 * Twitch Helix API (hivatalos, csak olvasás, alkalmazás-tokennel: client_credentials).
 *  - Felhasználó login alapján: GET /helix/users?login=
 *  - Követőszám: GET /helix/channels/followers?broadcaster_id=&first=1 → „total” (a követők listájához moderátori jog kellene, a total-hoz nem –
 *    discuss.dev.twitch.tv; ha a Twitch mégis elutasítja, a követőszám „nem ismert” marad).
 *  - VOD-ok nézettsége: GET /helix/videos?user_id=&type=archive&first=20 → view_count, created_at.
 * Kulcs nélkül (TWITCH_CLIENT_ID / TWITCH_CLIENT_SECRET) nem fut. Forrás: dev.twitch.tv/docs/api/reference
 */
type Fetch = typeof fetch;
let fetchImpl: Fetch | null = null;
export function setTwitchFetchForTests(f: Fetch | null) { fetchImpl = f; token = null; }
export const twitchConfigured = () => !!(process.env.TWITCH_CLIENT_ID && process.env.TWITCH_CLIENT_SECRET);
let token: { value: string; until: number } | null = null;

async function appToken(): Promise<string> {
  if (token && token.until > Date.now() + 60_000) return token.value;
  const p = new URLSearchParams({ client_id: process.env.TWITCH_CLIENT_ID ?? '', client_secret: process.env.TWITCH_CLIENT_SECRET ?? '', grant_type: 'client_credentials' });
  const r = await (fetchImpl ?? fetch)('https://id.twitch.tv/oauth2/token', { method: 'POST', body: p, signal: AbortSignal.timeout(15_000) });
  if (!r.ok) throw new Error(`Twitch token hiba ${r.status}`);
  const j = (await r.json()) as { access_token: string; expires_in: number };
  token = { value: j.access_token, until: Date.now() + j.expires_in * 1000 };
  return token.value;
}
export async function twitchGet<T>(path: string) { return get<T>(path); }
async function get<T>(path: string): Promise<{ ok: boolean; status: number; j: T | null }> {
  const r = await (fetchImpl ?? fetch)(`https://api.twitch.tv/helix${path}`, { headers: { 'Client-Id': process.env.TWITCH_CLIENT_ID ?? '', Authorization: `Bearer ${await appToken()}` }, signal: AbortSignal.timeout(15_000) });
  return { ok: r.ok, status: r.status, j: r.ok ? ((await r.json()) as T) : null };
}

export function twitchLogin(urlOrHandle: string): string | null {
  const m = /twitch\.tv\/([A-Za-z0-9_]{3,25})(?:[/?#]|$)/i.exec(urlOrHandle) ?? /^@?([A-Za-z0-9_]{3,25})$/.exec(urlOrHandle.trim());
  return m && !['videos', 'directory', 'search', 'p'].includes(m[1].toLowerCase()) ? m[1].toLowerCase() : null;
}

export async function twitchChannel(urlOrHandle: string): Promise<{ id: string; login: string; name: string; url: string; followers: number | null;
  vods: { title: string; url: string; views: number; createdAt: Date }[] } | null> {
  const login = twitchLogin(urlOrHandle);
  if (!login) return null;
  const u = await get<{ data: { id: string; login: string; display_name: string }[] }>(`/users?login=${encodeURIComponent(login)}`);
  const user = u.j?.data?.[0];
  if (!user) return null;
  const f = await get<{ total: number }>(`/channels/followers?broadcaster_id=${user.id}&first=1`);
  const v = await get<{ data: { title: string; url: string; view_count: number; created_at: string }[] }>(`/videos?user_id=${user.id}&type=archive&first=20`);
  return { id: user.id, login: user.login, name: user.display_name, url: `https://www.twitch.tv/${user.login}`, followers: f.ok && typeof f.j?.total === 'number' ? f.j.total : null,
    vods: (v.j?.data ?? []).map((x) => ({ title: x.title, url: x.url, views: x.view_count, createdAt: new Date(x.created_at) })) };
}
