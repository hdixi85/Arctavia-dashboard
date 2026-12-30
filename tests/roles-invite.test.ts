import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { apiDenied, areasOf, homeOf, pageArea } from '@/lib/permissions';
import { acceptInvitation, createInvitation, invitationByToken, invitationState, listInvitations, revokeInvitation, sendInvitationEmail, setUserRole } from '@/lib/users';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

describe('szerepek (tiszta függvények)', () => {
  it('fülek szerepenként; olvasó csak a kiválasztottakat (levelek soha); kezdőoldal', () => {
    expect(areasOf({ role: 'admin' })).toEqual(['ma', 'levelek', 'projektek', 'jatekok', 'kreatorok', 'teszteles']);
    expect(areasOf({ role: 'csapattag' })).toHaveLength(6);   // a Tesztelés a Játékok fül alnézete (QA-beérkező)
    expect(areasOf({ role: 'tesztelo' })).toEqual(['teszteles']);
    expect(areasOf({ role: 'kozremukodo' })).toEqual(['jatekok', 'kreatorok']);
    expect(areasOf({ role: 'olvaso', tabs: ['kreatorok', 'levelek', 'projektek'] })).toEqual(['projektek', 'kreatorok']);
    expect(homeOf({ role: 'kozremukodo' })).toBe('/jatekok/szakaszok');
    expect(homeOf({ role: 'csapattag' })).toBe('/ma');
    expect(homeOf({ role: 'olvaso', tabs: [] })).toBe('/beallitasok');
    expect(pageArea('/asztalon/123')).toBe('projektek');
    expect(pageArea('/kampanyok')).toBe('kreatorok');
  });
  it('API: terület, olvasó csak olvas, e-mail küldés csak Admin / Csapattag, ismeretlen végpont csak admin', () => {
    const koz = { role: 'kozremukodo' as const }, olv = { role: 'olvaso' as const, tabs: ['jatekok'] }, csap = { role: 'csapattag' as const };
    expect(apiDenied(koz, 'GET', '/api/threads/abc')).toMatch(/nincs hozzáférésed/);
    expect(apiDenied(koz, 'POST', '/api/outreach')).toBeNull();
    expect(apiDenied(koz, 'POST', '/api/outreach/queue')).toMatch(/Csapattag küldhet/);
    expect(apiDenied(csap, 'POST', '/api/outreach/queue')).toBeNull();
    expect(apiDenied(koz, 'GET', '/api/influencers')).toBeNull();
    expect(apiDenied(koz, 'POST', '/api/influencers')).toMatch(/Csapattag indíthat/);
    expect(apiDenied(csap, 'POST', '/api/influencers')).toBeNull();
    expect(apiDenied(koz, 'POST', '/api/influencers/import')).toBeNull();   // a route maga admin-only
    expect(apiDenied({ role: 'olvaso', tabs: ['projektek'] }, 'GET', '/api/influencers')).toMatch(/nincs hozzáférésed/);
    expect(apiDenied(olv, 'GET', '/api/games')).toBeNull();
    expect(apiDenied(olv, 'POST', '/api/games/x/stage')).toMatch(/Olvasó/);
    expect(apiDenied(olv, 'GET', '/api/creators')).toMatch(/nincs hozzáférésed/);
    expect(apiDenied(olv, 'POST', '/api/auth/password')).toBeNull();
    expect(apiDenied(olv, 'POST', '/api/notifications/read')).toBeNull();
    expect(apiDenied(csap, 'POST', '/api/users')).toMatch(/admin/);
    expect(apiDenied(csap, 'GET', '/api/valami-uj')).toMatch(/admin/);
    expect(apiDenied({ role: 'admin' }, 'GET', '/api/valami-uj')).toBeNull();
  });
});

