import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../scripts/env';
import { closePool, pool, q1 } from '@/lib/db';
import { GmailProvider } from '@/lib/mail/gmail-provider';
import { buildAuthUrl, exchangeCode, redirectUri } from '@/lib/mail/gmail-oauth';
import { vapidKeys } from '@/lib/push';
import { decrypt, encrypt, getSecret, setSecret } from '@/lib/secrets';
import { addUser, firstAdmin, resetUserPassword, setUserActive } from '@/lib/users';
import { verifyCredentials as login } from '@/lib/auth';
import { migrate } from '../scripts/migrate';

const env = { ...process.env };
beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  process.env.SESSION_SECRET = 'teszt-session-secret-0123456789abcdef';
  process.env.SETUP_CODE = 'teszt-setup-kod-0123456789';
});
afterEach(() => { process.env = { ...env }; vi.unstubAllGlobals(); });
afterAll(closePool);

describe('első indítás és felhasználók', () => {
  it('csak helyes kóddal, csak egyszer (párhuzamosan is) jön létre az első admin', async () => {
    const base = { email: 'dani@arctavia.games', name: 'Dani', password: 'eleg-hosszu-jelszo' };
    await expect(firstAdmin({ ...base, code: 'rossz' })).rejects.toThrow('Hibás telepítési kód');
    const r = await Promise.allSettled([firstAdmin({ ...base, code: process.env.SETUP_CODE! }), firstAdmin({ ...base, email: 'x@arctavia.games', code: process.env.SETUP_CODE! })]);
    expect(r.filter((x) => x.status === 'fulfilled').length).toBe(1);
    expect((await q1<{ n: number }>('SELECT count(*)::int AS n FROM users'))!.n).toBe(1);
    process.env.SETUP_CODE = '';
    await expect(firstAdmin({ ...base, code: '' })).rejects.toThrow('nincs engedélyezve');
  });
  it('admin felhasználót ad hozzá ideiglenes jelszóval, letiltott nem léphet be', async () => {
    const adminId = await firstAdmin({ email: 'dani@arctavia.games', name: 'Dani', password: 'eleg-hosszu-jelszo', code: process.env.SETUP_CODE! });
    const m = await addUser({ email: 'Mark.Ablonczy@arctavia.games', name: 'Márk', role: 'csapattag' }, adminId);
    expect(m.tempPassword.length).toBeGreaterThanOrEqual(12);
    expect(await login('mark.ablonczy@arctavia.games', m.tempPassword)).not.toBeNull();
    await expect(addUser({ email: 'mark.ablonczy@arctavia.games', name: 'X', role: 'csapattag' }, adminId)).rejects.toThrow('már van');
    await setUserActive(m.id, false, adminId);
    expect(await login('mark.ablonczy@arctavia.games', m.tempPassword)).toBeNull();
    await expect(setUserActive(adminId, false, adminId)).rejects.toThrow('Saját');
    await setUserActive(m.id, true, adminId);
    const pw2 = await resetUserPassword(m.id, adminId);
    expect(await login('mark.ablonczy@arctavia.games', m.tempPassword)).toBeNull();
    expect(await login('mark.ablonczy@arctavia.games', pw2)).not.toBeNull();
  });
});

describe('titkok', () => {
  it('titkosítva tárol; más SESSION_SECRET-tel nem olvasható', async () => {
    const box = encrypt('titok', 'gmail');
    expect(box).not.toContain('titok');
    expect(decrypt(box, 'gmail')).toBe('titok');
    expect(() => decrypt(box, 'vapid')).toThrow();
    await setSecret('gmail', { refreshToken: 'rt-1', email: 'info@arctavia.games', connectedAt: 'x' }, null);
    const raw = await q1<{ value: unknown }>(`SELECT value FROM app_settings WHERE key = 'secret.gmail'`);
    expect(JSON.stringify(raw!.value)).not.toContain('rt-1');
    process.env.SESSION_SECRET = 'masik-secret-0123456789abcdefghij';
    expect(await getSecret('gmail')).toBeNull();
  });
  it('VAPID-kulcs magától generálódik egyszer, és megmarad', async () => {
    delete process.env.VAPID_PUBLIC_KEY; delete process.env.VAPID_PRIVATE_KEY;
    const k = await vapidKeys();
    expect(k?.publicKey.length).toBeGreaterThan(40);
    expect((await getSecret<{ publicKey: string }>('vapid'))!.publicKey).toBe(k!.publicKey);
  });
});

