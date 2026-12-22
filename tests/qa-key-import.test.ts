import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { createGame } from '@/lib/games';
import { detectKeys, detectKeysWithContext, maskKeys } from '@/lib/keys';
import type { Role } from '@/lib/permissions';
import { addKeys, approveKeyRelease, createAssignment, listKeys, revealKey, revokeKey } from '@/lib/qa';
import { openSuggestions, saveProfile, scanQaSuggestions } from '@/lib/qa-auto';
import { executeDueKeys, proposeKeys } from '@/lib/qa-key-auto';
import { importKeysFromMail, keyImportSettings, looksDead, namesOtherGame, setKeyImport } from '@/lib/qa-key-import';
import { mapSlackUser } from '@/lib/slack/admin';
import { setStop } from '@/lib/stops';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/** A fejlesztő levelében kapott tesztkulcs magától a kulcstárba (migráció 109; Dani 2026-12-22: „1. Ok”). */
type A = { id: string; role: Role; tabs: string[] };
let admin: A, mark: A, tester: A, game: string;
const K1 = 'LDR7K-9QX2M-4TZ8P', K2 = 'QQW3E-RT5YU-8IOPA';
let seq = 0;

beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  const u = await q<{ id: string; email: string }>(`SELECT id, email FROM users`);
  admin = { id: u.find((x) => x.email === 'dani@arctavia.games')!.id, role: 'admin', tabs: [] };
  mark = { id: u.find((x) => x.email === 'mark.ablonczy@arctavia.games')!.id, role: 'csapattag', tabs: [] };
  tester = { id: (await q1<{ id: string }>(`INSERT INTO users (email, name, password_hash, role) VALUES ('teszt1@example.com', 'Teszt Elek', 'x', 'tesztelo') RETURNING id`))!.id, role: 'tesztelo', tabs: [] };
  game = await createGame({ name: 'Frost Arena', origin: 'kezi', platforms: ['Quest'], vr: true });
  await q(`DELETE FROM notifications`);
});
afterAll(closePool);

async function mail(body: string, o: { from?: string; to?: string[]; gameId?: string | null; minutesAgo?: number; dir?: 'in' | 'out'; threadId?: string; automated?: boolean } = {}) {
  const n = ++seq;
  const th = o.threadId ?? (await q1<{ id: string }>(`INSERT INTO mail_threads (provider, provider_thread_id, subject, game_id) VALUES ('demo', $1, 'Our VR game', $2) RETURNING id`,
    [`ki-${n}`, o.gameId === undefined ? game : o.gameId]))!.id;
  const m = (await q1<{ id: string }>(`INSERT INTO mail_messages (thread_id, provider_message_id, direction, from_addr, from_name, to_addrs, subject, body_text, is_automated, sent_at)
    VALUES ($1, $2, $3, $7, 'Dev', $8, 'Our VR game', $4, $5, now() - make_interval(mins => $6)) RETURNING id`,
    [th, `ki-m-${n}`, o.dir ?? 'in', body, o.automated ?? false, o.minutesAgo ?? 5, o.from ?? (o.dir === 'out' ? 'info@arctavia.games' : 'dev@studio.example'), o.to ?? (o.dir === 'out' ? ['dev@studio.example'] : ['info@arctavia.games'])]))!.id;
  return { threadId: th, messageId: m };
}
const vault = () => q<{ id: string; game_id: string; platform: string; key_hint: string; key_box: string; source: string; source_message_id: string | null; status: string }>(
  `SELECT id, game_id, platform, key_hint, key_box, source, source_message_id, status FROM game_keys ORDER BY key_hint`);
const notes = () => q<{ title: string; body: string }>(`SELECT title, body FROM notifications WHERE user_id = $1 ORDER BY created_at`, [admin.id]);

