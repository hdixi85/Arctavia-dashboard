import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { createGame } from '@/lib/games';
import type { Role } from '@/lib/permissions';
import { addKeys, approveKeyRelease, attachKey, cancelAssignment, createAssignment, listKeys, releaseKey } from '@/lib/qa';
import { saveProfile } from '@/lib/qa-auto';
import { autoKeyHolds, autoKeySettings, executeDueKeys, holdReason, keyPlatformFor, openKeyProposals, pickKey, proposeKeys, setAutoKey, stopKeyProposal } from '@/lib/qa-key-auto';
import { mapSlackUser } from '@/lib/slack/admin';
import { setStop } from '@/lib/stops';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/**
 * Automatikus tesztkulcs-kiadás 12 órás javaslattal (migráció 106; Dani 2026-12-21: „ezeknel 12ora legyen”, 2026-12-22: „Igen mehet”).
 * Tudatos eltérés a „kiadást csak Admin hagyja jóvá” szabálytól – a korlátokat ezek a tesztek őrzik.
 */
type A = { id: string; role: Role; tabs: string[] };
let admin: A, mark: A, tester: A;
const KEY = 'AUTOK-EYAAA-QQ123';

async function mkUser(email: string, name: string, role: Role): Promise<A> {
  const id = (await q1<{ id: string }>(`INSERT INTO users (email, name, password_hash, role) VALUES ($1, $2, 'x', $3) RETURNING id`, [email, name, role]))!.id;
  return { id, role, tabs: [] };
}
beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  const u = await q<{ id: string; email: string }>(`SELECT id, email FROM users`);
  admin = { id: u.find((x) => x.email === 'dani@arctavia.games')!.id, role: 'admin', tabs: [] };
  mark = { id: u.find((x) => x.email === 'mark.ablonczy@arctavia.games')!.id, role: 'csapattag', tabs: [] };
  tester = await mkUser('teszt1@example.com', 'Teszt Elek', 'tesztelo');
});
afterAll(closePool);

async function readyTester() {
  await saveProfile(tester.id, { devices: ['quest3'], vrExperience: 'halado', genres: [], available: true, maxOpen: 3 }, admin);
  await mapSlackUser(tester.id, 'U0TESTER1', admin.id);
}
async function task(opts: { keys?: { platform: 'steam' | 'meta_quest' | 'egyeb'; key: string; expiresOn?: string }[]; platform?: string } = {}) {
  const g = await createGame({ name: 'Frost Arena', origin: 'kezi', platforms: ['Quest'], vr: true });
  const a = await createAssignment({ gameId: g, testerId: tester.id, platform: opts.platform ?? 'Meta Quest 3' }, mark);
  for (const k of opts.keys ?? [{ platform: 'meta_quest', key: KEY }]) await addKeys({ gameId: g, platform: k.platform, keys: k.key, expiresOn: k.expiresOn ?? null }, admin);
  return { gameId: g, id: a.id };
}
const proposal = (assignmentId: string) => q1<{ id: string; status: string; key_id: string | null; due_at: Date; note: string }>(
  `SELECT id, status, key_id, due_at, note FROM qa_key_proposals WHERE assignment_id = $1 ORDER BY created_at DESC LIMIT 1`, [assignmentId]);
const makeDue = (assignmentId: string) => q(`UPDATE qa_key_proposals SET due_at = now() - interval '1 minute' WHERE assignment_id = $1 AND status = 'nyitott'`, [assignmentId]);

