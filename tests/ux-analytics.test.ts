import { readdirSync } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { apiDenied } from '@/lib/permissions';
import { decideUx, ingestUx, recordUx, setUxDaily, setUxEnabled, uxEnabled, uxFindingsOpen, uxForChat, uxPage, UxSuggestionsIn, uxTick, uxTodo } from '@/lib/ux';
import { GOALS, goalStats, goalTries, rank, stucksOf, type UxRow } from '@/lib/ux-analysis';
import { elemText, setLabels } from '@/lib/ux-labels';
import { actOf } from '@/lib/ux-recorder';
import { ACT_WORDS, cleanElem, maskPath, textHash } from '@/lib/ux-shared';
import { waitingItems } from '@/lib/waiting';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';
import { collect } from '../scripts/ux-labels';

/** Használhatósági mérés (Dani 2026-12-29): csak a program saját szavai kerülnek be, 90 nap után törlődik, heti 5 elakadás, a javításról Dani dönt. */
const NOW = new Date('2026-12-29T12:00:00Z');   // kedd
let n = 0, clock = 0; const SID = randomUUID();
const reset = () => { n = 0; clock = new Date('2026-12-23T09:00:00Z').getTime(); };
const ev = (kind: UxRow['kind'], o: Partial<UxRow> & { after?: number } = {}): UxRow => {
  clock += o.after ?? 1000; n += 1;
  return { sid: SID, n, at: new Date(clock), role: 'admin', kind, page: '/ma', pn: 0, elem: null, result: null, act: null, status: null, ...o };
};
const tap = (elem: string, result: UxRow['result'], o: Parameters<typeof ev>[1] = {}) => ev('gomb', { elem, result, ...o });
const op = (page: string, result: UxRow['result'], act: string | null = null) => ev('muvelet', { page, result, act });
beforeEach(reset);