describe('Tiszta segédfüggvények', () => {
  it('használhatatlan kulcs: állítás igen, feltételes mondat nem', () => {
    for (const s of ['This key does not work anymore.', 'the key was already used', 'Expired key: X', 'A kulcs nem működik.', 'Sorry, that code is invalid']) expect(looksDead(s), s).toBe(true);
    for (const s of [`Key: ${K1}\nLet me know if the key doesn't work.`, 'Szólj, ha nem működik!', 'Here is your key, enjoy the game.', 'If it is expired, I can send another.']) expect(looksDead(s), s).toBe(false);
  });
  it('másik játék neve a kulcs mellett – a saját név részlete nem másik játék', () => {
    expect(namesOtherGame('Iron Forge key: X', ['Frost Arena'], ['Iron Forge'])).toBe(true);
    expect(namesOtherGame('Snowball VR key: X', ['Snowball VR'], ['Snowball'])).toBe(false);
    expect(namesOtherGame('Snowball VR and Iron Forge', ['Snowball VR'], ['Snowball', 'Iron Forge'])).toBe(true);
    expect(namesOtherGame('Frostarena key', ['X'], ['Frost'])).toBe(false);                      // csak egész szó
    expect(namesOtherGame('the key is up', ['X'], ['Up'])).toBe(false);                          // túl rövid név
  });
  it('kulcslista: a „keys” szótól távolabbi, csak kulcsot tartalmazó sorok is kulcsok (és kitakarva)', () => {
    const list = ['AB12-CD34-EF56-GH71', 'AB12-CD34-EF56-GH72', 'AB12-CD34-EF56-GH73', 'AB12-CD34-EF56-GH74', '5. AB12-CD34-EF56-GH75'];
    const t = `Quest keys:\n${list.join('\n')}\n\nThanks`;
    expect(detectKeys(t).map((k) => k.platform)).toEqual(Array(5).fill('Quest'));
    expect(maskKeys(t)).not.toMatch(/GH7\d/);
    // sok kulcs egy sorban: a 20. utániak is ki vannak takarva
    const many = Array.from({ length: 30 }, (_, i) => `ABCD1-EFGH2-K${String(i).padStart(4, '0')}`);
    expect(maskKeys(`Steam keys: ${many.join(', ')}`)).not.toMatch(/ABCD1/);
    // szöveges sor nem folytatás
    expect(detectKeys(`Quest key:\nAB12-CD34-EF56-GH71\nInvoice\nABCD-1234-EFGH-5678 total amount`)).toHaveLength(1);
    expect(detectKeysWithContext(`Steam key: ${K1}\nnot working`)[0].context).toContain('not working');
  });
});

describe('Átvétel a kulcstárba', () => {
  it('alapból bekapcsolva; a kulcs titkosítva kerül be, egyszer; értesítés és napló kulcs nélkül', async () => {
    expect((await keyImportSettings()).enabled).toBe(true);
    const m = await mail(`Hi,\n\nHere is a Steam key for your team: ${K1}\nand a Quest key: ${K2}\nLet me know if they don't work.`);
    expect(await importKeysFromMail()).toEqual({ added: 2, skipped: 0, undone: 0 });
    expect(await importKeysFromMail()).toEqual({ added: 0, skipped: 0, undone: 0 });
    const v = await vault();
    expect(v.map((x) => [x.game_id, x.platform, x.source, x.source_message_id, x.status]).sort()).toEqual([
      [game, 'meta_quest', 'level', m.messageId, 'szabad'], [game, 'steam', 'level', m.messageId, 'szabad']]);
    const n = await notes();
    expect(n).toHaveLength(1);
    expect(n[0].body).toContain('Frost Arena');
    const all = JSON.stringify([v, n, await q(`SELECT * FROM audit_log`), await q(`SELECT * FROM qa_key_scans`), await listKeys(mark)]);
    for (const k of [K1, K2, K1.slice(0, 11), K2.slice(0, 11)]) expect(all).not.toContain(k);
  });

  it('a levélből átvett kulcsot a tesztelő ugyanúgy megkapja (ugyanaz a titkosítás)', async () => {
    await mail(`Steam key: ${K1}`);
    await importKeysFromMail();
    const a = await createAssignment({ gameId: game, testerId: tester.id, platform: 'PC VR (SteamVR)' }, mark);
    await saveProfile(tester.id, { devices: ['pcvr'], vrExperience: 'halado', genres: [], available: true, maxOpen: 3 }, admin);
    await mapSlackUser(tester.id, 'U0TESTER1', admin.id);
    expect((await proposeKeys()).proposed).toBe(1);
    await expect(revealKey(a.id, tester)).rejects.toThrow();                                      // 12 óra / jóváhagyás előtt nem
    await approveKeyRelease(a.id, admin);
    expect((await revealKey(a.id, tester)).key).toBe(K1);
  });

  it('nem veszi át: a ki- és visszakapcsolás előtti levél, automatikus levél, idézett sor, játék nélküli / rejtett / belső levelezés, kimenő levél', async () => {
    await setKeyImport(false, admin); await setKeyImport(true, admin);
    await mail(`Steam key: ${K1}`, { minutesAgo: 90 });                                           // a visszakapcsolás előtti
    await q(`UPDATE app_settings SET value = jsonb_set(value, '{since}', to_jsonb((now() - interval '1 hour')::text)) WHERE key = 'qa.key_import'`);
    await mail(`Steam key: ${K1}`, { automated: true });
    await mail(`Thanks!\n> Steam key: ${K1}`);
    await mail(`Steam key: ${K1}`, { gameId: null });
    const h = await mail(`Steam key: ${K1}`);
    await q(`UPDATE mail_threads SET hidden_at = now() WHERE id = $1`, [h.threadId]);
    const b = await mail(`Steam key: ${K1}`);
    await q(`UPDATE mail_threads SET internal = true WHERE id = $1`, [b.threadId]);
    await mail(`Steam key: ${K1}`, { dir: 'out' });
    expect((await importKeysFromMail()).added).toBe(0);
    expect(await vault()).toHaveLength(0);
  });

  it('nem veszi át, de szól: nem működő kulcs, másik játék kulcsa; csendben kihagyja: amit mi küldtünk, ami már megvan (visszavonva is)', async () => {
    await createGame({ name: 'Iron Forge', origin: 'kezi' });
    await mail(`The Steam key ${K1} is not working, sorry.`);
    await mail(`Iron Forge Steam key: ${K2}`);
    expect(await importKeysFromMail()).toMatchObject({ added: 0, skipped: 2 });
    const n = await notes();
    expect(n).toHaveLength(1);
    expect(n[0].body).toMatch(/nem működik/); expect(n[0].body).toMatch(/másik játék/);
    expect(JSON.stringify(n)).not.toContain(K1);

    await q(`DELETE FROM notifications`);
    const ours = 'OURS1-KEYS2-SENT3', dup = 'DUPL1-KEYS2-HAVE3';
    await mail(`Your Steam key: ${ours}`, { dir: 'out', minutesAgo: 60, to: ['creator@tube.example'] });
    await addKeys({ gameId: game, platform: 'steam', keys: dup }, admin);
    await revokeKey((await listKeys(admin))[0].id, admin);
    await mail(`Hey, the Steam key you sent: ${ours}`);
    await mail(`Steam key: ${dup}`);
    expect(await importKeysFromMail()).toMatchObject({ added: 0, skipped: 2 });
    expect(await vault()).toHaveLength(1);
    expect(await notes()).toHaveLength(0);
  });

  it('kikapcsolva és vészleállításkor nem fut; csak Admin állítja; visszakapcsoláskor a közben jött leveleket nem nézi', async () => {
    await expect(setKeyImport(false, mark)).rejects.toThrow(/Admin/);
    await setKeyImport(false, admin);
    await mail(`Steam key: ${K1}`);
    expect((await importKeysFromMail()).added).toBe(0);
    await setKeyImport(true, admin);
    expect((await importKeysFromMail()).added).toBe(0);
    await mail(`Steam key: ${K2}`, { minutesAgo: -1 });
    await setStop('workers', true, admin, 'teszt');
    expect((await importKeysFromMail()).added).toBe(0);
    await setStop('workers', false, admin, '');
    expect((await importKeysFromMail()).added).toBe(1);
  });
});