let adminId = '', markId = '';
beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  adminId = (await q1<{ id: string }>(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`))!.id;
  markId = (await q1<{ id: string }>(`SELECT id FROM users WHERE email = 'mark.ablonczy@arctavia.games'`))!.id;
});
afterAll(closePool);

describe('meghívó és szerepváltás', () => {
  it('Márk Csapattag lett (a régi „felhasználó” szerep átalakult)', async () => {
    expect((await q1<{ role: string }>(`SELECT role FROM users WHERE id = $1`, [markId]))!.role).toBe('csapattag');
  });

  it('link: egyszer használható, csak erre a címre, a régi meghívó érvénytelen lesz; jelszó min. 10; szerep és fülek a fiókba kerülnek', async () => {
    const first = await createInvitation({ email: 'Anna@Example.com', name: 'Anna', role: 'olvaso', tabs: ['jatekok', 'levelek'] }, adminId);
    expect(first.external).toBe(true);
    const inv = await createInvitation({ email: 'anna@example.com', name: 'Anna', role: 'olvaso', tabs: ['jatekok', 'levelek'] }, adminId);
    expect(invitationState(await invitationByToken(first.token))).toBe('visszavont');
    expect(inv.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(await q1(`SELECT 1 FROM invitations WHERE token_hash = $1`, [inv.token])).toBeNull();   // a link nincs tárolva, csak a hash-e
    expect((await listInvitations()).map((i) => i.email)).toEqual(['anna@example.com']);
    await expect(acceptInvitation(inv.token, 'rovid')).rejects.toThrow(/10 karakter/);
    const uid = await acceptInvitation(inv.token, 'eleg-hosszu-jelszo');
    expect(await q1(`SELECT email, role, tabs FROM users WHERE id = $1`, [uid])).toEqual({ email: 'anna@example.com', role: 'olvaso', tabs: ['jatekok'] });
    await expect(acceptInvitation(inv.token, 'eleg-hosszu-jelszo')).rejects.toThrow(/már felhasználták/);
    await expect(createInvitation({ email: 'anna@example.com', name: 'Anna', role: 'csapattag' }, adminId)).rejects.toThrow(/már van felhasználó/);
    await expect(createInvitation({ email: 'x@arctavia.games', name: 'X', role: 'olvaso', tabs: [] }, adminId)).rejects.toThrow(/legalább egy fület/);
  });

  it('lejárt és visszavont meghívó nem használható; e-mailes küldés csak érvényes linkkel, az info@-ról, másolat nélkül', async () => {
    const a = await createInvitation({ email: 'bela@arctavia.games', name: 'Béla', role: 'kozremukodo' }, adminId);
    expect(a.external).toBe(false);
    await expect(sendInvitationEmail(a.id, 'x'.repeat(43), 'https://desk.example', adminId)).rejects.toThrow(/nem érvényes/);
    await sendInvitationEmail(a.id, a.token, 'https://desk.example', adminId);
    const m = await q1<{ to_addrs: string[]; cc_addrs: string[]; bcc_addrs: string[]; from_addr: string; body_text: string }>(`SELECT to_addrs, cc_addrs, bcc_addrs, from_addr, body_text FROM demo_mailbox WHERE direction = 'out' AND subject = 'Meghívó az Arctavia Desk appba'`);
    expect(m).toMatchObject({ to_addrs: ['bela@arctavia.games'], cc_addrs: [], bcc_addrs: [], from_addr: 'info@arctavia.games' });
    expect(m!.body_text).toContain(`https://desk.example/meghivo/${a.token}`);
    expect(m!.body_text).toContain('Főképernyőhöz adás');
    await q(`UPDATE invitations SET expires_at = now() - interval '1 minute' WHERE id = $1`, [a.id]);
    await expect(acceptInvitation(a.token, 'eleg-hosszu-jelszo')).rejects.toThrow(/lejárt/);
    const b = await createInvitation({ email: 'cili@arctavia.games', name: 'Cili', role: 'kozremukodo' }, adminId);
    await revokeInvitation(b.id, adminId);
    await expect(acceptInvitation(b.token, 'eleg-hosszu-jelszo')).rejects.toThrow(/nem érvényes/);
    expect(await invitationByToken('rossz')).toBeNull();
  });

  it('szerepváltás: saját admin szerep nem vehető el, olvasónál kell fül, mindig marad admin', async () => {
    await expect(setUserRole(adminId, 'csapattag', [], adminId)).rejects.toThrow(/saját admin/);
    await expect(setUserRole(markId, 'olvaso', [], adminId)).rejects.toThrow(/legalább egy fület/);
    await setUserRole(markId, 'olvaso', ['projektek'], adminId);
    expect(await q1(`SELECT role, tabs FROM users WHERE id = $1`, [markId])).toEqual({ role: 'olvaso', tabs: ['projektek'] });
    await expect(setUserRole(adminId, 'csapattag', [], markId)).rejects.toThrow(/aktív adminnak/);
    await setUserRole(markId, 'csapattag', ['projektek'], adminId);
    expect(await q1(`SELECT role, tabs FROM users WHERE id = $1`, [markId])).toEqual({ role: 'csapattag', tabs: [] });
  });
});
