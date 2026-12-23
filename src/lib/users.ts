import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { audit } from './audit';
import { hashPassword } from './auth';
import { q, q1, tx } from './db';
import { isValidEmail, normEmail, teamDomains } from './email';
import { mailProvider } from './mail';
import { READER_TABS, ROLE_DESC, ROLE_LABEL, ROLES, type Role } from './permissions';
import { getSendConfig } from './settings';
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
  return q<{ id: string; email: string; name: string; role: Role; tabs: string[]; active: boolean; created_at: string; mfa: boolean }>('SELECT id, email, name, role, tabs, active, created_at, mfa_enabled_at IS NOT NULL AS mfa FROM users ORDER BY active DESC, name');
}

export async function addUser(input: { email: string; name: string; role: Role }, by: string) {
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
  await tx(async (c) => {
    const r = await c.query('UPDATE users SET active = $2 WHERE id = $1 RETURNING id', [id, active]);
    if (!r.rowCount) throw new ConflictError('NOT_FOUND', 'Nincs ilyen felhasználó.');
    let released = 0;
    if (!active) {
      await c.query('DELETE FROM sessions WHERE user_id = $1', [id]);
      // Dani 2026-12-23: akit eltávolítunk, annak a nyitott feladatai újra kiosztásra várnak (nem vesznek el)
      const t = await c.query<{ id: string }>(`UPDATE todos SET owner_id = NULL, owner = '', division = NULL, division_run = NULL, status = 'uj', blocked_reason = NULL, updated_at = now()
        WHERE owner_id = $1 AND deleted_at IS NULL AND status NOT IN ('kesz', 'elutasitott') RETURNING id`, [id]);
      released = t.rowCount ?? 0;
      for (const x of t.rows) await c.query(`INSERT INTO todo_events (todo_id, user_id, kind, from_value, to_value) VALUES ($1, $2, 'felelos', (SELECT name FROM users WHERE id = $3), 'kiosztásra vár')`, [x.id, by, id]);
    }
    await audit({ userId: by, action: active ? 'user_enabled' : 'user_disabled', entityType: 'user', entityId: id, details: { releasedTasks: released } }, c);
  });
}

export async function resetUserPassword(id: string, by: string) {
  const pw = tempPassword();
  const r = await q('UPDATE users SET password_hash = $2 WHERE id = $1 RETURNING id', [id, await hashPassword(pw)]);
  if (!r.length) throw new ConflictError('NOT_FOUND', 'Nincs ilyen felhasználó.');
  await q('DELETE FROM sessions WHERE user_id = $1', [id]);
  await audit({ userId: by, action: 'user_password_reset', entityType: 'user', entityId: id });
  return pw;
}

// ---------------------------------------------------------------------------------------------
// Szerepek és meghívók. Meghívni és szerepet váltani csak admin tud (az API ezt ellenőrzi).
const cleanTabs = (role: Role, tabs: string[] | undefined) => (role === 'olvaso' ? READER_TABS.filter((t) => (tabs ?? []).includes(t)) : []);

/** Szerepváltás – azonnal érvényes (minden kérésnél a friss szerep számít). Saját magát nem válthatja le, és mindig marad admin. */
export async function setUserRole(id: string, role: Role, tabs: string[] | undefined, by: string) {
  if (!ROLES.includes(role)) throw new ConflictError('BAD_ROLE', 'Ismeretlen szerep.');
  if (id === by && role !== 'admin') throw new ConflictError('SELF', 'A saját admin szerepedet nem veheted el.');
  const t = cleanTabs(role, tabs);
  if (role === 'olvaso' && !t.length) throw new ConflictError('NO_TABS', 'Olvasónál válassz legalább egy fület.');
  await tx(async (c) => {
    const r = await c.query('UPDATE users SET role = $2, tabs = $3 WHERE id = $1 RETURNING id', [id, role, t]);
    if (!r.rowCount) throw new ConflictError('NOT_FOUND', 'Nincs ilyen felhasználó.');
    if (!(await c.query(`SELECT 1 FROM users WHERE role = 'admin' AND active`)).rowCount) throw new ConflictError('LAST_ADMIN', 'Legalább egy aktív adminnak maradnia kell.');
    await audit({ userId: by, action: 'user_role_changed', entityType: 'user', entityId: id, details: { role, tabs: t } }, c);
  });
}