describe('Régi levelek (Dani 2026-12-22: „A regieket is kuldje ki es tegye be”)', () => {
  const DAY = 1440;
  it('az élesítéskor a régi levél kulcsa is bekerül (jelzi, hogy lehet már beváltott), egyszer; utána „Tesztelésre javasolt” is lesz', async () => {
    expect(new Date((await keyImportSettings()).since!).getFullYear()).toBeLessThan(2001);
    await mail(`Hi, a Quest build key: ${K1}`, { minutesAgo: 60 * DAY });
    await mail('Our new build is on Steam, no key yet.', { minutesAgo: 60 * DAY, gameId: await createGame({ name: 'Old Quest', origin: 'kezi' }) });
    expect((await importKeysFromMail()).added).toBe(1);
    expect((await importKeysFromMail()).added).toBe(0);
    expect((await notes())[0].body).toMatch(/lehet, hogy már beváltották/);
    expect(await scanQaSuggestions()).toBe(1);                                                      // a kulcs nélküli régi levélből nem lesz javaslat
    expect((await openSuggestions(admin))[0].auto_note).toMatch(/kulcstárban van.*beváltották/);
    await q(`DELETE FROM notifications`);
    await mail(`Steam key: ${K2}`);
    await importKeysFromMail();
    expect((await notes())[0].body).not.toMatch(/beváltották/);                                     // friss levélnél nincs figyelmeztetés
  });

  it('a válaszunkban idézett és a kollégának továbbított kulcs a fejlesztőé marad; a creatornak továbbadott már nem', async () => {
    const m = await mail(`Steam key: ${K1}`, { minutesAgo: 10 * DAY });
    await mail(`Thanks, we will test it!\n\nOn Monday Dev wrote:\n> Steam key: ${K1}`, { dir: 'out', threadId: m.threadId, minutesAgo: 9 * DAY });
    await mail(`FYI\nSteam key: ${K1}`, { dir: 'out', to: ['kollega@xrealgames.com'], minutesAgo: 8 * DAY });
    await mail(`Steam key: ${K2}`, { minutesAgo: 10 * DAY });
    await mail(`Your key: ${K2}`, { dir: 'out', to: ['creator@tube.example'], minutesAgo: 9 * DAY });
    expect(await importKeysFromMail()).toMatchObject({ added: 1, skipped: 1 });
    expect((await vault())[0].source_message_id).toBe(m.messageId);
    // mi küldtük neki először, ő írja vissza → a miénk, nem kerül be
    const ours = 'OURS1-KEYS2-SENT3';
    await mail(`Your Steam key: ${ours}`, { dir: 'out', to: ['dev@studio.example'], minutesAgo: 7 * DAY });
    await mail(`Thanks! I redeemed the Steam key ${ours}`, { minutesAgo: 6 * DAY });
    await mail(`One more thing about the Steam key: ${ours}`, { minutesAgo: 5 * DAY });
    expect((await importKeysFromMail()).added).toBe(0);
  });

  it('a már nyitott javaslat szövege frissül („tedd a kulcstárba” helyett „már a kulcstárban van”)', async () => {
    await mail(`Our new build is ready to test, Steam key: ${K1}`);
    expect(await scanQaSuggestions()).toBe(1);
    expect((await openSuggestions(admin))[0].auto_note).not.toMatch(/kulcstárban van/);
    await importKeysFromMail();
    expect((await openSuggestions(admin))[0].auto_note).toMatch(/már a kulcstárban van/);
  });
});

