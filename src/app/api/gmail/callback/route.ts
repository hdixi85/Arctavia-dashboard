import { cookies } from 'next/headers';
import { audit } from '@/lib/audit';
import { currentUser } from '@/lib/auth';
import { normEmail } from '@/lib/email';
import { mailProvider } from '@/lib/mail';
import { baseUrl, exchangeCode, redirectUri } from '@/lib/mail/gmail-oauth';
import { setSecret } from '@/lib/secrets';
import { resetSendAsCache } from '@/lib/send';

export const dynamic = 'force-dynamic';
/** Google visszahívás: állapot-ellenőrzés, tokencsere, fiók ellenőrzése, titkosított mentés. */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const back = (q: string) => Response.redirect(`${baseUrl(req)}/beallitasok?gmail=${q}#gmail`, 303);
  const u = await currentUser();
  if (!u || u.role !== 'admin') return back('nem_admin');
  const jar = await cookies();
  const expected = jar.get('gmail_oauth_state')?.value;
  jar.delete({ name: 'gmail_oauth_state', path: '/api/gmail' });
  if (url.searchParams.get('error')) return back('megszakitva');
  const code = url.searchParams.get('code');
  if (!code || !expected || url.searchParams.get('state') !== expected) return back('ervenytelen');
  try {
    const t = await exchangeCode(code, redirectUri(req));
    if (!t.refreshToken) return back('nincs_refresh');
    const p = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/profile', { headers: { Authorization: `Bearer ${t.accessToken}` } });
    const email = p.ok ? normEmail(((await p.json()) as { emailAddress: string }).emailAddress) : '';
    const want = normEmail(process.env.MAIL_FROM_ADDRESS || 'info@arctavia.games');
    if (email !== want) {
      await audit({ userId: u.id, action: 'gmail_wrong_account', entityType: 'settings', details: { email } });
      return back('rossz_fiok');
    }
    await setSecret('gmail', { refreshToken: t.refreshToken, email, connectedAt: new Date().toISOString(), scope: t.scope }, u.id);
    (mailProvider() as { resetToken?: () => void }).resetToken?.();
    resetSendAsCache();
    await audit({ userId: u.id, action: 'gmail_connected', entityType: 'settings', details: { email } });
    return back('ok');
  } catch (e) {
    console.error(e);
    return back('hiba');
  }
}
