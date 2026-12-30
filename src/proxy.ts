import { createHash } from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { q1 } from '@/lib/db';
import { hasArea, homeOf, pageArea, type Role } from '@/lib/permissions';

/**
 * Hozzáférés-kapu MINDEN oldalra, még a renderelés előtt.
 * Ok: a Next.js a layoutot és az oldalt párhuzamosan rendereli, ezért a layoutban lévő ellenőrzés
 * átirányít ugyan, de az oldal tartalma (pl. levéltárgyak) bekerülhet a válasz törzsébe. Itt a kérés
 * el sem jut az oldalig: belépés nélkül → /belepes, nem engedélyezett fül → a saját kezdőoldal.
 * Az API-kat külön a requireApiUser / apiDenied védi.
 */
const PUBLIC = [/^\/belepes(\/|$)/, /^\/elso-inditas(\/|$)/, /^\/meghivo(\/|$)/, /^\/offline\.html$/];
const hash = (s: string) => createHash('sha256').update(s).digest('hex');

export async function proxy(req: NextRequest) {
  const path = req.nextUrl.pathname;
  if (PUBLIC.some((r) => r.test(path))) return NextResponse.next();
  const token = req.cookies.get('ad_session')?.value;
  const u = token ? await q1<{ role: Role; tabs: string[] | null; mfa: boolean; mfa_required: boolean }>(
    `SELECT u.role, u.tabs, u.mfa_enabled_at IS NOT NULL AS mfa,
       coalesce((SELECT value = 'true'::jsonb FROM app_settings WHERE key = 'auth.mfa_required'), false) AS mfa_required
     FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = $1 AND s.expires_at > now() AND u.active`, [hash(token)]).catch(() => null) : null;
  if (!u) {
    // a Claude-csatlakozó jóváhagyó oldala: belépés után ide térjen vissza (csak ez az egy cél engedett, lásd safeReturn)
    const login = new URL('/belepes', req.url);
    if (/^\/oauth\/authorize$/.test(path)) login.searchParams.set('vissza', path + req.nextUrl.search);
    return NextResponse.redirect(login);
  }
  // kötelező kétlépcsős belépés: amíg be nem állítja, csak a beállító oldal érhető el
  if (u.mfa_required && !u.mfa && !/^\/beallitasok\/ketlepcsos(\/|$)/.test(path)) return NextResponse.redirect(new URL('/beallitasok/ketlepcsos', req.url));
  if (path === '/') return NextResponse.redirect(new URL(homeOf(u), req.url));   // induláskor ne épüljön fel egy külön oldal csak az átirányításért
  const area = pageArea(path);
  if (area && !hasArea(u, area)) return NextResponse.redirect(new URL(homeOf(u), req.url));
  // Beállítások: mindenki eléri (a saját fiókját); a csapatbeállításokat az oldal maga szűri szerep szerint
  return NextResponse.next();
}

export const config = {
  // minden oldal, kivéve az API-t, a Next belső fájljait és a statikus fájlokat (amelyekben pont van: ikon, sw.js, manifest…)
  matcher: ['/((?!api/|_next/|.*\\..*).*)'],
};
