import { describe, it, expect } from 'vitest';
import { PRICE } from '../src/lib/outreach';

// 2026-12-18: a „ft\b” a „left / soft / Minecraft” szavakat is árnak vette
describe('megkereső levél: árfelismerés', () => {
  it('a hétköznapi szavak nem árak', () => {
    for (const s of ['There is one level left', 'soft launch next month', 'like Minecraft with VR', 'players across Europe', 'shuffle mode']) expect(PRICE.test(s), s).toBe(false);
  });
  it('a valódi összeg ár', () => {
    for (const s of ['We can offer $500', '300 EUR per video', '50 000 Ft', '50000ft', '20 HUF', 'fee: 200', '5k for a video', '100 ezer']) expect(PRICE.test(s), s).toBe(true);
  });
});
