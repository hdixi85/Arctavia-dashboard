import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { audit } from '../audit';
import { q, q1, tx } from '../db';
import { ConflictError } from '../errors';
import type { Role } from '../permissions';

/**
 * Hangasszisztens „B” (Dani döntése, 2026-12-14): a Claude-app (szöveg és hangmód) saját csatlakozóként éri el az appot (MCP).
 * Belépés OAuth 2.1-gyel: automatikus kliens-regisztráció (RFC 7591), PKCE S256 kötelező, a visszahívási cím csak claude.ai / claude.com lehet.
 * A felhasználó a saját Arctavia-fiókjával (és kétlépcsős kóddal) lép be, és egyszer jóváhagyja. Csak a kulcsok hash-e tárolódik.
 * Alapból KI: az admin kapcsolja be (Beállítások → Claude-csatlakozó). Kikapcsoláskor minden hozzáférés azonnal megszűnik (a kulcs nem érvényes).
 * 1. fázis: csak olvasás – Admin és Csapattag (a leveleket csak ők látják).
 */
export const ACCESS_TTL_S = 3600;            // 1 óra
const REFRESH_TTL_DAYS = 30;
const CODE_TTL_MIN = 10;
export const MCP_ROLES: Role[] = ['admin', 'csapattag'];
const SETTING = 'mcp.enabled';

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const token = (prefix: string) => prefix + randomBytes(32).toString('base64url');

export async function mcpEnabled(): Promise<boolean> {
  const r = await q1<{ value: unknown }>(`SELECT value FROM app_settings WHERE key = $1`, [SETTING]);
  return r?.value === true;
}
export async function setMcpEnabled(on: boolean, userId: string) {
  await q(`INSERT INTO app_settings (key, value, updated_by, updated_at) VALUES ($1, $2, $3, now())
           ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`, [SETTING, JSON.stringify(on), userId]);
  await audit({ userId, action: on ? 'mcp_enabled' : 'mcp_disabled', entityType: 'setting', entityId: null });
}

/** Csak a Claude visszahívási címe fogadható el (más alkalmazás nem kérhet hozzáférést). */
export function allowedRedirect(uri: string): boolean {
  try {
    const u = new URL(uri);
    return u.protocol === 'https:' && ['claude.ai', 'claude.com'].includes(u.hostname) && u.pathname === '/api/mcp/auth_callback' && !u.username && !u.password;
  } catch { return false; }
}

export async function registerClient(input: unknown): Promise<{ client_id: string; client_name: string; redirect_uris: string[] }> {
  const b = (input && typeof input === 'object' ? input : {}) as { redirect_uris?: unknown; client_name?: unknown; token_endpoint_auth_method?: unknown };
  const uris = Array.isArray(b.redirect_uris) ? b.redirect_uris.filter((x): x is string => typeof x === 'string') : [];
  if (!uris.length || uris.length > 5 || !uris.every(allowedRedirect)) throw new ConflictError('invalid_redirect_uri', 'Csak a Claude visszahívási címe engedélyezett.');
  if (b.token_endpoint_auth_method !== undefined && b.token_endpoint_auth_method !== 'none') throw new ConflictError('invalid_client_metadata', 'Csak nyilvános kliens (PKCE) támogatott.');
  const id = 'mcp_' + randomBytes(16).toString('hex');
  const name = typeof b.client_name === 'string' ? b.client_name.slice(0, 100) : 'Claude';
  await q(`INSERT INTO mcp_clients (id, name, redirect_uris) VALUES ($1, $2, $3)`, [id, name, uris]);
  return { client_id: id, client_name: name, redirect_uris: uris };
}

export type AuthorizeParams = { client_id: string; redirect_uri: string; code_challenge: string; code_challenge_method: string; response_type: string; state?: string };
/** Az engedélyezési kérés ellenőrzése (az oldal megjelenítése előtt és a jóváhagyáskor is). */
export async function checkAuthorize(p: Partial<AuthorizeParams>): Promise<{ ok: true; clientName: string } | { ok: false; error: string; canRedirect: boolean }> {
  if (!(await mcpEnabled())) return { ok: false, error: 'A Claude-csatlakozó nincs bekapcsolva (Beállítások → Claude-csatlakozó, csak admin).', canRedirect: false };
  const c = p.client_id ? await q1<{ name: string; redirect_uris: string[] }>(`SELECT name, redirect_uris FROM mcp_clients WHERE id = $1`, [p.client_id]) : null;
  if (!c) return { ok: false, error: 'Ismeretlen kliens.', canRedirect: false };
  if (!p.redirect_uri || !c.redirect_uris.includes(p.redirect_uri) || !allowedRedirect(p.redirect_uri)) return { ok: false, error: 'Érvénytelen visszahívási cím.', canRedirect: false };
  if (p.response_type !== 'code') return { ok: false, error: 'unsupported_response_type', canRedirect: true };
  if (p.code_challenge_method !== 'S256' || !p.code_challenge || !/^[A-Za-z0-9_-]{43,128}$/.test(p.code_challenge)) return { ok: false, error: 'invalid_request', canRedirect: true };
  return { ok: true, clientName: c.name || 'Claude' };
}