export const INVITE_DAYS = 7;
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
export const inviteLink = (base: string, token: string) => `${base.replace(/\/+$/, '')}/meghivo/${token}`;
export const isExternal = (email: string) => !teamDomains().concat(['xrealgames.com', 'xreal.games']).includes(normEmail(email).split('@')[1] ?? '');

export type Invitation = { id: string; email: string; name: string; role: Role; tabs: string[]; expires_at: string; created_at: string; sent_at: string | null; accepted_at: string | null; revoked_at: string | null };
export async function listInvitations(): Promise<Invitation[]> {
  return q<Invitation>(`SELECT id, email, name, role, tabs, expires_at, created_at, sent_at, accepted_at, revoked_at FROM invitations
    WHERE accepted_at IS NULL AND revoked_at IS NULL AND expires_at > now() ORDER BY created_at DESC`);
}

/** Új meghívó: egyszer használható, 7 napig érvényes, csak erre a címre. A link titkos része csak most látszik (hash-t tárolunk). */
export async function createInvitation(input: { email: string; name: string; role: Role; tabs?: string[] }, by: string): Promise<{ id: string; token: string; external: boolean }> {
  const email = normEmail(input.email);
  if (!isValidEmail(email) || !input.name.trim()) throw new ConflictError('BAD_INPUT', 'Adj meg nevet és érvényes e-mail-címet.');
  if (!ROLES.includes(input.role)) throw new ConflictError('BAD_ROLE', 'Ismeretlen szerep.');
  const tabs = cleanTabs(input.role, input.tabs);
  if (input.role === 'olvaso' && !tabs.length) throw new ConflictError('NO_TABS', 'Olvasónál válassz legalább egy fület.');
  if (await q1('SELECT 1 FROM users WHERE email = $1', [email])) throw new ConflictError('EXISTS', 'Ezzel a címmel már van felhasználó – a szerepét a listában módosíthatod.');
  const token = randomBytes(32).toString('base64url');
  const id = await tx(async (c) => {
    // ugyanarra a címre a korábbi, még nem használt meghívó érvénytelen lesz
    await c.query(`UPDATE invitations SET revoked_at = now() WHERE lower(email) = $1 AND accepted_at IS NULL AND revoked_at IS NULL`, [email]);
    const r = await c.query<{ id: string }>(`INSERT INTO invitations (email, name, role, tabs, token_hash, expires_at, created_by)
      VALUES ($1,$2,$3,$4,$5, now() + make_interval(days => $6), $7) RETURNING id`, [email, input.name.trim().slice(0, 100), input.role, tabs, sha(token), INVITE_DAYS, by]);
    await audit({ userId: by, action: 'invitation_created', entityType: 'invitation', entityId: r.rows[0].id, details: { email, role: input.role, tabs } }, c);
    return r.rows[0].id;
  });
  return { id, token, external: isExternal(email) };
}

export async function revokeInvitation(id: string, by: string) {
  await q(`UPDATE invitations SET revoked_at = now() WHERE id = $1 AND accepted_at IS NULL`, [id]);
  await audit({ userId: by, action: 'invitation_revoked', entityType: 'invitation', entityId: id });
}

/** Érvényes meghívó a link alapján (a nyilvános elfogadó oldalhoz). */
export async function invitationByToken(token: string) {
  if (!/^[A-Za-z0-9_-]{40,60}$/.test(token)) return null;
  return q1<Invitation>(`SELECT id, email, name, role, tabs, expires_at, created_at, sent_at, accepted_at, revoked_at FROM invitations WHERE token_hash = $1`, [sha(token)]);
}
export const invitationState = (i: Invitation | null) => (!i ? 'ismeretlen' : i.accepted_at ? 'felhasznalt' : i.revoked_at ? 'visszavont' : new Date(i.expires_at) < new Date() ? 'lejart' : 'ervenyes');

