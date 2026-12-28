import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { closePool, q } from '../src/lib/db';
import { health, shortSha } from '../src/lib/health';
import { workerHeartbeat } from '../src/lib/inbox';
import { compareBackup, sameDatabase } from '../src/lib/backup-check';
import { setSecret } from '../src/lib/secrets';
import { watchWeb } from '../src/lib/web-watch';
// @ts-expect-error – típus nélküli .mjs (a GitHubon fordítás nélkül fut)
import { deployMissing, uptimeProblems, waitFor } from '../.github/scripts/health-check.mjs';
import { migrate } from '../scripts/migrate';

/** 3. tétel (Dani 2026-12-28): élesítés és oldal figyelése, mentés-visszaállítási próba. Kitalált adatok. */
const A = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678';
beforeAll(async () => {
  await q('DROP SCHEMA public CASCADE'); await q('CREATE SCHEMA public'); await migrate(false);
  await q(`INSERT INTO users (email, name, role, password_hash) VALUES ('minta@pelda.hu', 'Minta Admin', 'admin', 'x')`);
});
afterAll(closePool);

describe('változat és életjel (/api/health)', () => {
  const old = process.env.RENDER_GIT_COMMIT;
  afterAll(() => { if (old === undefined) delete process.env.RENDER_GIT_COMMIT; else process.env.RENDER_GIT_COMMIT = old; });
  it('a futó változat rövid száma és a worker életjele; más adat nincs benne', async () => {
    delete process.env.RENDER_GIT_COMMIT;
    expect(await health()).toEqual({ ok: true, version: null, worker: { version: null, fresh: false } });
    process.env.RENDER_GIT_COMMIT = A;
    await workerHeartbeat();
    expect(await health()).toEqual({ ok: true, version: 'a1b2c3d', worker: { version: 'a1b2c3d', fresh: true } });
    expect((await health(new Date(Date.now() + 16 * 60_000))).worker.fresh).toBe(false);
    expect(shortSha('nem-commit')).toBeNull();
  });
});

describe('GitHub-figyelés', () => {
  const h = (web: string | null, worker: string | null, fresh = true) => ({ ok: true, version: web, worker: { version: worker, fresh } });
  it('élesítés: a webnek ÉS a workernek is az új változatot kell futtatnia', () => {
    expect(deployMissing(h('a1b2c3d', 'a1b2c3d'), A)).toEqual([]);
    expect(deployMissing(h('0000000', 'a1b2c3d'), A)).toEqual(['a weboldal (most: 0000000)']);
    expect(deployMissing(h('a1b2c3d', null), A)).toEqual(['a háttérfeldolgozó (most: ismeretlen)']);
    expect(deployMissing(null, A)).toEqual(['az oldal nem válaszol']);
  });
  it('kiesés: az oldal vagy a háttérfeldolgozó áll', () => {
    expect(uptimeProblems(h('x', 'x'))).toEqual([]);
    expect(uptimeProblems(h('x', 'x', false))).toHaveLength(1);
    expect(uptimeProblems({ ok: false })).toHaveLength(1);
  });
  it('vár, amíg rendbe jön; ha nem jön, az utolsó gondot adja', async () => {
    let n = 0;
    const o = { tries: 3, waitMs: 1, sleep: async () => undefined };
    expect(await waitFor(uptimeProblems, { ...o, get: async () => (++n < 3 ? null : h('x', 'x')) })).toEqual([]);
    expect(n).toBe(3);
    expect(await waitFor(uptimeProblems, { ...o, get: async () => null })).toHaveLength(1);
  });
});