/** Jóváhagyás után: egyszer használható kód (10 perc). */
export async function issueCode(p: AuthorizeParams, u: { id: string; role: Role }): Promise<string> {
  const chk = await checkAuthorize(p);
  if (!chk.ok) throw new ConflictError('invalid_request', chk.error);
  if (!MCP_ROLES.includes(u.role)) throw new ConflictError('access_denied', 'A Claude-csatlakozót csak Admin és Csapattag használhatja.');
  const code = token('mc_');
  await q(`INSERT INTO mcp_codes (code_hash, client_id, user_id, redirect_uri, challenge, expires_at) VALUES ($1,$2,$3,$4,$5, now() + make_interval(mins => $6))`,
    [sha(code), p.client_id, u.id, p.redirect_uri, p.code_challenge, CODE_TTL_MIN]);
  await audit({ userId: u.id, action: 'mcp_authorized', entityType: 'mcp_client', entityId: p.client_id });
  return code;
}

const s256 = (verifier: string) => createHash('sha256').update(verifier).digest('base64url');
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
export type TokenResponse = { access_token: string; token_type: 'Bearer'; expires_in: number; refresh_token: string; scope: string };
export class OAuthError extends Error { constructor(public code: string, msg: string, public status = 400) { super(msg); } }

async function newTokens(grantId: string | null, clientId: string, userId: string, oldRefreshHash?: string): Promise<TokenResponse> {
  const access = token('ma_'), refresh = token('mr_');
  if (grantId) {
    // forgatás: csak akkor, ha a régi frissítő kulcs még ugyanaz (két egyidejű frissítésből csak az egyik nyer)
    const r = await q(`UPDATE mcp_grants SET access_hash = $2, access_expires_at = now() + make_interval(secs => $3), refresh_hash = $4, refresh_expires_at = now() + make_interval(days => $5)
      WHERE id = $1 AND refresh_hash = $6 AND revoked_at IS NULL RETURNING id`, [grantId, sha(access), ACCESS_TTL_S, sha(refresh), REFRESH_TTL_DAYS, oldRefreshHash ?? '']);
    if (!r.length) throw new OAuthError('invalid_grant', 'A frissítő kulcs érvénytelen.');
  } else {
    await q(`INSERT INTO mcp_grants (client_id, user_id, access_hash, access_expires_at, refresh_hash, refresh_expires_at) VALUES ($1,$2,$3, now() + make_interval(secs => $4), $5, now() + make_interval(days => $6))`,
      [clientId, userId, sha(access), ACCESS_TTL_S, sha(refresh), REFRESH_TTL_DAYS]);
  }
  return { access_token: access, token_type: 'Bearer', expires_in: ACCESS_TTL_S, refresh_token: refresh, scope: 'olvasas' };
}