describe('Tiszta segédfüggvények', () => {
  it('platform az eszközből; kulcsválasztás: pontos → „egyéb” → ismeretlen eszköznél csak egyféle platform', () => {
    expect(keyPlatformFor('Meta Quest 3')).toBe('meta_quest');
    expect(keyPlatformFor('PS VR2')).toBe('psvr2');
    expect(keyPlatformFor('PC VR (SteamVR)')).toBe('steam');
    expect(keyPlatformFor('')).toBeNull();
    const ks = [{ id: 's', platform: 'steam' }, { id: 'e', platform: 'egyeb' }, { id: 'm', platform: 'meta_quest' }];
    expect(pickKey(ks, 'Meta Quest 3')?.id).toBe('m');
    expect(pickKey(ks.filter((k) => k.id !== 'm'), 'Meta Quest 3')?.id).toBe('e');
    expect(pickKey([{ id: 's', platform: 'steam' }], 'Meta Quest 3')).toBeNull();      // rossz platformú kulcsot nem ad
    expect(pickKey(ks, '')).toBeNull();                                               // nem tudjuk az eszközt, többféle kulcs
    expect(pickKey([{ id: 's', platform: 'steam' }, { id: 's2', platform: 'steam' }], '')?.id).toBe('s');
  });
  it('csak aktív tesztelő, profillal és Slack-azonosítóval', () => {
    const ok = { tester_active: true, tester_role: 'tesztelo', has_profile: true, slack_user_id: 'U1' };
    expect(holdReason(ok)).toBeNull();
    expect(holdReason({ ...ok, tester_active: false })).toMatch(/nem aktív/);
    expect(holdReason({ ...ok, tester_role: 'olvaso' })).toMatch(/nem aktív/);
    expect(holdReason({ ...ok, has_profile: false })).toMatch(/profil/);
    expect(holdReason({ ...ok, slack_user_id: null })).toMatch(/Slack/);
  });
});

