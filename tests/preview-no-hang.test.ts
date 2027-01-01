import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import '../scripts/env';
import { api } from '@/components/api';
import { closePool, pool, q1 } from '@/lib/db';
import { mailProvider, setMailProviderForTests } from '@/lib/mail';
import type { MailProvider } from '@/lib/mail/types';
import { approveAndSend, batchPrepare, preview, PREVIEW_WAIT_MS, resetSendAsCache } from '@/lib/send';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

// Dani 2027-01-01 (képernyőkép, „Ez nem tolt be”): az „OK és küldés” ablak az „Előnézet betöltése…” feliraton maradt
describe('api(): megszakadt vagy néma kérés is válasszal tér vissza', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('megszakadt kapcsolat: nem dob, hibaszöveget ad', async () => {
    vi.stubGlobal('fetch', async () => { throw new TypeError('Load failed'); });
    const r = await api<{ error: string }>('/x');
    expect(r).toMatchObject({ ok: false, status: 0 });
    expect(r.data.error).toContain('próbáld újra');
  });
  it('néma szerver: az időkorlátnál visszajön', async () => {
    vi.stubGlobal('fetch', (_: string, i: RequestInit) => new Promise((_ok, no) => i.signal!.addEventListener('abort', () => no(new Error('abort')))));
    expect(await api('/x', 'GET', undefined, 30)).toMatchObject({ ok: false, status: 0 });
  });
  it('félbeszakadt válasz nem számít üres sikernek', async () => {
    vi.stubGlobal('fetch', async () => ({ ok: true, status: 200, text: async () => { throw new TypeError('terminated'); } }));
    expect(await api('/x')).toMatchObject({ ok: false, status: 0 });
  });
  it('rendes és hibás válasznál a szerver üzenete marad', async () => {
    vi.stubGlobal('fetch', async () => new Response('{"error":"Nincs ilyen."}', { status: 404 }));
    expect(await api('/x')).toEqual({ ok: false, status: 404, data: { error: 'Nincs ilyen.' } });
  });
});

describe('az előnézet nem vár a Google-re, a küldés igen', () => {
  let d: { id: string; version: number; last: string }, userId = '';
  const withSendAs = (canSendAs: () => Promise<boolean>, send = vi.fn()) => {
    const real = mailProvider();
    setMailProviderForTests(new Proxy(real, { get: (t, p) => (p === 'canSendAs' ? canSendAs : p === 'send' ? send : Reflect.get(t, p)) }) as MailProvider);
    return send;
  };
  beforeAll(async () => {
    await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;'); await migrate(false); await seed(false);
    d = (await q1<typeof d>(`SELECT d.id, d.version, t.last_message_id AS last FROM drafts d JOIN mail_threads t ON t.id = d.thread_id WHERE d.status = 'aktiv' AND t.subject ILIKE '%Rustwood%'`))!;
    userId = (await q1<{ id: string }>(`SELECT id FROM users WHERE role = 'admin' LIMIT 1`))!.id;
  });
  beforeEach(() => resetSendAsCache());
  afterEach(() => { setMailProviderForTests(undefined); resetSendAsCache(); });
  afterAll(closePool);

  it('néma Google: az előnézet időben megjön, a szöveggel és a címzettel', async () => {
    withSendAs(() => new Promise(() => {}));
    const t = Date.now(), p = (await preview(d.id, { quick: true }))!;
    expect(Date.now() - t).toBeLessThan(PREVIEW_WAIT_MS + 1500);
    expect(p.to.length).toBeGreaterThan(0); expect(p.body).toBeTruthy();
  });
  it('a köteg egyszer vár, nem levelenként', async () => {
    const call = vi.fn(() => new Promise<boolean>(() => {})); withSendAs(call);
    const t = Date.now(); expect(await batchPrepare([d.id, d.id, d.id])).toHaveLength(3);
    expect(call).toHaveBeenCalledTimes(1); expect(Date.now() - t).toBeLessThan(PREVIEW_WAIT_MS + 1500);
  });
  it('a küldés továbbra is kivárja az ellenőrzést, és jogosultság nélkül nem küld', async () => {
    const send = withSendAs(() => new Promise((ok) => setTimeout(() => ok(false), PREVIEW_WAIT_MS + 300)));
    const r = await approveAndSend({ userId, draftId: d.id, version: d.version, expectedLastMessageId: d.last, idempotencyKey: 'elonezet-teszt-1', mode: 'egyedi' });
    expect(r).toMatchObject({ ok: false, status: 'elutasitva', code: 'CONFIG' }); expect(send).not.toHaveBeenCalled();
  });
  it('egy pillanatnyi nemleges válasz nem marad meg', async () => {
    withSendAs(async () => false); expect((await preview(d.id))!.problems.length).toBeGreaterThan(0);
    withSendAs(async () => true); expect((await preview(d.id))!.problems).toEqual([]);
  });
});
