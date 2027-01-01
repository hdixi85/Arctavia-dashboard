import { afterEach, describe, expect, it } from 'vitest';
import { setMailProviderForTests } from '@/lib/mail';
import { quickMailStatus } from '@/lib/mail/quick-status';
import type { MailProvider } from '@/lib/mail/types';

// 2027-01-01 (Dani: „a beallitasok gyorsan mukodik e”): a Beállítások oldal – rajta a Vészleállítással – nem várhat fél percig a Google-re
const fake = (status: () => Promise<unknown>) => ({ name: 'gmail', status, canSendAs: async () => true }) as unknown as MailProvider;
afterEach(() => setMailProviderForTests(undefined));

describe('quickMailStatus', () => {
  it('ha a szolgáltató nem válaszol, időben visszajön, és nem állít sem jót, sem rosszat', async () => {
    setMailProviderForTests(fake(() => new Promise(() => {})));
    const t = Date.now();
    const r = await quickMailStatus(true, 60);
    expect(Date.now() - t).toBeLessThan(1500);
    expect(r.slow).toBe(true);
    expect(r.status.detail).toContain('nem tudtam ellenőrizni');
    expect(r.problems.map((p) => p.code)).toEqual(['MAIL_SLOW']);   // üres lista = „A küldés engedélyezett” felirat lenne
  });
  it('a késve érkező hiba nem dönti el az oldalt', async () => {
    setMailProviderForTests(fake(() => new Promise((_, no) => setTimeout(() => no(new Error('késő hiba')), 80))));
    expect((await quickMailStatus(false, 20)).slow).toBe(true);
    await new Promise((ok) => setTimeout(ok, 120));                  // kezeletlen elutasításnál a teszt elbukna
  });
  it('rendes válasznál a valódi állapotot adja, hibásnál is', async () => {
    setMailProviderForTests(fake(async () => ({ provider: 'gmail', connected: true, account: 'info@arctavia.games', detail: 'él' })));
    expect(await quickMailStatus(false, 1000)).toMatchObject({ slow: false, status: { connected: true }, problems: [] });
    setMailProviderForTests(fake(async () => ({ provider: 'gmail', connected: false, account: null, detail: 'OAuth hiba' })));
    const bad = await quickMailStatus(true, 2000);
    expect(bad).toMatchObject({ slow: false, status: { connected: false } });
    expect(bad.problems.map((p) => p.code)).toContain('MAIL_NOT_CONNECTED');
  });
});