describe('mit enged át a rögzítés', () => {
  it('az oldalból csak a minta marad: azonosító, keresőszó, témanév, beírt szöveg nem', () => {
    expect(maskPath('/levelek/3f2b8c1e-0000-4000-8000-000000000001?q=titkos+szo')).toBe('/levelek/:x');
    expect(maskPath('/levelek/tema/kitalalt-jatek-neve')).toBe('/levelek/tema/:x');
    expect(maskPath('/jatekok?nezet=uj&q=kitalalt')).toBe('/jatekok?nezet=uj');
    expect(maskPath('/jatekok?nezet=kitalalt')).toBe('/jatekok');
    expect(maskPath('/beallitasok?f=levelezes#gmail')).toBe('/beallitasok?f=levelezes');
  });
  it('a gombazonosító csak a programban megszokott alak lehet', () => {
    expect(cleanElem('ov-ok')).toBe('ov-ok');
    expect(cleanElem('sor-3f2b8c1e-0000-4000-8000-000000000001')).toBe('sor-:x');
    expect(cleanElem('kulcs-12345-6789')).toBe('kulcs-:x-:x');
    for (const bad of ['valaki@example.test', 'Kedves Partnerünk!', 'két szó', '', 'x'.repeat(90)]) expect(cleanElem(bad), bad).toBeNull();
    expect(cleanElem(`ov-item>button#${textHash('Mentés')}`)).toBe(`ov-item>button#${textHash('Mentés')}`);
  });
  it('linknél csak az számít, hova visz', () => {
    expect(cleanElem('link:/levelek/Kitalált Partner?q=szo')).toBe('link:/levelek/:x'); expect(elemText('link:/levelek/:x')).toBe('Egy levél oldala ›');
  });
  it('a kérésből csak a rögzített szólista szavai jönnek át', () => {
    expect(actOf(JSON.stringify({ action: 'submit', report: { overall: 'hosszú szöveg' } }))).toBe('submit');
    expect(actOf(JSON.stringify({ action: 'decide', choice: 'nem_folytatjuk', note: 'x' }))).toBe('nem_folytatjuk');
    expect(actOf(JSON.stringify({ decision: null }))).toBe('vissza');
    expect(actOf(JSON.stringify({ action: 'jelszavam', text: '"action":"submit"' }))).toBeUndefined();
    expect(actOf('nem json')).toBeUndefined(); expect(actOf(undefined)).toBeUndefined();
  });
  it('minden mappa szerepel az oldalak listájában (új oldalnál: src/lib/ux-shared.ts, SEGMENTS)', () => {
    const root = path.join(__dirname, '..', 'src', 'app'), dirs = (readdirSync(root, { recursive: true, withFileTypes: true })).filter((d) => d.isDirectory() && !/^[([.]/.test(d.name)).map((d) => d.name);
    expect([...new Set(dirs)].filter((d) => maskPath(`/${d}`) !== `/${d}`)).toEqual([]);
  });
  it('a gombnevek csak állandó feliratból készülnek; változó adat nem kerül bele', () => {
    const l = collect(`const A = () => <div><button data-testid="egy" onClick={x}>{busy ? 'Küldés…' : 'Elküldöm'}</button><button data-testid="ketto">{nev} törlése</button><button>Mentés</button>
      <button>{nev} mentése</button><Toggle label="Kapcsoló" testid="harom" on /><button aria-label={\`Értesítés, \${n}\`} data-testid="negy"><I /></button><button>{db > 0 && 'Lista'}</button></div>;`);
    expect(l.ids).toEqual({ egy: 'Elküldöm', ketto: 'törlése', harom: 'Kapcsoló', negy: 'Értesítés,' });
    expect(Object.values(l.texts).sort()).toEqual(['Elküldöm', 'Küldés…', 'Mentés']);
  });
});

describe('elakadás-jelek', () => {
  const kinds = (e: UxRow[]) => stucksOf(e, NOW).map((s) => s.kind);
  it('ugyanaz a gomb háromszor, eredmény nélkül → egy ismétlés; sikeres lapozás nem', () => {
    expect(kinds([tap('x-gomb', 'semmi'), tap('x-gomb', 'gyors'), tap('x-gomb', 'gyors'), tap('x-gomb', 'gyors')])).toEqual(['semmi', 'ismetles']);
    reset(); expect(kinds([tap('kovetkezo', 'valtozas'), tap('kovetkezo', 'valtozas'), tap('kovetkezo', 'valtozas')])).toEqual([]);
    // közben másik oldalon járt: a gomb működött, nem ismétlés
    reset(); expect(kinds([tap('link:/ma', 'hiba'), ev('oldal', { page: '/ma', pn: 1 }), tap('link:/ma', 'oldal'), ev('oldal', { page: '/ma', pn: 1 }), tap('link:/ma', 'oldal')])).toEqual(['hiba']);
    reset(); expect(kinds([tap('x-gomb', 'gyors', { after: 20000 }), tap('x-gomb', 'gyors', { after: 20000 }), tap('x-gomb', 'gyors', { after: 20000 })])).toEqual([]);
  });
  it('oda-vissza ugyanazon két oldal között; a listából egymás után megnyitott levelek nem', () => {
    const p = (page: string, pn: number) => ev('oldal', { page, pn });
    expect(kinds([p('/levelek', 0), p('/levelek/:x', 1), p('/levelek', 0), p('/levelek/:x', 1)])).toEqual(['odavissza']);
    reset(); expect(kinds([p('/levelek', 0), p('/levelek/:x', 1), p('/levelek', 0), p('/levelek/:x', 2)])).toEqual([]);
    reset(); expect(kinds([p('/levelek', 0), p('/levelek/:x', 1), op('/api/drafts/:x/send', 'siker'), p('/levelek', 0), p('/levelek/:x', 1)])).toEqual([]);
  });
  it('hibaüzenet egyszer számít (gomb + művelet); húzásnál a művelet jelez; letiltott gomb; kétszer koppintott kép', () => {
    expect(kinds([tap('mentes', 'hiba'), op('/api/tasks', 'hiba')])).toEqual(['hiba']);
    reset(); expect(kinds([op('/api/games/:x/scout', 'hiba')])).toEqual(['hiba']);
    reset(); expect(kinds([tap('kuldes', 'tiltott')])).toEqual(['tiltott']);
    reset(); expect(kinds([ev('koppintas', { elem: 'kartya', result: 'semmi' }), ev('koppintas', { elem: 'kartya', result: 'semmi' })])).toEqual(['holt']);
    reset(); expect(kinds([ev('koppintas', { elem: 'kartya', result: 'semmi' })])).toEqual([]);
  });
  it('„Nem ezt akartam”: az utolsó gombhoz kerül, az előző lépésekkel', () => {
    const [s] = stucksOf([ev('oldal'), tap('ov-noreply', 'siker', { page: '/ma' }), ev('nemezt', { page: '/levelek' })], NOW);
    expect(s).toMatchObject({ kind: 'nemezt', page: '/ma', elem: 'ov-noreply' }); expect(s.steps.map((x) => x.k)).toEqual(['oldal', 'gomb', 'nemezt']);
  });
});

describe('célok', () => {
  it('a célok műveletszavai mind átmennek a szűrőn', () => {
    expect(GOALS.flatMap((g) => g.done.flatMap((d) => d.act ?? [])).filter((a) => !ACT_WORDS.has(a))).toEqual([]);
  });
  it('levél elküldése: célba ért, lépésszámmal; „Vissza” és „Mégse” meggondolás; félbehagyás elakadás; a friss próbát nem ítéli meg', () => {
    const ok = [tap('ov-ok', 'valtozas'), tap('confirm-send', 'siker'), op('/api/drafts/:x/send', 'siker')];
    expect(goalTries(ok, NOW)).toMatchObject([{ goal: 'level', done: true, steps: 2 }]);
    reset(); expect(goalTries([tap('ov-ok', 'valtozas'), tap('sheet-back', 'valtozas')], NOW)).toMatchObject([{ done: false, dropped: true }]);
    reset(); expect(goalTries([tap('ma-test-nem', 'megse')], NOW)).toMatchObject([{ goal: 'elutasitas', dropped: true }]);
    reset(); const bad = [tap('quick-send', 'valtozas'), tap('confirm-send', 'hiba'), op('/api/drafts/:x/send', 'hiba')];
    expect(stucksOf(bad, NOW).map((s) => s.kind)).toEqual(['hiba', 'felbehagyva']);
    expect(goalTries(bad, new Date(clock + 60_000))).toEqual([]);
  });
  it('„Teszt újra kiosztása” is kiosztás', () => {
    expect(goalTries([tap('qa-again-go', 'siker'), op('/api/qa/:x', 'siker', actOf(JSON.stringify({ action: 'again' })) ?? null)], NOW)).toMatchObject([{ goal: 'teszt', done: true }]);
  });
  it('másik művelet nem számít célba érésnek; az elutasítás visszavonása külön cél', () => {
    expect(goalTries([tap('qa-submit', 'siker'), op('/api/qa/:x', 'siker', null)], NOW)[0].done).toBe(false);
    reset(); const s = goalStats([tap('swipe-no', 'siker'), op('/api/games/:x/scout', 'siker', 'nem_erdekel'), tap('swipe-undo', 'siker'), op('/api/games/:x/scout', 'siker', 'vissza')], NOW);
    expect(s.map((x) => [x.goal, x.started, x.done])).toEqual([['elutasitas', 1, 1], ['visszavonas', 1, 1]]);
  });
  it('sorrend: a legsúlyosabb elöl, legfeljebb 5; az elvetett csak „Nem ezt akartam” után jön vissza', () => {
    const rows = [...['a', 'b', 'c', 'd', 'e', 'f'].flatMap((x) => [tap(`gomb-${x}`, 'hiba', { after: 60_000 })]), tap('gomb-z', 'valtozas'), ev('nemezt')];
    const r = rank(rows, { now: NOW }); expect(r).toHaveLength(5); expect(r[0]).toMatchObject({ elem: 'gomb-z', kind: 'nemezt' });
    const skip = new Set(['/ma|gomb-a', '/ma|gomb-z']); expect(rank(rows, { now: NOW, skip, top: 9 }).map((x) => x.elem)).toEqual(['gomb-z', 'gomb-b', 'gomb-c', 'gomb-d', 'gomb-e', 'gomb-f']);
    reset(); expect(rank([tap('gomb-a', 'tiltott')], { now: NOW })).toEqual([]);
  });
});

describe('adatbázis', () => {
  let dani: { id: string; role: 'admin' };
  beforeAll(async () => {
    await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;'); await migrate(false); await seed(false);
    dani = (await q1<typeof dani>(`SELECT id, role FROM users WHERE email = 'dani@arctavia.games'`))!;
    setLabels({ ids: { mentes: 'Mentés' }, prefixes: {}, texts: { [textHash('Mentés')]: 'Mentés' } });
  }, 60000);
  afterAll(async () => { setLabels(null); await closePool(); });

  it('alapból KI, csak admin kapcsolja; az olvasó is küldhet lépést, de listát, döntést nem kap', async () => {
    expect(await uxEnabled()).toBe(false);
    await expect(setUxEnabled(true, { id: dani.id, role: 'csapattag' })).rejects.toThrow('Admin');
    await setUxEnabled(true, dani); expect(await uxEnabled()).toBe(true);
    expect(apiDenied({ role: 'olvaso', tabs: [] }, 'POST', '/api/ux')).toBeNull(); expect(apiDenied({ role: 'tesztelo' }, 'PUT', '/api/settings/ux')).not.toBeNull();
  });

  it('a szerver is megszűri: szöveg, cím, kulcs, keresőszó nem marad az adatbázisban; ismételt küldés nem duplikál', async () => {
    const sid = randomUUID(), now = NOW.getTime(), secret = ['Kitalált Partner', 'valaki@example.test', 'ABCD-EFGH-1234', 'keresett szo'];
    const b = { sid, sent: now, ev: [
      { n: 1, t: now - 5000, k: 'oldal', p: '/levelek?q=keresett szo', pn: 0 },
      { n: 2, t: now - 4000, k: 'gomb', p: '/levelek/Kitalált Partner', pn: 1, e: 'valaki@example.test', r: 'siker', a: 'ABCD-EFGH-1234', text: secret[0] },
      { n: 3, t: now - 3000, k: 'gomb', p: '/ma', pn: 2, e: `doboz>button#${textHash('Kitalált Partner')}`, r: 'semmi' },
      { n: 4, t: now - 2000, k: 'gomb', p: '/ma', pn: 2, e: `doboz>button#${textHash('Mentés')}`, r: 'semmi' },
      { n: 5, t: now, k: 'mas', p: '/ma', pn: 0 }, 'szemét' ] };
    expect(await recordUx(b, 'tesztelo', now)).toBe(4); expect(await recordUx(b, 'tesztelo', now)).toBe(0);
    const rows = await q<{ elem: string | null; page: string; at: Date }>(`SELECT * FROM ux_events WHERE sid = $1 ORDER BY n`, [sid]), all = JSON.stringify(rows);
    for (const s of secret) expect(all).not.toContain(s);
    expect(all).not.toContain(textHash('Kitalált Partner'));
    expect(rows.map((r) => r.elem)).toEqual([null, null, 'doboz', `doboz>button#${textHash('Mentés')}`]); expect(rows[1].page).toBe('/levelek/:x');
    expect(new Date(rows[0].at).getTime()).toBe(now - 5000); expect(elemText(rows[3].elem)).toBe('Mentés');
    const cols = (await q<{ c: string }>(`SELECT column_name AS c FROM information_schema.columns WHERE table_name = 'ux_events'`)).map((x) => x.c);
    expect(cols).not.toContain('user_id');
    await q(`DELETE FROM ux_events`);
  });

  const put = async (rows: UxRow[]) => { for (const r of rows) await q(`INSERT INTO ux_events (sid, n, at, role, kind, page, pn, elem, result, act) VALUES ($1,$2,$3,'tesztelo',$4,$5,$6,$7,$8,$9)`, [r.sid, r.n, r.at, r.kind, r.page, r.pn, r.elem, r.result, r.act]); };
  it('heti módban hetente egyszer készül a lista; a Claude javasol, Dani dönt; 90 nap után minden törlődik', async () => {
    await setUxDaily(false, dani);
    await put([tap('mentes', 'hiba', { page: '/teszteles/:x' }), tap('masik', 'valtozas'), ev('nemezt')]);
    const monday = new Date('2026-12-28T05:30:00Z'); expect((await uxTick(monday)).found).toBeNull();      // hétfő 6:30: még korán
    expect((await uxTick(NOW)).found).toBe(2); expect((await uxTick(NOW)).found).toBeNull();
    expect(await uxFindingsOpen()).toBe(2); expect(await uxTodo()).toBe(0);
    const c = await uxForChat(); expect(c.items.map((x) => x.title)).toEqual(['masik', 'Mentés']); expect(c.items[1]).toMatchObject({ where: 'Egy teszt oldala', roles: 'tesztelő' });
    expect(UxSuggestionsIn.safeParse({ items: [{ id: c.items[0].id, suggestion: 'rövid' }] }).success).toBe(false);
    expect(await ingestUx({ items: c.items.map((x) => ({ id: x.id!, suggestion: 'A gomb kerüljön a szöveg alá, hogy jobban látszódjon.' })) })).toEqual({ saved: 2, skipped: [] });
    expect(await uxTodo()).toBe(2); expect((await waitingItems({ ...dani, name: 'Dani' } as never)).find((w) => w.key === 'ux')?.n).toBe(2);
    await expect(decideUx(c.items[0].id!, 'javitsuk', { id: dani.id, role: 'csapattag' })).rejects.toThrow('Admin');
    await decideUx(c.items[0].id!, 'javitsuk', dani); await decideUx(c.items[1].id!, 'nem_kell', dani);
    expect(await uxTodo()).toBe(0); expect((await uxForChat()).approved.map((x) => x.id)).toEqual([c.items[0].id]);
    expect((await ingestUx({ items: [{ id: c.items[0].id!, suggestion: 'Már eldöntött tételt nem ír át.' }] })).saved).toBe(0);
    // ugyanaz a hiba a következő héten: az elvetett nem jön vissza
    clock = NOW.getTime() - 3600_000; await put([tap('mentes', 'hiba', { page: '/teszteles/:x' })]);
    const p = await uxPage(NOW); expect(p.current).toEqual([]); expect(p.last!.items).toHaveLength(2);
    expect((await uxTick(new Date('2026-12-30T12:00:00Z'))).deleted).toBe(0);
    await q(`UPDATE ux_findings SET created_at = '2026-12-28T07:00:00Z'`);
    const later = await uxTick(new Date('2027-04-01T12:00:00Z')); expect(later.deleted).toBe(6);
    expect((await q1<{ n: number }>(`SELECT ((SELECT count(*) FROM ux_events) + (SELECT count(*) FROM ux_findings))::int AS n`))!.n).toBe(0);
  });

  it('napi lista (alapból): reggel 7 után az előző napról, egyszer; a nyitott tétel nem vész el, az ismétlődő nem duplázódik; hetire váltva nem jön újra', async () => {
    await q(`DELETE FROM app_settings WHERE key IN ('ux.daily', 'ux.week', 'ux.day')`);
    await expect(setUxDaily(false, { id: dani.id, role: 'csapattag' })).rejects.toThrow('Admin');
    const day = async (d: string, rows: () => UxRow[]) => { clock = new Date(`${d}T09:00:00Z`).getTime(); await put(rows()); };
    const T = (s: string) => new Date(`2026-12-${s}:00Z`), page = '/teszteles/:x', sug = async () => { for (const x of (await uxForChat()).items) await ingestUx({ items: [{ id: x.id!, suggestion: `Javaslat ehhez: ${x.title}, jobban látszódjon.` }] }); };
    await day('2026-12-29', () => [tap('mentes', 'hiba', { page }), tap('masik', 'hiba', { page })]);
    await day('2026-12-30', () => [tap('mentes', 'hiba', { page })]);   // aznapi: a másnapi listába való
    expect((await uxTick(T('30T05:30'))).found).toBeNull();             // 6:30: még korán
    expect((await uxTick(T('30T06:05'))).found).toBe(2); expect((await uxTick(T('30T09:00'))).found).toBeNull();
    expect((await uxPage(T('30T09:00'))).last).toMatchObject({ week: '2026-12-29', days: 1 });
    await sug(); expect(await uxTodo()).toBe(2);
    expect((await uxTick(T('31T06:05'))).found).toBe(1);
    expect(await uxFindingsOpen()).toBe(1); expect(await uxTodo()).toBe(1);   // a „mentes” frissebb tétele vár javaslatra, a „masik” nem veszett el
    let p = await uxPage(T('31T09:00')); expect(p.daily).toBe(true);
    expect([p.last!.items.map((x) => x.title), p.earlier.map((x) => x.title), p.older.map((x) => x.items.map((y) => y.title))]).toEqual([['Mentés'], ['masik'], [['Mentés']]]);
    // „Javítsuk” után másnap nem kérdezi újra; elakadás nélküli napról nincs új lista
    await sug(); await decideUx(p.last!.items[0].id!, 'javitsuk', dani); await q(`UPDATE ux_findings SET decided_at = '2026-12-31T10:00:00Z' WHERE decision IS NOT NULL`);
    await day('2026-12-31', () => [tap('mentes', 'hiba', { page })]);
    expect((await uxTick(new Date('2027-01-01T06:05:00Z'))).found).toBe(0); expect(await uxTodo()).toBe(1);
    p = await uxPage(new Date('2027-01-01T09:00:00Z')); expect(p.last!.week).toBe('2026-12-30');
    // hetire váltva a már naponta látott hét nem jön újra; a következő hétfőn igen, és az azonos kezdőnapú napi listával sem ütközik
    await setUxDaily(false, dani); expect((await uxTick(new Date('2027-01-01T10:00:00Z'))).found).toBeNull();
    await q(`UPDATE ux_findings SET week_start = '2026-12-28' WHERE key LIKE '%masik'`);
    expect((await uxTick(new Date('2027-01-04T06:05:00Z'))).found).toBe(2);
    p = await uxPage(new Date('2027-01-04T09:00:00Z')); expect(p.last).toMatchObject({ week: '2026-12-28', days: 7 }); expect(p.last!.items).toHaveLength(2); expect(p.earlier).toEqual([]);
  });
});
