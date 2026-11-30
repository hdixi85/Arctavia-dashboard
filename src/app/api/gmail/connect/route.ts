import { randomBytes } from 'node:crypto';
import { cookies } from 'next/headers';
import { currentUser } from '@/lib/auth';
import { baseUrl, buildAuthUrl, oauthClient, redirectUri } from '@/lib/mail/gmail-oauth';

export const dynamic = 'force-dynamic';
/** Admin: átirányítás a Google bejelentkezéshez (az info@ fiókkal kell belépni). */
export async function GET(req: Request) {
  const u = await currentUser();
  const back = (q: string) => Response.redirect(`${baseUrl(req)}/beallitasok?gmail=${q}#gmail`, 303);
  if (!u) return Response.redirect(`${baseUrl(req)}/belepes`, 303);
  if (u.role !== 'admin') return back('nem_admin');
  if (!oauthClient().clientId || !oauthClient().clientSecret) return back('nincs_kliens');
  const state = randomBytes(24).toString('base64url');
  (await cookies()).set('gmail_oauth_state', state, {
    httpOnly: true, sameSite: 'lax', path: '/api/gmail', maxAge: 600,
    secure: process.env.NODE_ENV === 'production' && process.env.INSECURE_COOKIES !== '1',
  });
  return Response.redirect(buildAuthUrl(state, redirectUri(req), process.env.MAIL_FROM_ADDRESS || 'info@arctavia.games'), 303);
}