describe('Javaslat → 12 óra → kiadás', () => {
  it('alapból bekapcsolva (Dani: „kapcsold be”), napi határ 10', async () => {
    expect(await autoKeySettings()).toEqual({ enabled: true, dailyMax: 10 });
  });

  it('profil / Slack-azonosító nélkül nincs javaslat, csak ok a „Nem adom ki magától” listán', async () => {
    const t = await task();
    expect((await proposeKeys()).proposed).toBe(0);
    expect((await autoKeyHolds())[0]).toMatchObject({ assignmentId: t.id, why: expect.stringMatching(/profil/) });
    await saveProfile(tester.id, { devices: ['quest3'] }, admin);
    expect((await proposeKeys()).proposed).toBe(0);
    expect((await autoKeyHolds())[0].why).toMatch(/Slack/);
    expect((await listKeys(admin, t.gameId))[0].status).toBe('szabad');   // nem csatolt semmit
  });

  it('javaslat: kulcs csatolva, 12 óra, admin-értesítés kulcs nélkül; a lejárat előtt nem adja ki, utána igen', async () => {
    await readyTester();
    const t = await task();
    expect((await proposeKeys()).proposed).toBe(1);
    const p = (await proposal(t.id))!;
    expect(p.status).toBe('nyitott');
    const hours = (p.due_at.getTime() - Date.now()) / 3_600_000;
    expect(hours).toBeGreaterThan(11.9); expect(hours).toBeLessThanOrEqual(12);
    const k = (await listKeys(admin, t.gameId))[0];
    expect(k.status).toBe('kiosztva'); expect(k.assignment_id).toBe(t.id); expect(p.key_id).toBe(k.id);
    const n = await q<{ title: string; body: string; user_id: string }>(`SELECT title, body, user_id FROM notifications WHERE title LIKE 'Tesztkulcs kiadása%'`);
    expect(n.length).toBe(1); expect(n[0].user_id).toBe(admin.id); expect(n[0].body).toContain('Frost Arena → Teszt Elek');
    expect(JSON.stringify(n)).not.toContain(KEY); expect(JSON.stringify(n)).not.toContain(KEY.slice(-4));
    expect((await proposeKeys()).proposed).toBe(0);                       // feladatonként egy javaslat
    expect((await openKeyProposals()).length).toBe(1);

    expect((await executeDueKeys()).released).toBe(0);                    // még nem járt le
    await makeDue(t.id);
    expect(await executeDueKeys()).toEqual({ released: 1, stale: 0, capped: 0 });
    const a = (await q1<{ key_approved_at: Date | null; key_approved_by: string | null }>(`SELECT key_approved_at, key_approved_by FROM qa_assignments WHERE id = $1`, [t.id]))!;
    expect(a.key_approved_at).not.toBeNull(); expect(a.key_approved_by).toBeNull();
    expect((await listKeys(admin, t.gameId))[0].status).toBe('kiadva');
    expect((await proposal(t.id))!.status).toBe('magatol');
    expect(await q1(`SELECT 1 FROM audit_log WHERE action = 'qa_key_auto_released' AND entity_id = $1`, [t.id])).toBeTruthy();
    expect(await q1(`SELECT 1 FROM notifications WHERE user_id = $1 AND title = 'A tesztkulcsod elérhető'`, [tester.id])).toBeTruthy();
    expect(await q1(`SELECT 1 FROM notifications WHERE title = 'Tesztkulcs kiadva (magától)'`)).toBeTruthy();
    expect((await openKeyProposals()).length).toBe(0);
  });

  it('a már kézzel csatolt kulcsot használja; „Kiadás most” (admin) → elfogadva', async () => {
    await readyTester();
    const t = await task();
    await attachKey(t.id, (await listKeys(admin, t.gameId))[0].id, mark);
    expect((await proposeKeys()).proposed).toBe(1);
    await approveKeyRelease(t.id, admin);
    expect((await proposal(t.id))!.status).toBe('elfogadva');
    await makeDue(t.id);
    expect((await executeDueKeys()).released).toBe(0);
  });

  it('rossz platformú vagy lejárt kulcsot nem csatol', async () => {
    await readyTester();
    const t = await task({ keys: [{ platform: 'steam', key: 'STEAM-KEYAA-11111' }, { platform: 'meta_quest', key: 'QUEST-OLDAA-22222', expiresOn: '2020-01-01' }] });
    expect((await proposeKeys()).proposed).toBe(0);
    expect((await listKeys(admin, t.gameId)).every((k) => k.status === 'szabad')).toBe(true);
  });

  it('„Ne add ki”: a kulcs vissza a kulcstárba, ehhez a feladathoz többé nem javasol; Csapattag is leállíthatja', async () => {
    await readyTester();
    const t = await task();
    await proposeKeys();
    await stopKeyProposal(t.id, mark);
    expect((await proposal(t.id))!.status).toBe('leallitva');
    expect((await listKeys(admin, t.gameId))[0].status).toBe('szabad');
    expect((await q1<{ key_id: string | null; auto_key_blocked: boolean }>(`SELECT key_id, auto_key_blocked FROM qa_assignments WHERE id = $1`, [t.id]))).toEqual({ key_id: null, auto_key_blocked: true });
    expect((await proposeKeys()).proposed).toBe(0);
    await expect(stopKeyProposal(t.id, admin)).rejects.toThrow(/nincs nyitott/);
    await expect(stopKeyProposal(t.id, tester)).rejects.toThrow(/Admin vagy Csapattag/);
  });

  it('közben megváltozott → elavult: másik kulcs, lejárt kulcs, Slack-azonosító törölve, visszavont feladat', async () => {
    await readyTester();
    // másik kulcs
    const t = await task({ keys: [{ platform: 'meta_quest', key: 'QUEST-AAAAA-11111' }, { platform: 'meta_quest', key: 'QUEST-BBBBB-22222' }] });
    await proposeKeys();
    const p = (await proposal(t.id))!;
    const other = (await listKeys(admin, t.gameId)).find((k) => k.id !== p.key_id)!;
    await attachKey(t.id, other.id, admin);
    await makeDue(t.id);
    expect((await executeDueKeys()).stale).toBe(1);
    expect((await proposal(t.id))!).toMatchObject({ status: 'elavult', note: expect.stringMatching(/másik kulcs/) });
    expect((await q1<{ key_approved_at: Date | null }>(`SELECT key_approved_at FROM qa_assignments WHERE id = $1`, [t.id]))!.key_approved_at).toBeNull();
    // új javaslat a most csatolt kulccsal → a kulcs közben lejár
    expect((await proposeKeys()).proposed).toBe(1);
    await q(`UPDATE game_keys SET expires_on = '2020-01-01' WHERE id = $1`, [other.id]);
    await makeDue(t.id);
    expect((await executeDueKeys()).stale).toBe(1);
    expect((await proposal(t.id))!.note).toMatch(/lejárt/);
    // Slack-azonosító törölve
    await q(`UPDATE game_keys SET expires_on = NULL WHERE id = $1`, [other.id]);
    expect((await proposeKeys()).proposed).toBe(1);
    await mapSlackUser(tester.id, null, admin.id);
    await makeDue(t.id);
    expect((await executeDueKeys()).stale).toBe(1);
    expect((await proposal(t.id))!.note).toMatch(/Slack/);
    // visszavont feladat
    await mapSlackUser(tester.id, 'U0TESTER1', admin.id);
    expect((await proposeKeys()).proposed).toBe(1);
    expect((await openKeyProposals()).length).toBe(1);
    await cancelAssignment(t.id, mark);
    expect((await openKeyProposals()).length).toBe(0);                   // visszavont feladat javaslata nem látszik
    await makeDue(t.id);
    expect((await executeDueKeys()).stale).toBe(1);
    expect((await listKeys(admin, t.gameId)).some((k) => k.status === 'kiadva')).toBe(false);
  });

  it('vészleállítás (Háttérfolyamatok): se javaslat, se kiadás', async () => {
    await readyTester();
    const t = await task();
    await proposeKeys();
    await makeDue(t.id);
    await setStop('workers', true, admin, 'teszt');
    expect(await executeDueKeys()).toEqual({ released: 0, stale: 0, capped: 0 });
    expect((await proposal(t.id))!.status).toBe('nyitott');
    const t2 = await task();
    expect((await proposeKeys()).proposed).toBe(0);
    expect((await proposal(t2.id))).toBeNull();
  });

  it('kikapcsolás: a nyitott javaslat elavul, nem megy ki; csak admin állíthatja', async () => {
    await readyTester();
    const t = await task();
    await proposeKeys();
    await expect(setAutoKey({ enabled: false }, mark)).rejects.toThrow(/csak Admin/);
    await setAutoKey({ enabled: false }, admin);
    expect((await proposal(t.id))!.status).toBe('elavult');
    await makeDue(t.id);
    expect((await executeDueKeys()).released).toBe(0);
    expect((await proposeKeys()).proposed).toBe(0);
    await expect(setAutoKey({ dailyMax: 0 }, admin)).rejects.toThrow(/1 és 50/);
  });

  it('napi határ: a határ fölötti lejárt javaslat nyitva marad (holnap megy), az adminok értesítést kapnak', async () => {
    await readyTester();
    await saveProfile(tester.id, { maxOpen: 5 }, admin);
    await setAutoKey({ dailyMax: 1 }, admin);
    const t1 = await task();
    const g2 = await createGame({ name: 'Ice Hammer', origin: 'kezi', platforms: ['Quest'], vr: true });
    const a2 = await createAssignment({ gameId: g2, testerId: tester.id, platform: 'Meta Quest 3' }, mark);
    await addKeys({ gameId: g2, platform: 'meta_quest', keys: 'ICEHA-MMERA-33333' }, admin);
    expect((await proposeKeys()).proposed).toBe(2);
    await makeDue(t1.id); await makeDue(a2.id);
    expect(await executeDueKeys()).toEqual({ released: 1, stale: 0, capped: 1 });
    expect((await openKeyProposals()).length).toBe(1);
    expect(await q1(`SELECT 1 FROM notifications WHERE title = 'Napi kulcskiadási határ elérve'`)).toBeTruthy();
  });

  it('automatikus kiadás csak nyitott javaslattal; „Kiadás most” csak Admin', async () => {
    await readyTester();
    const t = await task();
    await attachKey(t.id, (await listKeys(admin, t.gameId))[0].id, admin);
    await expect(releaseKey(t.id, null)).rejects.toThrow(/Nincs nyitott javaslat/);
    await proposeKeys();
    await expect(approveKeyRelease(t.id, mark)).rejects.toThrow(/csak Admin/);   // „Kiadás most” csak Admin (az API-t az e2e nézi)
  });
});
