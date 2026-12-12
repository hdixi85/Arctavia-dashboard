import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { mfaSetupBlocked } from '@/lib/auth';
import {
  adminResetMfa, base32Decode, base32Encode, completeChallenge, confirmEnroll, createChallenge, disableMfa, emergencyResetMfa,
  hotp, mfaRequired, mfaStatus, newRecoveryCodes, otpauthUri, regenerateRecovery, setMfaRequired, startEnroll, timeStep, verifySecondFactor, verifyTotp,
} from '@/lib/mfa';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

// RFC 6238 B. függelék: SHA1-kulcs = "12345678901234567890" (ASCII), 8 számjegy
const RFC_KEY = Buffer.from('12345678901234567890', 'ascii');
const RFC_B32 = base32Encode(RFC_KEY);
const at = (sec: number) => new Date(sec * 1000);
const codeAt = (b32: string, d: Date, offset = 0) => hotp(base32Decode(b32), timeStep(d) + offset);

describe('TOTP (tiszta függvények)', () => {
  it('RFC 6238 tesztvektorok (8 jegy) és a 6 jegyű változat', () => {
    expect(hotp(RFC_KEY, timeStep(at(59)), 8)).toBe('94287082');
    expect(hotp(RFC_KEY, timeStep(at(1111111109)), 8)).toBe('07081804');
    expect(hotp(RFC_KEY, timeStep(at(1234567890)), 8)).toBe('89005924');
    expect(hotp(RFC_KEY, timeStep(at(2000000000)), 8)).toBe('69279037');
    expect(hotp(RFC_KEY, timeStep(at(59)))).toBe('287082');
    expect(hotp(RFC_KEY, timeStep(at(1111111109)))).toBe('081804');
  });
  it('RFC 4226 HOTP vektorok (0. és 9. számláló)', () => {
    expect(hotp(RFC_KEY, 0)).toBe('755224');
    expect(hotp(RFC_KEY, 9)).toBe('520489');
  });
  it('base32: oda-vissza, kisbetű / szóköz / kötőjel tűrése, hibás karakter', () => {
    expect(RFC_B32).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
    expect(base32Decode(RFC_B32).equals(RFC_KEY)).toBe(true);
    expect(base32Decode('gezd gnbv-gy3t qojq gezd gnbv gy3t qojq').equals(RFC_KEY)).toBe(true);
    const r = Buffer.from([1, 2, 3, 250, 251]);
    expect(base32Decode(base32Encode(r)).equals(r)).toBe(true);
    expect(() => base32Decode('ABC1')).toThrow();
  });
  it('verifyTotp: ±1 időlépés, nem szám / rossz hossz elutasítva, visszajátszás (lastStep) ellen', () => {
    const t = at(1111111109), s = timeStep(t);
    expect(verifyTotp(RFC_B32, '081804', t, null)).toBe(s);
    expect(verifyTotp(RFC_B32, '081 804', t, null)).toBe(s);
    expect(verifyTotp(RFC_B32, codeAt(RFC_B32, t, -1), t, null)).toBe(s - 1);
    expect(verifyTotp(RFC_B32, codeAt(RFC_B32, t, 1), t, null)).toBe(s + 1);
    expect(verifyTotp(RFC_B32, codeAt(RFC_B32, t, 2), t, null)).toBeNull();
    expect(verifyTotp(RFC_B32, codeAt(RFC_B32, t, -2), t, null)).toBeNull();
    expect(verifyTotp(RFC_B32, '08180', t, null)).toBeNull();
    expect(verifyTotp(RFC_B32, 'abcdef', t, null)).toBeNull();
    expect(verifyTotp(RFC_B32, '081804', t, s)).toBeNull();          // már elfogadott lépés
    expect(verifyTotp(RFC_B32, codeAt(RFC_B32, t, 1), t, s)).toBe(s + 1);   // későbbi még jó
  });
  it('otpauth URI és tartalékkódok formája', () => {
    const u = otpauthUri('dani@arctavia.games', RFC_B32);
    expect(u).toBe(`otpauth://totp/Arctavia%20Desk%3Adani%40arctavia.games?secret=${RFC_B32}&issuer=Arctavia%20Desk&algorithm=SHA1&digits=6&period=30`);
    const c = newRecoveryCodes();
    expect(c).toHaveLength(10);
    for (const x of c) expect(x).toMatch(/^[a-hjkmnp-z2-9]{4}-[a-hjkmnp-z2-9]{4}$/);
    expect(new Set(c).size).toBe(10);
  });
  it('kötelező 2FA kapu: csak a beállítás nélküli felhasználót, csak a nem kivételes API-n', () => {
    const need = { mfa: false, mfa_required: true };
    expect(mfaSetupBlocked(need, '/api/threads')).toBe(true);
    expect(mfaSetupBlocked(need, '/api/users')).toBe(true);
    expect(mfaSetupBlocked(need, '/api/authx')).toBe(true);
    expect(mfaSetupBlocked(need, '/api/auth/mfa')).toBe(false);
    expect(mfaSetupBlocked(need, '/api/auth/logout')).toBe(false);
    expect(mfaSetupBlocked(need, '/api/changes')).toBe(false);
    expect(mfaSetupBlocked(need, '/api/notifications/read')).toBe(false);
    expect(mfaSetupBlocked({ mfa: true, mfa_required: true }, '/api/threads')).toBe(false);
    expect(mfaSetupBlocked({ mfa: false, mfa_required: false }, '/api/threads')).toBe(false);
  });
});