/** Token végpont: authorization_code (PKCE) vagy refresh_token (forgatással). */
export async function exchangeToken(f: Record<string, string>): Promise<TokenResponse> {
  if (!(await mcpEnabled())) throw new OAuthError('access_denied', 'A Claude-csatlakozó ki van kapcsolva.');
  if (f.grant_type === 'authorization_code') {
    // a kód az első próbálkozásnál elhasználódik (sikertelen ellenőrzésnél is) – ezért a hibát a tranzakció UTÁN dobjuk
    const res = await tx(async (c): Promise<{ err: OAuthError } | { ok: { clientId: string; userId: string } }> => {
      const r = (await c.query<{ client_id: string; user_id: string; redirect_uri: string; challenge: string; expired: boolean; used_at: string | null; role: Role; active: boolean }>(
        `SELECT k.client_id, k.user_id, k.redirect_uri, k.challenge, k.expires_at < now() AS expired, k.used_at, u.role, u.active
           FROM mcp_codes k JOIN users u ON u.id = k.user_id WHERE k.code_hash = $1 FOR UPDATE OF k`, [sha(f.code ?? '')])).rows[0];
      if (!r || r.used_at || r.expired) return { err: new OAuthError('invalid_grant', 'A kód érvénytelen vagy lejárt.') };
      await c.query(`UPDATE mcp_codes SET used_at = now() WHERE code_hash = $1`, [sha(f.code ?? '')]);
      if (r.client_id !== f.client_id || r.redirect_uri !== f.redirect_uri) return { err: new OAuthError('invalid_grant', 'A kód nem ehhez a klienshez tartozik.') };
      if (!f.code_verifier || !same(s256(f.code_verifier), r.challenge)) return { err: new OAuthError('invalid_grant', 'Hibás PKCE-ellenőrző.') };
      if (!r.active || !MCP_ROLES.includes(r.role)) return { err: new OAuthError('access_denied', 'A felhasználó nem használhatja a csatlakozót.') };
      return { ok: { clientId: r.client_id, userId: r.user_id } };
    });
    if ('err' in res) throw res.err;
    return newTokens(null, res.ok.clientId, res.ok.userId);
  }
  if (f.grant_type === 'refresh_token') {
    const g = await q1<{ id: string; client_id: string; user_id: string; ok: boolean }>(
      `SELECT g.id, g.client_id, g.user_id, (g.revoked_at IS NULL AND g.refresh_expires_at > now() AND u.active AND u.role = ANY($2)) AS ok
         FROM mcp_grants g JOIN users u ON u.id = g.user_id WHERE g.refresh_hash = $1`, [sha(f.refresh_token ?? ''), MCP_ROLES]);
    if (!g || !g.ok || (f.client_id && f.client_id !== g.client_id)) throw new OAuthError('invalid_grant', 'A frissítő kulcs érvénytelen.');
    return newTokens(g.id, g.client_id, g.user_id, sha(f.refresh_token ?? ''));
  }
  throw new OAuthError('unsupported_grant_type', 'Nem támogatott grant_type.');
}

export type McpUser = { id: string; name: string; role: Role; grantId: string };
/** A Bearer-kulcs ellenőrzése minden MCP-hívásnál (kikapcsolt csatlakozónál, visszavont vagy lejárt kulcsnál null). */
export async function verifyAccess(header: string | null): Promise<McpUser | null> {
  const m = /^Bearer\s+(ma_[A-Za-z0-9_-]{20,})$/.exec(header ?? '');
  if (!m || !(await mcpEnabled())) return null;
  const u = await q1<McpUser>(`SELECT u.id, u.name, u.role, g.id AS "grantId" FROM mcp_grants g JOIN users u ON u.id = g.user_id
     WHERE g.access_hash = $1 AND g.access_expires_at > now() AND g.revoked_at IS NULL AND u.active AND u.role = ANY($2)`, [sha(m[1]), MCP_ROLES]);
  if (u) await q(`UPDATE mcp_grants SET last_used_at = now() WHERE id = $1`, [u.grantId]);
  return u;
}

export type Grant = { id: string; user: string; client: string; created_at: string; last_used_at: string | null };
export async function listGrants(u: { id: string; role: Role }): Promise<Grant[]> {
  return q<Grant>(`SELECT g.id, us.name AS user, c.name AS client, g.created_at, g.last_used_at FROM mcp_grants g JOIN users us ON us.id = g.user_id JOIN mcp_clients c ON c.id = g.client_id
     WHERE g.revoked_at IS NULL AND (g.refresh_expires_at > now() OR g.access_expires_at > now()) AND ($1 OR g.user_id = $2) ORDER BY g.created_at DESC`, [u.role === 'admin', u.id]);
}
/** Visszavonás: a saját hozzáférést bárki, másét csak admin. */
export async function revokeGrant(id: string, u: { id: string; role: Role }) {
  const r = await q(`UPDATE mcp_grants SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL AND ($2 OR user_id = $3) RETURNING id`, [id, u.role === 'admin', u.id]);
  if (!r.length) throw new ConflictError('NOT_FOUND', 'Nincs ilyen hozzáférés (vagy nem a tiéd).');
  await audit({ userId: u.id, action: 'mcp_revoked', entityType: 'mcp_grant', entityId: id });
}