/** Meghívó e-mailben az info@ címről – csak az admin kifejezett kattintására; a link a meghívóhoz kell tartozzon. */
export async function sendInvitationEmail(id: string, token: string, base: string, by: string) {
  const inv = await invitationByToken(token);
  if (!inv || inv.id !== id || invitationState(inv) !== 'ervenyes') throw new ConflictError('INVALID', 'Ez a meghívó már nem érvényes – készíts újat.');
  const cfg = await getSendConfig();
  const link = inviteLink(base, token);
  const until = new Date(inv.expires_at).toLocaleDateString('hu-HU', { timeZone: 'Europe/Budapest' });
  const body = `Szia ${inv.name}!

Meghívtunk az Arctavia Desk appba (${ROLE_LABEL[inv.role]}: ${ROLE_DESC[inv.role]}).

1. Nyisd meg ezt a linket a telefonodon, és állíts be egy jelszót:
${link}

2. Tedd fel az appot a kezdőképernyőre:
   • iPhone: Safariban nyisd meg → Megosztás gomb → „Főképernyőhöz adás”.
   • Android: Chrome-ban nyisd meg → ⋮ menü → „Alkalmazás telepítése” (vagy „Hozzáadás a kezdőképernyőhöz”).

A link ${until}-ig érvényes, egyszer használható, és csak a(z) ${inv.email} címhez tartozik. Ha nem te kérted, hagyd figyelmen kívül.

Üdvözlettel,
Az Arctavia csapat`;
  await mailProvider().send({ providerThreadId: '', inReplyTo: { providerMessageId: '', rfc822MessageId: null }, from: normEmail(cfg.fromAddress), to: [inv.email], cc: [], bcc: [],
    subject: 'Meghívó az Arctavia Desk appba', body, marker: `invite-${inv.id}-${Date.now()}` });
  await q(`UPDATE invitations SET sent_at = now() WHERE id = $1`, [id]);
  await audit({ userId: by, action: 'invitation_sent', entityType: 'invitation', entityId: id, details: { to: inv.email } });
}

/** Meghívó elfogadása: felhasználó létrehozása a megadott jelszóval (egyszer, tranzakcióban). */
export async function acceptInvitation(token: string, password: string): Promise<string> {
  if (password.length < 10) throw new ConflictError('BAD_INPUT', 'A jelszó legalább 10 karakter legyen.');
  const inv = await invitationByToken(token);
  const st = invitationState(inv);
  if (st !== 'ervenyes') throw new ConflictError('INVALID', st === 'lejart' ? 'A meghívó lejárt – kérj újat.' : st === 'felhasznalt' ? 'Ezt a meghívót már felhasználták – lépj be.' : 'A meghívó nem érvényes.');
  const pwHash = await hashPassword(password);
  return tx(async (c) => {
    const locked = await c.query(`SELECT 1 FROM invitations WHERE id = $1 AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > now() FOR UPDATE`, [inv!.id]);
    if (!locked.rowCount) throw new ConflictError('INVALID', 'A meghívó közben érvénytelen lett.');
    const u = await c.query<{ id: string }>(`INSERT INTO users (email, name, password_hash, role, tabs) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (email) DO NOTHING RETURNING id`,
      [inv!.email, inv!.name, pwHash, inv!.role, inv!.tabs]);
    if (!u.rowCount) throw new ConflictError('EXISTS', 'Ezzel a címmel már van felhasználó – lépj be.');
    await c.query(`UPDATE invitations SET accepted_at = now(), user_id = $2 WHERE id = $1`, [inv!.id, u.rows[0].id]);
    await audit({ userId: u.rows[0].id, action: 'invitation_accepted', entityType: 'invitation', entityId: inv!.id, details: { role: inv!.role } }, c);
    return u.rows[0].id;
  });
}
