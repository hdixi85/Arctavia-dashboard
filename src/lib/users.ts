import { randomBytes, timingSafeEqual } from 'node:crypto';
import { audit } from './audit';
import { hashPassword } from './auth';
import { q, q1, tx } from './db';
import { isValidEmail, normEmail } from './email';
import { ConflictError } from './errors';

export const tempPassword = () => randomBytes(9).toString('base64url');   // 12 karakter

export async function userCount() { return (await q1<{ n: number }>('SELECT count(*)::int AS n FROM users'))!.n; }

/** Első indítás: csak ha még NINCS felhasználó, és a SETUP_CODE egyezik (a tárhely környezeti beállításaiból másolható). */
export async function firstAdmin(input: { code: string; email: string; name: string; password: string }) {
  const want = process.env.SETUP_CODE ?? '';
  if (want.length < 16) throw new ConflictError('SETUP_DISABLED', 'Az első indítás nincs engedélyezve (hiányzik a SETUP_CODE a szerver beállításaiból).');
  const a = Buffer.from(input.code.trim()), b = Buffer.from(want);
  if (a.length !== b.length || !timingSafeEqual(a, b)) throw new ConflictError('BAD_CODE', 'Hibás telepítési kód.');
  const email = normEmail(input.email);
  if (!isValidEmail(email) || !input.name.trim()) throw new ConflictError('BAD_INPUT', 'Adj meg nevet és érvényes e-mail-címet.');
  if (input.password.length < 10) throw new ConflictError('BAD_INPUT', 'A jelszó legalább 10 karakter legyen.');
  const hash = await hashPassword(input.password);
  return tx(async (c) => {
    await c.query('SELECT pg_advisory_xact_lock(424242)');                       // két párhuzamos kérésből csak egy nyerhet
    if ((await c.query('SELECT 1 FROM users LIMIT 1')).rowCount) throw new ConflictError('ALREADY', 'A rendszer már be van állítva – lépj be.');
    const r = await c.query<{ id: string }>(`INSERT INTO users (email, name, password_hash, role) VALUES ($1,$2,$3,'admin') RETURNING id`, [email, input.name.trim(), hash]);
    await audit({ userId: r.rows[0].id, action: 'first_admin_created', entityType: 'user', entityId: r.rows[0].id }, c);
    return r.rows[0].id;
  });
}

export async function listUsers() {
  return q<{ id: string; email: string; name: string; role: 'admin' | 'member'; active: boolean; created_at: string }>('SELECT id, email, name, role, active, created_at FROM users ORDER BY active DESC, name');
}

export async function addUser(input: { email: string; name: string; role: 'admin' | 'member' }, by: string) {
  const email = normEmail(input.email);
  if (!isValidEmail(email) || !input.name.trim()) throw new ConflictError('BAD_INPUT', 'Adj meg nevet és érvényes e-mail-címet.');
  const pw = tempPassword();
  const r = await q<{ id: string }>(`INSERT INTO users (email, name, password_hash, role) VALUES ($1,$2,$3,$4) ON CONFLICT (email) DO NOTHING RETURNING id`,
    [email, input.name.trim(), await hashPassword(pw), input.role]);
  if (!r.length) throw new ConflictError('EXISTS', 'Ezzel a címmel már van felhasználó.');
  await audit({ userId: by, action: 'user_created', entityType: 'user', entityId: r[0].id, details: { email, role: input.role } });
  return { id: r[0].id, tempPassword: pw };
}

export async function setUserActive(id: string, active: boolean, by: string) {
  if (id === by && !active) throw new ConflictError('SELF', 'Saját magadat nem tilthatod le.');
  const r = await q('UPDATE users SET active = $2 WHERE id = $1 RETURNING id', [id, active]);
  if (!r.length) throw new ConflictError('NOT_FOUND', 'Nincs ilyen felhasználó.');
  if (!active) await q('DELETE FROM sessions WHERE user_id = $1', [id]);
  await audit({ userId: by, action: active ? 'user_enabled' : 'user_disabled', entityType: 'user', entityId: id });
}

export async function resetUserPassword(id: string, by: string) {
  const pw = tempPassword();
  const r = await q('UPDATE users SET password_hash = $2 WHERE id = $1 RETURNING id', [id, await hashPassword(pw)]);
  if (!r.length) throw new ConflictError('NOT_FOUND', 'Nincs ilyen felhasználó.');
  await q('DELETE FROM sessions WHERE user_id = $1', [id]);
  await audit({ userId: by, action: 'user_password_reset', entityType: 'user', entityId: id });
  return pw;
}
