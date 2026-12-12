import bcrypt from 'bcryptjs';
import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { audit } from './audit';
import { q, q1 } from './db';
import { ConflictError } from './errors';
import { decrypt, encrypt } from './secrets';

/**
 * Kétlépcsős belépés – TOTP (RFC 6238: HMAC-SHA1, 6 számjegy, 30 másodperc), bármely hitelesítő appal
 * (Google Authenticator, Microsoft Authenticator, 1Password stb.). A kulcs titkosítva van az adatbázisban (SESSION_SECRET),
 * a tartalékkódoknak csak a hash-e. Ugyanaz a kód kétszer nem fogadható el (mfa_last_step).
 * Ha a SESSION_SECRET megváltozik, a kulcs nem olvasható vissza: ilyenkor tartalékkóddal lehet belépni, vagy egy admin visszaállítja.
 */
const ISSUER = 'Arctavia Desk';
const STEP = 30, DIGITS = 6, WINDOW = 1;   // ±1 időlépés (±30 mp) a telefon órájának eltérése miatt
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const sha = (s: string) => createHash('sha256').update(s).digest('hex');

export function base32Encode(buf: Buffer): string {
  let bits = 0, value = 0, out = '';
  for (const b of buf) { value = (value << 8) | b; bits += 8; while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; } }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}
export function base32Decode(s: string): Buffer {
  const clean = s.toUpperCase().replace(/[\s=-]/g, '');
  let bits = 0, value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const i = B32.indexOf(ch);
    if (i < 0) throw new Error('Érvénytelen base32 karakter.');
    value = (value << 5) | i; bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}