describe('Gmail-csatlakoztatás', () => {
  it('jóváhagyási cím: offline hozzáférés, consent; olvasás, küldés, olvasottnak jelölés, naptáresemény', () => {
    process.env.GOOGLE_CLIENT_ID = 'cid'; process.env.APP_URL = 'https://arctavia-desk.onrender.com';
    const u = new URL(buildAuthUrl('st', redirectUri(), 'info@arctavia.games'));
    expect(u.origin + u.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(u.searchParams.get('access_type')).toBe('offline');
    expect(u.searchParams.get('prompt')).toBe('consent');
    expect(u.searchParams.get('redirect_uri')).toBe('https://arctavia-desk.onrender.com/api/gmail/callback');
    expect(u.searchParams.get('scope')).toBe('https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/gmail.modify https://www.googleapis.com/auth/calendar.events');
    expect(u.searchParams.get('state')).toBe('st');
  });
  it('tokencsere, majd a Gmail-adapter a tárolt refresh tokent használja', async () => {
    process.env.GOOGLE_CLIENT_ID = 'cid'; process.env.GOOGLE_CLIENT_SECRET = 'csec';
    const seen: string[] = [];
    const f = vi.fn(async (url: string, init?: RequestInit) => {
      seen.push(`${url} ${init?.body ?? ''}`);
      if (url.includes('oauth2.googleapis.com/token')) return new Response(JSON.stringify({ access_token: 'at', refresh_token: 'rt-2', expires_in: 3600 }), { status: 200 });
      return new Response(JSON.stringify({ emailAddress: 'info@arctavia.games' }), { status: 200 });
    });
    const t = await exchangeCode('code-1', 'https://x/api/gmail/callback', f as unknown as typeof fetch);
    expect(t.refreshToken).toBe('rt-2');
    expect(seen[0]).toContain('grant_type=authorization_code');
    await setSecret('gmail', { refreshToken: 'rt-2', email: 'info@arctavia.games', connectedAt: 'x' }, null);
    vi.stubGlobal('fetch', f);
    const g = new GmailProvider({ clientId: 'cid', clientSecret: 'csec', refreshToken: '' });
    const s = await g.status();
    expect(s.connected).toBe(true);
    expect(seen.some((x) => x.includes('refresh_token=rt-2'))).toBe(true);
    expect(await g.canSendAs('info@arctavia.games')).toBe(true);           // elsődleges cím: a profil alapján
    expect(await g.canSendAs('masik@arctavia.games')).toBe(false);         // alias-lista itt nem ad vissza semmit
  });
  it('csatlakoztatás nélkül érthető állapotüzenet', async () => {
    const s = await new GmailProvider({ clientId: 'cid', clientSecret: 'csec', refreshToken: '' }).status();
    expect(s.connected).toBe(false);
    expect(s.detail).toContain('Gmail csatlakoztatása');
  });
  it('kíméletes szinkron: a változatlan szálat nem tölti le; kvótahibánál megáll, nem „szakad le”', async () => {
    process.env.GOOGLE_CLIENT_ID = 'cid'; process.env.GOOGLE_CLIENT_SECRET = 'csec';
    await setSecret('gmail', { refreshToken: 'rt', email: 'info@arctavia.games', connectedAt: 'x' }, null);
    const gets: string[] = [];
    const msg = (id: string) => ({ id, threadId: id, labelIds: ['INBOX'], internalDate: String(Date.now()), payload: { mimeType: 'text/plain', headers: [{ name: 'From', value: 'A <a@x.example>' }, { name: 'Subject', value: 'S' + id }], body: { data: Buffer.from('hi').toString('base64url') } } });
    let quota = false;
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.includes('oauth2')) return new Response(JSON.stringify({ access_token: 'at', expires_in: 3600 }));
      if (url.endsWith('/profile')) return new Response(JSON.stringify({ emailAddress: 'info@arctavia.games' }));
      if (url.includes('/threads?')) return new Response(JSON.stringify({ threads: [{ id: 't1', historyId: '10' }, { id: 't2', historyId: '20' }, { id: 't3', historyId: '30' }] }));
      const id = url.split('/threads/')[1].split('?')[0]; gets.push(id);
      if (quota && id === 't3') return new Response(JSON.stringify({ error: { code: 403, message: "Quota exceeded for quota metric 'Total Query Cost'" } }), { status: 403 });
      return new Response(JSON.stringify({ id, historyId: id === 't1' ? '10' : '21', messages: [msg(id)] }));
    }));
    const g = new GmailProvider({ clientId: 'cid', clientSecret: 'csec', refreshToken: '' });
    const r1 = await g.fetchThreads({ sinceDays: 30, known: new Map([['t1', '10']]) });
    expect(gets).toEqual(['t2', 't3']);
    expect(r1.skipped).toBe(1);
    expect(r1.limited).toBe(false);
    quota = true; gets.length = 0;
    const r2 = await g.fetchThreads({ sinceDays: 30, known: new Map() });
    expect(r2.limited).toBe(true);
    expect(r2.threads.map((t) => t.providerThreadId)).toEqual(['t1', 't2']);
    const st = await g.status();
    expect(st.connected).toBe(true);                      // kvótahiba ≠ kapcsolat megszakadt
  }, 20_000);
});
