import { randomBytes } from 'node:crypto';
import { cookies } from 'next/headers';
import { currentUser } from '@/lib/auth';
import { baseUrl } from '@/lib/mail/gmail-oauth';
import { ytAuthUrl, ytClientReady, ytRedirect } from '@/lib/youtube-account';

export const dynamic = 'force-dynamic';
/** Admin: átirányítás a Google-höz a saját YouTube-csatorna összekapcsolásához. */
export async function GET(req: Request) {
  const u = await currentUser();
  const back = (q: string) => Response.redirect(`${baseUrl(req)}/beallitasok?f=marketing&yt=${q}#videotar`, 303);
  if (!u) return Response.redirect(`${baseUrl(req)}/belepes`, 303);
  if (u.role !== 'admin') return back('nem_admin');
  if (!ytClientReady()) return back('nincs_kliens');
  const state = randomBytes(24).toString('base64url');
  (await cookies()).set('youtube_oauth_state', state, { httpOnly: true, sameSite: 'lax', path: '/api/settings/video', maxAge: 600, secure: process.env.NODE_ENV === 'production' && process.env.INSECURE_COOKIES !== '1' });
  return Response.redirect(ytAuthUrl(state, ytRedirect(req)), 303);
}