/** HOTP (RFC 4226) – dinamikus csonkolás. */
export function hotp(key: Buffer, counter: number, digits = DIGITS): string {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const h = createHmac('sha1', key).update(msg).digest();
  const o = h[h.length - 1] & 0x0f;
  const bin = ((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(bin % 10 ** digits).padStart(digits, '0');
}
export const timeStep = (now: Date) => Math.floor(now.getTime() / 1000 / STEP);
/** A kód ellenőrzése: az elfogadott időlépés, vagy null. Csak az utoljára elfogadottnál későbbi lépés jó (visszajátszás ellen). */
export function verifyTotp(secretB32: string, code: string, now: Date, lastStep: number | null): number | null {
  const c = code.replace(/\s/g, '');
  if (!/^\d{6}$/.test(c)) return null;
  const key = base32Decode(secretB32);
  const t = timeStep(now);
  for (let d = -WINDOW; d <= WINDOW; d++) {
    const step = t + d;
    if (lastStep !== null && step <= lastStep) continue;
    const exp = Buffer.from(hotp(key, step)), got = Buffer.from(c);
    if (exp.length === got.length && timingSafeEqual(exp, got)) return step;
  }
  return null;
}
export function otpauthUri(email: string, secretB32: string): string {
  const label = encodeURIComponent(`${ISSUER}:${email}`);
  return `otpauth://totp/${label}?secret=${secretB32}&issuer=${encodeURIComponent(ISSUER)}&algorithm=SHA1&digits=${DIGITS}&period=${STEP}`;
}
/** 10 tartalékkód, „abcd-efgh” formában (összetéveszthető karakterek nélkül). */
const RC = 'abcdefghjkmnpqrstuvwxyz23456789';
export function newRecoveryCodes(n = 10): string[] {
  return Array.from({ length: n }, () => { let s = ''; for (let i = 0; i < 8; i++) s += RC[randomInt(RC.length)]; return `${s.slice(0, 4)}-${s.slice(4)}`; });
}
export const normRecovery = (c: string) => c.toLowerCase().replace(/[^a-z0-9]/g, '');
const recHash = (c: string) => sha(`mfa-recovery:${normRecovery(c)}`);
const box = (userId: string) => `mfa:${userId}`;

// ---------------------------------------------------------------------------------------------
type MfaRow = { id: string; email: string; password_hash: string; mfa_secret_box: string | null; mfa_pending_box: string | null; mfa_enabled_at: string | null; mfa_recovery: string[]; mfa_last_step: string | null };
const row = (id: string) => q1<MfaRow>(`SELECT id, email, password_hash, mfa_secret_box, mfa_pending_box, mfa_enabled_at, mfa_recovery, mfa_last_step FROM users WHERE id = $1`, [id]);

export async function mfaStatus(userId: string): Promise<{ enabled: boolean; enabledAt: string | null; recoveryLeft: number; required: boolean }> {
  const r = await row(userId);
  return { enabled: !!r?.mfa_enabled_at, enabledAt: r?.mfa_enabled_at ?? null, recoveryLeft: r?.mfa_recovery.length ?? 0, required: await mfaRequired() };
}
export async function mfaRequired(): Promise<boolean> {
  const r = await q1<{ value: unknown }>(`SELECT value FROM app_settings WHERE key = 'auth.mfa_required'`);
  return r?.value === true;
}
export async function setMfaRequired(on: boolean, by: string) {
  if (on) {
    const me = await row(by);
    if (!me?.mfa_enabled_at) throw new ConflictError('MFA_SELF_FIRST', 'Előbb kapcsold be a saját kétlépcsős belépésedet, utána teheted kötelezővé a csapatnak.');
  }
  await q(`INSERT INTO app_settings (key, value, updated_by, updated_at) VALUES ('auth.mfa_required', $1, $2, now())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`, [JSON.stringify(on), by]);
  await audit({ userId: by, action: on ? 'mfa_required_on' : 'mfa_required_off', entityType: 'settings', entityId: 'auth.mfa_required' });
}

/** Bekapcsolás 1. lépés: új kulcs (még nem él, amíg egy kóddal meg nem erősíti). */
export async function startEnroll(userId: string): Promise<{ secret: string; uri: string }> {
  const r = await row(userId);
  if (!r) throw new ConflictError('NOT_FOUND', 'Nincs ilyen felhasználó.');
  if (r.mfa_enabled_at) throw new ConflictError('MFA_ON', 'A kétlépcsős belépés már be van kapcsolva.');
  const secret = base32Encode(randomBytes(20));
  await q(`UPDATE users SET mfa_pending_box = $2 WHERE id = $1`, [userId, encrypt(secret, box(userId))]);
  return { secret, uri: otpauthUri(r.email, secret) };
}
/** Bekapcsolás 2. lépés: az appban látott kóddal megerősít → él; a tartalékkódokat egyszer, itt mutatjuk meg. */
export async function confirmEnroll(userId: string, code: string, now = new Date()): Promise<string[]> {
  const r = await row(userId);
  if (!r?.mfa_pending_box) throw new ConflictError('MFA_NOT_STARTED', 'Előbb kérj új kulcsot (Bekapcsolás).');
  const secret = decrypt(r.mfa_pending_box, box(userId));
  const step = verifyTotp(secret, code, now, null);
  if (step === null) throw new ConflictError('MFA_BAD_CODE', 'A kód nem jó. Nézd meg az appban a mostani kódot (30 másodpercenként változik), és ellenőrizd, hogy pontos-e a telefon órája.');
  const codes = newRecoveryCodes();
  await q(`UPDATE users SET mfa_secret_box = mfa_pending_box, mfa_pending_box = NULL, mfa_enabled_at = $2, mfa_recovery = $3, mfa_last_step = $4 WHERE id = $1`,
    [userId, now.toISOString(), codes.map(recHash), step]);
  await audit({ userId, action: 'mfa_enabled', entityType: 'user', entityId: userId });
  return codes;
}

/** Második lépés ellenőrzése: TOTP-kód vagy egy (egyszer használható) tartalékkód. */
export async function verifySecondFactor(userId: string, code: string, now = new Date()): Promise<'totp' | 'recovery' | null> {
  const r = await row(userId);
  if (!r?.mfa_enabled_at) return null;
  const c = code.trim();
  if (/^\d{3}\s?\d{3}$/.test(c) && r.mfa_secret_box) {
    let secret: string | null = null;
    try { secret = decrypt(r.mfa_secret_box, box(userId)); } catch { secret = null; }   // más SESSION_SECRET → csak tartalékkód
    const step = secret ? verifyTotp(secret, c, now, r.mfa_last_step === null ? null : Number(r.mfa_last_step)) : null;
    if (step === null) return null;
    // feltételes frissítés: két egyidejű kérés közül csak az egyik fogadhatja el ugyanazt a kódot
    const ok = await q(`UPDATE users SET mfa_last_step = $2 WHERE id = $1 AND (mfa_last_step IS NULL OR mfa_last_step < $2) RETURNING id`, [userId, step]);
    return ok.length ? 'totp' : null;
  }
  if (normRecovery(c).length !== 8) return null;
  const h = recHash(c);
  const ok = await q(`UPDATE users SET mfa_recovery = array_remove(mfa_recovery, $2) WHERE id = $1 AND $2 = ANY(mfa_recovery) RETURNING id`, [userId, h]);
  if (!ok.length) return null;
  await audit({ userId, action: 'mfa_recovery_used', entityType: 'user', entityId: userId });
  return 'recovery';
}

/** Kikapcsolás: jelszó + kód kell. Ha kötelező a csapatnak, nem kapcsolható ki. */
export async function disableMfa(userId: string, password: string, code: string, now = new Date()) {
  const r = await row(userId);
  if (!r?.mfa_enabled_at) throw new ConflictError('MFA_OFF', 'A kétlépcsős belépés nincs bekapcsolva.');
  if (await mfaRequired()) throw new ConflictError('MFA_REQUIRED', 'A kétlépcsős belépés kötelező a csapatnak – nem kapcsolható ki (admin a Beállításokban teheti nem kötelezővé).');
  if (!(await bcrypt.compare(password, r.password_hash))) throw new ConflictError('BAD_PASSWORD', 'A jelszó nem megfelelő.');
  if (!(await verifySecondFactor(userId, code, now))) throw new ConflictError('MFA_BAD_CODE', 'A kód nem jó.');
  await clearMfa(userId);
  await audit({ userId, action: 'mfa_disabled', entityType: 'user', entityId: userId });
}
/** Új tartalékkódok (a régiek érvénytelenek): érvényes kód kell. */
export async function regenerateRecovery(userId: string, code: string, now = new Date()): Promise<string[]> {
  if (!(await verifySecondFactor(userId, code, now))) throw new ConflictError('MFA_BAD_CODE', 'A kód nem jó.');
  const codes = newRecoveryCodes();
  await q(`UPDATE users SET mfa_recovery = $2 WHERE id = $1`, [userId, codes.map(recHash)]);
  await audit({ userId, action: 'mfa_recovery_regenerated', entityType: 'user', entityId: userId });
  return codes;
}
async function clearMfa(userId: string) {
  await q(`UPDATE users SET mfa_secret_box = NULL, mfa_pending_box = NULL, mfa_enabled_at = NULL, mfa_recovery = '{}', mfa_last_step = NULL WHERE id = $1`, [userId]);
  await q(`DELETE FROM login_challenges WHERE user_id = $1`, [userId]);
}
/** Admin: elveszett telefon esetén visszaállítja (a felhasználó újra beállíthatja). A munkameneteit is kilépteti. Saját magát nem. */
export async function adminResetMfa(targetId: string, by: string) {
  if (targetId === by) throw new ConflictError('SELF', 'A saját kétlépcsős belépésedet a saját fiókodnál kapcsolhatod ki (vagy egy másik admin állíthatja vissza).');
  const r = await row(targetId);
  if (!r) throw new ConflictError('NOT_FOUND', 'Nincs ilyen felhasználó.');
  await clearMfa(targetId);
  await q(`DELETE FROM sessions WHERE user_id = $1`, [targetId]);
  await audit({ userId: by, action: 'mfa_reset_by_admin', entityType: 'user', entityId: targetId });
}
/** Vészhelyzet (pl. az egyetlen admin elvesztette a telefonját és a tartalékkódjait): parancssorból, a szerveren. */
export async function emergencyResetMfa(email: string): Promise<boolean> {
  const r = await q1<{ id: string }>(`SELECT id FROM users WHERE email = $1`, [email.trim().toLowerCase()]);
  if (!r) return false;
  await clearMfa(r.id);
  await q(`DELETE FROM sessions WHERE user_id = $1`, [r.id]);
  await audit({ action: 'mfa_reset_by_admin', entityType: 'user', entityId: r.id, details: { via: 'parancssor' } });
  return true;
}

// ---------------------------------------------------------------------------------------------
// Belépés 2. lépése
const CHALLENGE_MIN = 5, MAX_TRIES = 5;
/** Felhasználónként ennyi hibás kód 15 percen belül → addig nem enged (újabb jelszavas körökkel sem lehet tovább találgatni). */
export const MAX_FAILS_15MIN = 10;
export async function createChallenge(userId: string): Promise<string> {
  const token = randomBytes(32).toString('base64url');
  await q(`DELETE FROM login_challenges WHERE user_id = $1 OR expires_at < now()`, [userId]);
  await q(`INSERT INTO login_challenges (token_hash, user_id, expires_at) VALUES ($1, $2, now() + interval '${CHALLENGE_MIN} minutes')`, [sha(token), userId]);
  return token;
}
/** A 2. lépés kódja: siker → a felhasználó azonosítója (a hívó indítja a munkamenetet); hiba → üzenet. 5 hibás próba után újra jelszó kell. */
export async function completeChallenge(token: string, code: string, now = new Date()): Promise<{ userId: string; method: 'totp' | 'recovery' } | { error: string; restart?: boolean }> {
  const ch = await q1<{ user_id: string; attempts: number }>(`SELECT user_id, attempts FROM login_challenges WHERE token_hash = $1 AND expires_at > now()`, [sha(token)]);
  if (!ch) return { error: 'A belépés lejárt – add meg újra az e-mail-címet és a jelszót.', restart: true };
  const fails = await q1<{ n: number }>(`SELECT count(*)::int AS n FROM audit_log WHERE entity_type = 'user' AND entity_id = $1
    AND action IN ('login_mfa_failed', 'login_mfa_locked') AND at > now() - interval '15 minutes'`, [ch.user_id]);
  if ((fails?.n ?? 0) >= MAX_FAILS_15MIN) {
    await q(`DELETE FROM login_challenges WHERE token_hash = $1`, [sha(token)]);
    return { error: 'Túl sok hibás kód – várj 15 percet, utána lépj be újra.', restart: true };
  }
  const method = await verifySecondFactor(ch.user_id, code, now);
  if (!method) {
    const left = MAX_TRIES - ch.attempts - 1;
    if (left <= 0) {
      await q(`DELETE FROM login_challenges WHERE token_hash = $1`, [sha(token)]);
      await audit({ action: 'login_mfa_locked', entityType: 'user', entityId: ch.user_id });
      return { error: 'Túl sok hibás kód – add meg újra az e-mail-címet és a jelszót.', restart: true };
    }
    await q(`UPDATE login_challenges SET attempts = attempts + 1 WHERE token_hash = $1`, [sha(token)]);
    await audit({ action: 'login_mfa_failed', entityType: 'user', entityId: ch.user_id });
    return { error: `A kód nem jó. Még ${left} próbálkozás.` };
  }
  await q(`DELETE FROM login_challenges WHERE token_hash = $1`, [sha(token)]);
  return { userId: ch.user_id, method };
}
