import { cookies } from 'next/headers';
import { currentUser } from '@/lib/auth';
import { baseUrl } from '@/lib/mail/gmail-oauth';
import { connectYoutube, ytRedirect } from '@/lib/youtube-account';

export const dynamic = 'force-dynamic';
/** Google visszahívás: állapot-ellenőrzés, tokencsere, a csatorna lekérése, titkosított mentés. */
export async function GET(req: Request) {
  const url = new URL(req.url), back = (q: string) => Response.redirect(`${baseUrl(req)}/beallitasok?f=marketing&yt=${q}#videotar`, 303);
  const u = await currentUser();
  if (!u || u.role !== 'admin') return back('nem_admin');
  const jar = await cookies(), expected = jar.get('youtube_oauth_state')?.value;
  jar.delete({ name: 'youtube_oauth_state', path: '/api/settings/video' });
  if (url.searchParams.get('error')) return back('megszakitva');
  const code = url.searchParams.get('code');
  if (!code || !expected || url.searchParams.get('state') !== expected) return back('ervenytelen');
  try { return back(await connectYoutube(code, ytRedirect(req), u.id)); }
  catch (e) { console.error('YouTube-összekapcsolás:', e instanceof Error ? e.message : 'hiba'); return back('hiba'); }
}
