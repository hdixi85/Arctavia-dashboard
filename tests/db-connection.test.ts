import net from 'node:net';
import { afterEach, expect, it } from 'vitest';
import '../scripts/env';
import { makePool } from '@/lib/db';

// Dani 2026-12-28: „van egy háttérfolyamat gond” – megszakadó / befagyó adatbázis-kapcsolat egy közbeiktatott átjáróval
let done: (() => Promise<void>) | null = null;
afterEach(async () => { await done?.(); done = null; });

async function gateway(queryMs = 700) {
  const real = new URL(process.env.TEST_DATABASE_URL!);
  const st = { frozen: new Set<net.Socket>(), socks: new Set<net.Socket>() };
  const srv = net.createServer((c) => {
    const u = net.connect(Number(real.port || 5432), real.hostname);
    st.socks.add(c);
    c.on('data', (d) => { if (!st.frozen.has(c)) u.write(d); }); u.on('data', (d) => { if (!st.frozen.has(c)) c.write(d); });
    const end = () => { st.socks.delete(c); c.destroy(); u.destroy(); };
    for (const s of [c, u]) { s.on('error', end); s.on('close', end); }
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const url = new URL(real); url.hostname = '127.0.0.1'; url.port = String((srv.address() as net.AddressInfo).port);
  const p = makePool(url.toString(), { queryMs, connectMs: 2000 });
  done = async () => { for (const s of st.socks) s.destroy(); await p.end().catch(() => {}); srv.close(); };
  return { p, freeze: () => st.socks.forEach((s) => st.frozen.add(s)), cut: () => st.socks.forEach((s) => s.resetAndDestroy()) };
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

it('a megszakadt tétlen kapcsolat nem állítja le a folyamatot, a következő lekérdezés új kapcsolaton megy', async () => {
  const { p, cut } = await gateway();
  await p.query('SELECT 1');
  cut(); await wait(100);
  expect((await p.query('SELECT 2 AS x')).rows[0].x).toBe(2);
});
it('a kiadott (hosszan tartott) kapcsolat megszakadása sem állítja le a folyamatot', async () => {
  const { p, cut } = await gateway();
  const c = await p.connect();
  cut(); await wait(100);
  await expect(c.query('SELECT 1')).rejects.toThrow();
  c.release(true);
  expect((await p.query('SELECT 2 AS x')).rows[0].x).toBe(2);
});
it('a befagyott kapcsolat nem várakoztat örökké: időtúllépés, utána új kapcsolat', async () => {
  const { p, freeze } = await gateway();
  await p.query('SELECT 1');
  freeze();
  await expect(p.query('SELECT 1')).rejects.toThrow(/timeout/i);
  expect((await p.query('SELECT 2 AS x')).rows[0].x).toBe(2);
});
it('a JIT minden új kapcsolaton ki van kapcsolva (Dani 2027-01-01: lassú betöltés), és az első lekérdezés sem előzi meg', async () => {
  const { p, cut } = await gateway();
  expect((await p.query('SHOW jit')).rows[0].jit).toBe('off');
  cut(); await wait(100);
  expect((await p.query('SHOW jit')).rows[0].jit).toBe('off');
});
