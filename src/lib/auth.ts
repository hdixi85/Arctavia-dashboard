import { cache } from 'react';
import bcrypt from 'bcryptjs';
import { createHash, randomBytes } from 'node:crypto';
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { audit } from './audit';
import { q, q1 } from './db';
import { createChallenge } from './mfa';
import { apiDenied, hasArea, homeOf, type Area, type Role } from './permissions';

export type User = { id: string; email: string; name: string; role: Role; tabs: string[]; mfa?: boolean; mfa_required?: boolean };
const COOKIE = 'ad_session';
export const MFA_COOKIE = 'ad_mfa';
const TTL_DAYS = 30;
const hash = (s: string) => createHash('sha256').update(s).digest('hex');

// Egyszerű, folyamaton belüli belépési korlát (5 próbálkozás / 10 perc / cím)
const attempts = new Map<string, { n: number; until: number }>();

/** Jelszó-ellenőrzés (zárolással), süti nélkül. */
export async function verifyCredentials(email: string, password: string): Promise<(User & { password_hash: string; active: boolean }) | null> {
  const key = email.trim().toLowerCase();
  const a = attempts.get(key);
  if (a && a.n >= 5 && a.until > Date.now()) return null;
  const u = await q1<User & { password_hash: string; active: boolean }>('SELECT * FROM users WHERE email = $1', [key]);
  const ok = !!u && u.active && (await bcrypt.compare(password, u.password_hash));
  if (!ok) {
    attempts.set(key, { n: (a && a.until > Date.now() ? a.n : 0) + 1, until: Date.now() + 10 * 60_000 });
    await audit({ action: 'login_failed', entityType: 'user', entityId: key });
    return null;
  }
  attempts.delete(key);
  return u!;
}

/** Belépés. Ha a kétlépcsős belépés be van kapcsolva, még NEM indul munkamenet: rövid életű jelző süti, a kódot a /api/auth/login/mfa kéri. */
export async function login(email: string, password: string): Promise<User | { needsMfa: true } | null> {
  const u = await verifyCredentials(email, password);
  if (!u) return null;
  if ((u as { mfa_enabled_at?: string | null }).mfa_enabled_at) {
    const token = await createChallenge(u.id);
    (await cookies()).set(MFA_COOKIE, token, { httpOnly: true, sameSite: 'strict', path: '/api/auth/login', maxAge: 5 * 60,
      secure: process.env.NODE_ENV === 'production' && process.env.INSECURE_COOKIES !== '1' });
    await audit({ userId: u.id, action: 'login_password_ok', entityType: 'user', entityId: u.id });
    return { needsMfa: true };
  }
  await startSession(u.id);
  await audit({ userId: u!.id, action: 'login', entityType: 'user', entityId: u!.id });
  return { id: u!.id, email: u!.email, name: u!.name, role: u!.role, tabs: u!.tabs ?? [] };
}

/** Munkamenet-süti egy már ellenőrzött felhasználónak (belépés, elfogadott meghívó). */
export async function startSession(userId: string): Promise<void> {
  const token = randomBytes(32).toString('base64url');
  await q(`INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, now() + interval '${TTL_DAYS} days')`, [hash(token), userId]);
  (await cookies()).set(COOKIE, token, {
    httpOnly: true, sameSite: 'lax', path: '/', maxAge: TTL_DAYS * 86400,
    secure: process.env.NODE_ENV === 'production' && process.env.INSECURE_COOKIES !== '1',
  });
}

export async function logout(): Promise<void> {
  const c = await cookies();
  const t = c.get(COOKIE)?.value;
  if (t) await q('DELETE FROM sessions WHERE token_hash = $1', [hash(t)]);
  c.delete(COOKIE);
}

/** Egy oldalkérésen belül egyszer olvassa (a keret, az oldalrész és az oldal is kéri). */
export const currentUser = cache(async (): Promise<User | null> => {
  const t = (await cookies()).get(COOKIE)?.value;
  if (!t) return null;
  return q1<User>(
    `SELECT u.id, u.email, u.name, u.role, u.tabs, u.mfa_enabled_at IS NOT NULL AS mfa,
       coalesce((SELECT value = 'true'::jsonb FROM app_settings WHERE key = 'auth.mfa_required'), false) AS mfa_required
     FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = $1 AND s.expires_at > now() AND u.active`, [hash(t)]);
});

/** Oldalakhoz: bejelentkezés nélkül a belépő oldalra irányít. */
export async function requirePageUser(): Promise<User> {
  const u = await currentUser();
  if (!u) redirect('/belepes');
  return u;
}

/** Oldalrészhez: ha a szerepe nem engedi, a saját kezdőoldalára kerül (közvetlen linkkel sem látja). */
export async function requireArea(area: Area): Promise<User> {
  const u = await requirePageUser();
  if (!hasArea(u, area)) redirect(homeOf(u));
  return u;
}

/** API-hoz: szerveroldali hozzáférés-ellenőrzés + egyszerű CSRF-védelem módosító kéréseknél. */
export async function requireApiUser(req: Request, opts: { admin?: boolean } = {}): Promise<User | Response> {
  if (req.method !== 'GET') {
    const origin = req.headers.get('origin');
    const h = await headers();
    const host = h.get('x-forwarded-host') ?? h.get('host');   // tárhely-proxy mögött a nyilvános host
    if (origin && host && new URL(origin).host !== host) return Response.json({ error: 'Tiltott kérés (origin).' }, { status: 403 });
    if (!(req.headers.get('content-type') ?? '').includes('application/json')) return Response.json({ error: 'JSON kérés szükséges.' }, { status: 415 });
  }
  const u = await currentUser();
  if (!u) return Response.json({ error: 'Bejelentkezés szükséges.' }, { status: 401 });
  // kötelező kétlépcsős belépés: amíg be nem állítja, csak a saját fiókja (belépés, kód beállítása) és az értesítések érhetők el
  if (mfaSetupBlocked(u, new URL(req.url).pathname)) return Response.json({ error: MFA_SETUP_MSG, code: 'MFA_SETUP' }, { status: 403 });
  if (opts.admin && u.role !== 'admin') return Response.json({ error: 'Ehhez admin jogosultság kell.' }, { status: 403 });
  // szerep szerinti hozzáférés minden végponton (terület, olvasó = csak olvasás, e-mail küldés)
  const denied = apiDenied(u, req.method, new URL(req.url).pathname);
  if (denied) return Response.json({ error: denied }, { status: 403 });
  return u;
}

export async function hashPassword(pw: string) { return bcrypt.hash(pw, 11); }
export const MFA_SETUP_MSG = 'A kétlépcsős belépés kötelező: előbb kapcsold be (Beállítások → Kétlépcsős belépés).';
const MFA_SETUP_API = /^\/api\/(auth|changes|notifications|push)(\/|$)/;
/** Kötelező kétlépcsős belépésnél, amíg a felhasználó be nem állítja: csak a saját fiókja (belépés, kód) és az értesítések. */
export const mfaSetupBlocked = (u: Pick<User, 'mfa' | 'mfa_required'>, pathname: string) => !!u.mfa_required && !u.mfa && !MFA_SETUP_API.test(pathname);
