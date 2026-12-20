import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { listCards, parseCardOpts } from '@/lib/inbox';
import { cleanQuery, deleteSaved, listSaved, MAX_SAVED, saveFilter } from '@/lib/saved-filters';
import { apiDenied } from '@/lib/permissions';
import type { User } from '@/lib/auth';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

// 4. csomag (Dani 2026-12-20: „Mehet a 4 es”): mentett szűrők (V1.8 2.) + Levelek-szűrők (V1.8 5.1: keresés, AI / ember megválaszolta, Ma, időrend)
let admin: User; let mark: User; let olvaso: User;
const mk = async (email: string, role: string, tabs: string[] = []) => {
  const r = (await q1<{ id: string }>(`INSERT INTO users (email, name, password_hash, role, tabs) VALUES ($1, $1, 'x', $2, $3) RETURNING id`, [email, role, tabs]))!;
  return { id: r.id, email, name: email, role, tabs } as User;
};
beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  const a = (await q1<{ id: string }>(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`))!;
  admin = { id: a.id, email: 'dani@arctavia.games', name: 'Dani', role: 'admin', tabs: [] };
  mark = await mk('mark@test.example', 'csapattag');
  olvaso = await mk('olvaso@test.example', 'olvaso', ['jatekok']);
});
afterAll(closePool);

/** Saját teszt-levelezés: egy bejövő levél, opcionálisan kimenő (ember) vagy önálló küldés (AI). */
async function thread(subject: string, o: { at?: string; out?: 'ember' | 'ai'; from?: string; state?: string } = {}) {
  const at = o.at ?? new Date().toISOString();
  const t = (await q1<{ id: string }>(`INSERT INTO mail_threads (provider, provider_thread_id, subject, last_message_at, state) VALUES ('demo', $1, $2, $3, $4) RETURNING id`,
    [`sf-${subject}`, subject, at, o.state ?? 'megvalaszolva']))!.id;
  const m = (await q1<{ id: string }>(`INSERT INTO mail_messages (thread_id, provider_message_id, direction, from_addr, from_name, subject, sent_at) VALUES ($1, $2, 'in', $3, 'Fejlesztő', $4, $5) RETURNING id`,
    [t, `in-${subject}`, o.from ?? 'dev@studio.example', subject, at]))!.id;
  await q(`UPDATE mail_threads SET last_inbound_id = $1 WHERE id = $2`, [m, t]);
  if (o.out) await q(`INSERT INTO mail_messages (thread_id, provider_message_id, direction, from_addr, subject, sent_at) VALUES ($1, $2, 'out', 'info@arctavia.games', $3, $4)`, [t, `out-${subject}`, subject, at]);
  if (o.out === 'ai') {
    const d = (await q1<{ id: string }>(`INSERT INTO drafts (thread_id, reply_to_message_id, status, body, to_addrs) VALUES ($1, $2, 'elkuldve', 'b', '{dev@studio.example}') RETURNING id`, [t, m]))!.id;
    await q(`INSERT INTO auto_sends (category, draft_id, draft_version, thread_id, dry_run, status, body, to_addrs) VALUES ((SELECT key FROM autonomy_categories LIMIT 1), $1, 1, $2, false, 'elkuldve', 'b', '{x}')`, [d, t]);
  }
  return t;
}
const subjects = (rows: { subject: string }[]) => rows.map((r) => r.subject);

describe('Levelek-szűrők (V1.8 5.1)', () => {
  it('keresés a tárgyban és a feladóban; a % és _ karakter szó szerint számít (nem helyettesítő)', async () => {
    await thread('Zorbex pitch'); await thread('Más téma', { from: 'zorbex@studio.example' }); await thread('100% kész_demo');
    expect(subjects(await listCards('osszes', 50, { q: 'zorbex' })).sort()).toEqual(['Más téma', 'Zorbex pitch']);
    expect(subjects(await listCards('osszes', 50, { q: '100%' }))).toEqual(['100% kész_demo']);
    expect(subjects(await listCards('osszes', 50, { q: '0%_k' }))).toEqual([]);   // a „_” nem bármely karakter
  });
  it('AI megválaszolta = van önállóan kiment válasz; Ember megválaszolta = van kimenő, de önálló küldés nincs; a próbaüzemes nem számít', async () => {
    await thread('Xqv AI-s', { out: 'ai' }); await thread('Xqv emberi', { out: 'ember' }); await thread('Xqv válasz nélkül');
    const tProba = await thread('Xqv próbaüzem', { out: 'ai' });
    await q(`UPDATE auto_sends SET status = 'proba', dry_run = true WHERE thread_id = $1`, [tProba]);   // csak próbaüzem volt → az ember válaszolt
    expect(subjects(await listCards('osszes', 50, { q: 'Xqv', ki: 'ai' }))).toEqual(['Xqv AI-s']);
    expect(subjects(await listCards('osszes', 50, { q: 'Xqv', ki: 'ember' })).sort()).toEqual(['Xqv emberi', 'Xqv próbaüzem']);
  });
  it('Ma: csak a mai (Budapest) napon mozgott levelezés; időrendben a legfrissebb elöl, fontosságtól függetlenül', async () => {
    const t1 = await thread('Zqw tegnapi', { at: new Date(Date.now() - 2 * 864e5).toISOString() });
    await thread('Zqw mai régebbi', { at: new Date(Date.now() - 60_000).toISOString() });
    const t3 = await thread('Zqw mai friss');
    expect(subjects(await listCards('osszes', 50, { q: 'Zqw', ma: true })).sort()).toEqual(['Zqw mai friss', 'Zqw mai régebbi']);
    await q(`UPDATE mail_threads SET priority = 'surgos' WHERE id = $1`, [t1]);
    await q(`UPDATE mail_threads SET priority = 'alacsony' WHERE id = $1`, [t3]);
    expect(subjects(await listCards('osszes', 50, { q: 'Zqw' }))[0]).toBe('Zqw tegnapi');            // alapból a fontosság dönt
    expect(subjects(await listCards('osszes', 50, { q: 'Zqw', ido: true }))).toEqual(['Zqw mai friss', 'Zqw mai régebbi', 'Zqw tegnapi']);
  });
  it('parseCardOpts: csak az ismert értékek, a keresés rövidítve', () => {
    expect(parseCardOpts({ q: '  a   b ', ki: 'robot', ma: '1', rend: 'ido' })).toEqual({ q: 'a b', ki: undefined, ma: true, ido: true });
    expect(parseCardOpts({ q: 'x'.repeat(300) }).q!.length).toBe(100);
    expect(parseCardOpts({})).toEqual({ q: undefined, ki: undefined, ma: false, ido: false });
  });
});

describe('Mentett szűrők (V1.8 2.)', () => {
  it('cleanQuery: csak az oldal engedélyezett kulcsai, állandó sorrendben, lapozás nélkül', () => {
    expect(cleanQuery('levelek', 'rend=ido&n=80&q=pitch&f=lezart&evil=1')).toBe('f=lezart&q=pitch&rend=ido');
    expect(cleanQuery('jatekok', { sort: 'uj', p: 'quest', q: ' ', f: 'x' })).toBe('p=quest&sort=uj');
  });
  it('személyes: mindenki csak a sajátját látja és törli; azonos névvel felülírja', async () => {
    const r = await saveFilter(admin, 'levelek', '  Ma  AI ', 'f=osszes&ki=ai&ma=1');
    expect(r.ok).toBe(true);
    expect(await listSaved(admin.id, 'levelek')).toEqual([{ id: (r as { id: string }).id, name: 'Ma AI', query: 'f=osszes&ki=ai&ma=1' }]);
    expect(await listSaved(mark.id, 'levelek')).toEqual([]);
    await saveFilter(admin, 'levelek', 'Ma AI', 'f=osszes&ki=ember');
    expect((await listSaved(admin.id, 'levelek')).map((x) => x.query)).toEqual(['f=osszes&ki=ember']);
    const id = (await listSaved(admin.id, 'levelek'))[0].id;
    expect(await deleteSaved(mark.id, id)).toBe(false);      // másét nem
    expect(await listSaved(admin.id, 'levelek')).toHaveLength(1);
    expect(await deleteSaved(admin.id, id)).toBe(true);
    expect(await listSaved(admin.id, 'levelek')).toEqual([]);
  });
  it('jogosultság: Levelek-szűrőt csak aki látja a leveleket (Olvasó nem); Játékok-szűrőt az Olvasó is menthet, ha látja a Játékokat', async () => {
    expect(await saveFilter(olvaso, 'levelek', 'x', 'f=osszes')).toEqual({ ok: false, error: 'Ehhez a részhez nincs hozzáférésed.' });
    expect((await saveFilter(olvaso, 'jatekok', 'Quest', 'p=quest')).ok).toBe(true);
    // a végpont „általános” (személyes adat), ezért az Olvasónak sem tiltja a POST-ot – az oldal-jogot a lib nézi
    expect(apiDenied(olvaso, 'POST', '/api/saved-filters')).toBeNull();
  });
  it('üres név, üres szűrő, túl sok mentés → érthető hiba', async () => {
    expect(await saveFilter(admin, 'jatekok', ' ', 'p=quest')).toEqual({ ok: false, error: 'A név 1–40 karakter legyen.' });
    expect(await saveFilter(admin, 'jatekok', 'Üres', 'n=40&evil=1')).toEqual({ ok: false, error: 'Nincs mit menteni: előbb állíts be egy szűrőt.' });
    for (let i = 0; i < MAX_SAVED; i++) expect((await saveFilter(admin, 'jatekok', `S${i}`, `q=${i}`)).ok).toBe(true);
    expect((await saveFilter(admin, 'jatekok', 'Egy túl sok', 'q=x')).ok).toBe(false);
    expect((await saveFilter(admin, 'jatekok', 'S3', 'q=uj')).ok).toBe(true);   // meglévő felülírása belefér
  });
});