describe('a weboldal figyelése a workerből', () => {
  beforeEach(async () => { await q(`DELETE FROM app_settings WHERE key = 'web.watch'`); await q('DELETE FROM notifications'); });
  const run = (ok: boolean) => watchWeb({ url: 'https://pelda.hu', probe: async () => ok });
  const titles = async () => (await q<{ title: string }>('SELECT title FROM notifications ORDER BY created_at')).map((x) => x.title);
  it('egy hibás ellenőrzés még nem riaszt, a második igen – egyszer; utána egyszer jelzi, hogy helyreállt', async () => {
    expect(await run(true)).toBe('rendben');
    expect(await run(false)).toBe('hiba');
    expect(await titles()).toEqual([]);
    expect(await run(false)).toBe('jelezve');
    expect(await run(false)).toBe('hiba');
    expect(await titles()).toEqual(['⚠ Az Arctavia Desk nem elérhető']);
    expect(await run(true)).toBe('helyreallt');
    expect(await run(true)).toBe('rendben');
    expect(await titles()).toHaveLength(2);
  });
  it('egy pillanatnyi hiba után a számláló elölről indul', async () => {
    await run(false); await run(true);
    expect(await run(false)).toBe('hiba');
    expect(await titles()).toEqual([]);
  });
  it('cím nélkül (helyi gép) nem csinál semmit', async () => {
    const env = { a: process.env.APP_URL, b: process.env.RENDER_EXTERNAL_URL, c: process.env.RENDER };
    delete process.env.APP_URL; delete process.env.RENDER_EXTERNAL_URL; delete process.env.RENDER;
    expect(await watchWeb({ probe: async () => false })).toBe('nincs_cim');
    if (env.a) process.env.APP_URL = env.a; if (env.b) process.env.RENDER_EXTERNAL_URL = env.b; if (env.c) process.env.RENDER = env.c;
  });
});

describe('visszaállítási próba', () => {
  const url = process.env.TEST_DATABASE_URL!;
  const copyName = `${new URL(url).pathname.slice(1)}_masolat`;
  const copyUrl = (() => { const u = new URL(url); u.pathname = `/${copyName}`; return u.toString(); })();
  const adminUrl = (() => { const u = new URL(url); u.pathname = '/postgres'; return u.toString(); })();
  const admin = async (...sql: string[]) => { const p = new Pool({ connectionString: adminUrl, max: 1 }); try { for (const s of sql) await p.query(s); } finally { await p.end(); } };
  const compare = async (change?: string) => {
    await closePool();   // a másoláshoz nem lehet nyitott kapcsolat
    await admin(`DROP DATABASE IF EXISTS "${copyName}"`, `CREATE DATABASE "${copyName}" TEMPLATE "${new URL(url).pathname.slice(1)}"`);
    const live = new Pool({ connectionString: url, max: 1 }), copy = new Pool({ connectionString: copyUrl, max: 1 });
    try { if (change) await copy.query(change); return await compareBackup(live, copy); } finally { await live.end(); await copy.end(); }
  };
  beforeAll(async () => {
    await setSecret('minta', { token: 'kitalalt' }, null);   // a másik titok a push-kulcs, amelyet az értesítés hozott létre
    await q(`INSERT INTO games (name, norm_name) VALUES ('Minta Játék', 'mintajatek')`);
  });
  afterAll(() => admin(`DROP DATABASE IF EXISTS "${copyName}"`));
  it('pontos másolat: használható, a titkok olvashatók, titok nincs a válaszban', async () => {
    const r = await compare();
    expect(r).toMatchObject({ ok: true, errors: [], warnings: [], secrets: { tested: 2, readable: 2 } });
    expect(r.tables.every((t) => t.live === t.restored)).toBe(true);
    expect(JSON.stringify(r)).not.toContain('kitalalt');
  });
  it('hiányzó vagy kiürült fontos tábla: nem használható', async () => {
    expect((await compare('DROP TABLE saved_filters')).errors.join()).toMatch(/saved_filters/);
    expect((await compare('TRUNCATE games CASCADE')).errors.join()).toMatch(/games tábla a mentésben üres/);
    expect((await compare('DROP SCHEMA public CASCADE; CREATE SCHEMA public')).ok).toBe(false);
  });
  it('a mentés óta futott adatbázis-frissítés csak megjegyzés', async () => {
    const r = await compare(`DROP TABLE saved_filters; DELETE FROM schema_migrations WHERE version = (SELECT max(version) FROM schema_migrations)`);
    expect(r.ok).toBe(true); expect(r.warnings).toHaveLength(2);
  });
  it('más SESSION_SECRET-tel a titkok nem olvashatók → kiírja', async () => {
    const s = process.env.SESSION_SECRET; process.env.SESSION_SECRET = 'egy-masik-kitalalt-kulcs-000';
    try { expect((await compare()).errors.join()).toMatch(/SESSION_SECRET/); } finally { process.env.SESSION_SECRET = s; }
  });
  it('az éles adatbázis címét felismeri (belső és külső alakban is)', () => {
    expect(sameDatabase('postgres://a:b@dpg-elo-a/desk', 'postgresql://a:b@dpg-elo-a.frankfurt-postgres.render.com:5432/desk')).toBe(true);
    expect(sameDatabase('postgres://a:b@dpg-elo-a/desk', 'postgres://a:b@dpg-proba-a/desk')).toBe(false);
  });
});