describe('A levelezés közben máshová kerül', () => {
  it('másik játékhoz kötve a szabad kulcs átkerül; leválasztva kikerül, visszakötve újra bekerül', async () => {
    const other = await createGame({ name: 'Galaxy Fall', origin: 'kezi' });
    const m = await mail(`Steam key: ${K1}`);
    await importKeysFromMail();
    await q(`UPDATE mail_threads SET game_id = $2 WHERE id = $1`, [m.threadId, other]);
    expect((await importKeysFromMail()).undone).toBe(1);
    expect((await vault()).map((x) => x.game_id)).toEqual([other]);
    await q(`UPDATE mail_threads SET game_id = NULL WHERE id = $1`, [m.threadId]);
    await importKeysFromMail();
    expect(await vault()).toHaveLength(0);
    await q(`UPDATE mail_threads SET game_id = $2 WHERE id = $1`, [m.threadId, game]);
    expect((await importKeysFromMail()).added).toBe(1);
    expect((await vault())[0].game_id).toBe(game);
  });

  it('már feladathoz csatolt kulcs: ha a levelezést elrejtették (pl. spam), a 12 óra lejártakor nem megy ki magától', async () => {
    await saveProfile(tester.id, { devices: ['quest3'], vrExperience: 'halado', genres: [], available: true, maxOpen: 3 }, admin);
    await mapSlackUser(tester.id, 'U0TESTER1', admin.id);
    const m = await mail(`Quest key: ${K1}`);
    await importKeysFromMail();
    const a = await createAssignment({ gameId: game, testerId: tester.id, platform: 'Meta Quest 3' }, mark);
    expect((await proposeKeys()).proposed).toBe(1);
    await q(`UPDATE mail_threads SET hidden_at = now() WHERE id = $1`, [m.threadId]);
    await q(`UPDATE qa_key_proposals SET due_at = now() - interval '1 minute'`);
    expect(await executeDueKeys()).toMatchObject({ released: 0, stale: 1 });
    expect((await q1<{ x: Date | null }>(`SELECT key_approved_at AS x FROM qa_assignments WHERE id = $1`, [a.id]))!.x).toBeNull();
  });
});

describe('„Tesztelésre javasolt”', () => {
  it('átvett kulcsnál a szöveg nem kér kézi feltöltést, és nem jön két értesítés ugyanarról a levélről', async () => {
    await mail(`Here is a Quest key: ${K1}`);                                                     // „build” szó nélkül is javasolt, mert a kulcs bekerült
    await importKeysFromMail();
    expect(await scanQaSuggestions()).toBe(1);
    const s = await openSuggestions(admin);
    expect(s[0]).toMatchObject({ game_name: 'Frost Arena', access: 'kulcs' });
    expect(s[0].auto_note).toMatch(/már a kulcstárban van/);
    expect((await notes()).map((x) => x.title)).toEqual(['Tesztkulcs érkezett – a kulcstárba tettem']);
  });
});