let adminId = '', markId = '';
const PW = process.env.DEMO_PASSWORD || 'arctavia-demo';
const NOW = new Date('2026-12-12T10:00:00Z');
const later = (sec: number) => new Date(NOW.getTime() + sec * 1000);
/** Bekapcsolás a teszthez; a titkos kulcsot is visszaadja, hogy kódot számolhassunk. */
async function enroll(userId: string, now = NOW) {
  const { secret } = await startEnroll(userId);
  const codes = await confirmEnroll(userId, codeAt(secret, now), now);
  return { secret, codes };
}
beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  adminId = (await q1<{ id: string }>(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`))!.id;
  markId = (await q1<{ id: string }>(`SELECT id FROM users WHERE email = 'mark.ablonczy@arctavia.games'`))!.id;
});
afterAll(closePool);

describe('kétlépcsős belépés (adatbázis)', () => {
  it('bekapcsolás: a kulcs titkosítva, csak helyes kóddal él; tartalékkódokból csak hash', async () => {
    const { secret, uri } = await startEnroll(adminId);
    expect(uri).toContain(`secret=${secret}`);
    let r = await q1<{ mfa_pending_box: string; mfa_enabled_at: string | null }>(`SELECT mfa_pending_box, mfa_enabled_at FROM users WHERE id = $1`, [adminId]);
    expect(r!.mfa_pending_box).not.toContain(secret);
    expect(r!.mfa_enabled_at).toBeNull();
    expect((await mfaStatus(adminId)).enabled).toBe(false);
    await expect(confirmEnroll(adminId, '000000', NOW)).rejects.toMatchObject({ code: 'MFA_BAD_CODE' });
    const codes = await confirmEnroll(adminId, codeAt(secret, NOW), NOW);
    expect(codes).toHaveLength(10);
    const row = await q1<{ mfa_secret_box: string; mfa_pending_box: string | null; mfa_recovery: string[] }>(`SELECT mfa_secret_box, mfa_pending_box, mfa_recovery FROM users WHERE id = $1`, [adminId]);
    expect(row!.mfa_pending_box).toBeNull();
    expect(row!.mfa_secret_box).not.toContain(secret);
    expect(row!.mfa_recovery).toHaveLength(10);
    expect(row!.mfa_recovery.join(' ')).not.toContain(codes[0]);
    expect(row!.mfa_recovery.join(' ')).not.toContain(codes[0].replace('-', ''));
    const st = await mfaStatus(adminId);
    expect(st).toMatchObject({ enabled: true, recoveryLeft: 10, required: false });
    await expect(startEnroll(adminId)).rejects.toMatchObject({ code: 'MFA_ON' });
    r = await q1(`SELECT mfa_pending_box, mfa_enabled_at FROM users WHERE id = $1`, [adminId]);
    expect(r!.mfa_enabled_at).not.toBeNull();
  });

  it('második lépés: a bekapcsoláskor használt kód és bármely már elfogadott kód nem jó újra (visszajátszás)', async () => {
    const { secret } = await enroll(adminId);
    expect(await verifySecondFactor(adminId, codeAt(secret, NOW), NOW)).toBeNull();          // a bekapcsoló kód
    const t = later(60);
    expect(await verifySecondFactor(adminId, codeAt(secret, t), t)).toBe('totp');
    expect(await verifySecondFactor(adminId, codeAt(secret, t), t)).toBeNull();              // ugyanaz még egyszer
    expect(await verifySecondFactor(adminId, codeAt(secret, t, -1), t)).toBeNull();          // korábbi lépés
    expect(await verifySecondFactor(adminId, '123456', later(120))).toBeNull();
    expect(await verifySecondFactor(markId, codeAt(secret, later(120)), later(120))).toBeNull();   // akinek nincs bekapcsolva
  });

  it('tartalékkód: egyszer használható, kis/nagybetű és kötőjel mindegy, naplózva', async () => {
    const { codes } = await enroll(adminId);
    expect(await verifySecondFactor(adminId, codes[3].toUpperCase().replace('-', ' '), NOW)).toBe('recovery');
    expect(await verifySecondFactor(adminId, codes[3], NOW)).toBeNull();
    expect((await mfaStatus(adminId)).recoveryLeft).toBe(9);
    expect(await verifySecondFactor(adminId, 'aaaa-aaaa', NOW)).toBeNull();
    expect((await q(`SELECT 1 FROM audit_log WHERE action = 'mfa_recovery_used' AND entity_id = $1`, [adminId])).length).toBe(1);
  });

  it('új tartalékkódok: érvényes kód kell, a régiek érvénytelenek', async () => {
    const { secret, codes } = await enroll(adminId);
    await expect(regenerateRecovery(adminId, '000000', later(60))).rejects.toMatchObject({ code: 'MFA_BAD_CODE' });
    const fresh = await regenerateRecovery(adminId, codeAt(secret, later(60)), later(60));
    expect(fresh).toHaveLength(10);
    expect(await verifySecondFactor(adminId, codes[0], NOW)).toBeNull();
    expect(await verifySecondFactor(adminId, fresh[0], NOW)).toBe('recovery');
  });

  it('belépési kihívás: siker egyszer; 5 hibás kód után törlődik (újra jelszó kell); lejárt / ismeretlen token', async () => {
    const { secret } = await enroll(adminId);
    const tok = await createChallenge(adminId);
    expect(await q1(`SELECT 1 FROM login_challenges WHERE token_hash = $1`, [tok])).toBeNull();    // csak a hash van tárolva
    for (let i = 4; i >= 1; i--) expect(await completeChallenge(tok, '000000', later(60))).toEqual({ error: `A kód nem jó. Még ${i} próbálkozás.` });
    expect(await completeChallenge(tok, '000000', later(60))).toMatchObject({ restart: true });
    expect(await completeChallenge(tok, codeAt(secret, later(60)), later(60))).toMatchObject({ restart: true });   // már törölve
    expect((await q(`SELECT 1 FROM audit_log WHERE action = 'login_mfa_locked'`)).length).toBe(1);

    const tok2 = await createChallenge(adminId);
    expect(await completeChallenge(tok2, codeAt(secret, later(90)), later(90))).toEqual({ userId: adminId, method: 'totp' });
    expect(await completeChallenge(tok2, codeAt(secret, later(150)), later(150))).toMatchObject({ restart: true });  // egyszer használható
    expect(await completeChallenge('nincs-ilyen', '123456', NOW)).toMatchObject({ restart: true });

    const tok3 = await createChallenge(adminId);
    await q(`UPDATE login_challenges SET expires_at = now() - interval '1 second'`);
    expect(await completeChallenge(tok3, codeAt(secret, later(210)), later(210))).toMatchObject({ restart: true });
  });

  it('felhasználónként 15 percen belül max. 10 hibás kód – új jelszavas körrel sem lehet tovább találgatni', async () => {
    const { secret } = await enroll(adminId);
    const t1 = await createChallenge(adminId);
    for (let i = 0; i < 5; i++) await completeChallenge(t1, '000000', later(60));      // 4 hibás + 1 zárolás
    const t2 = await createChallenge(adminId);
    for (let i = 0; i < 4; i++) await completeChallenge(t2, '000000', later(60));      // összesen 9
    expect(await completeChallenge(t2, codeAt(secret, later(60)), later(60))).toEqual({ userId: adminId, method: 'totp' });   // még átengedi
    const t3 = await createChallenge(adminId);
    await completeChallenge(t3, '000000', later(90));                                   // 10.
    const t4 = await createChallenge(adminId);
    expect(await completeChallenge(t4, codeAt(secret, later(120)), later(120))).toEqual({ error: 'Túl sok hibás kód – várj 15 percet, utána lépj be újra.', restart: true });
    await q(`UPDATE audit_log SET at = at - interval '16 minutes' WHERE action IN ('login_mfa_failed', 'login_mfa_locked')`);
    const t5 = await createChallenge(adminId);
    expect(await completeChallenge(t5, codeAt(secret, later(150)), later(150))).toEqual({ userId: adminId, method: 'totp' });
  });

  it('új kihívás érvényteleníti a felhasználó előző kihívását', async () => {
    const { secret } = await enroll(adminId);
    const a = await createChallenge(adminId);
    await createChallenge(adminId);
    expect(await completeChallenge(a, codeAt(secret, later(60)), later(60))).toMatchObject({ restart: true });
  });

  it('kikapcsolás: jelszó + kód kell; kötelező állapotban nem lehet', async () => {
    const { secret } = await enroll(adminId);
    await expect(disableMfa(adminId, 'rossz-jelszo', codeAt(secret, later(60)), later(60))).rejects.toMatchObject({ code: 'BAD_PASSWORD' });
    await expect(disableMfa(adminId, PW, '000000', later(60))).rejects.toMatchObject({ code: 'MFA_BAD_CODE' });
    await setMfaRequired(true, adminId);
    await expect(disableMfa(adminId, PW, codeAt(secret, later(90)), later(90))).rejects.toMatchObject({ code: 'MFA_REQUIRED' });
    await setMfaRequired(false, adminId);
    await disableMfa(adminId, PW, codeAt(secret, later(120)), later(120));
    expect(await mfaStatus(adminId)).toMatchObject({ enabled: false, recoveryLeft: 0 });
    const r = await q1<{ mfa_secret_box: string | null; mfa_last_step: string | null }>(`SELECT mfa_secret_box, mfa_last_step FROM users WHERE id = $1`, [adminId]);
    expect(r).toEqual({ mfa_secret_box: null, mfa_last_step: null });
  });

  it('kötelezővé tétel: előbb a saját 2FA kell; a beállítás megmarad', async () => {
    await expect(setMfaRequired(true, adminId)).rejects.toMatchObject({ code: 'MFA_SELF_FIRST' });
    expect(await mfaRequired()).toBe(false);
    await enroll(adminId);
    await setMfaRequired(true, adminId);
    expect(await mfaRequired()).toBe(true);
    expect((await mfaStatus(markId)).required).toBe(true);
    await setMfaRequired(false, adminId);
    expect(await mfaRequired()).toBe(false);
  });

  it('admin visszaállítás: másét igen (kilépteti), a sajátját nem; vészhelyzeti parancs e-mail alapján', async () => {
    await enroll(markId);
    await q(`INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ('teszt-munkamenet', $1, now() + interval '1 day')`, [markId]);
    await createChallenge(markId);
    await expect(adminResetMfa(adminId, adminId)).rejects.toMatchObject({ code: 'SELF' });
    await adminResetMfa(markId, adminId);
    expect((await mfaStatus(markId)).enabled).toBe(false);
    expect((await q(`SELECT 1 FROM sessions WHERE user_id = $1`, [markId])).length).toBe(0);
    expect((await q(`SELECT 1 FROM login_challenges WHERE user_id = $1`, [markId])).length).toBe(0);
    expect((await q(`SELECT 1 FROM audit_log WHERE action = 'mfa_reset_by_admin' AND user_id = $1 AND entity_id = $2`, [adminId, markId])).length).toBe(1);

    await enroll(adminId);
    expect(await emergencyResetMfa('  DANI@arctavia.games ')).toBe(true);
    expect((await mfaStatus(adminId)).enabled).toBe(false);
    expect(await emergencyResetMfa('nincs@arctavia.games')).toBe(false);
  });

  it('más SESSION_SECRET-tel a kulcs nem olvasható: csak tartalékkód működik (nem omlik össze)', async () => {
    const { secret, codes } = await enroll(adminId);
    await q(`UPDATE users SET mfa_secret_box = 'hibas-doboz' WHERE id = $1`, [adminId]);
    expect(await verifySecondFactor(adminId, codeAt(secret, later(60)), later(60))).toBeNull();
    expect(await verifySecondFactor(adminId, codes[0], later(60))).toBe('recovery');
  });
});
