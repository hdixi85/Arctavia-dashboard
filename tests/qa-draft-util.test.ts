import { describe, expect, it } from 'vitest';
import { dropForm, keepForm, keptForm, patchOf, restorable } from '@/lib/qa-draft-util';

describe('teszt-űrlap piszkozata (Dani 2026-12-28)', () => {
  it('az érvényes mező mentődik, az üres törlődik, a hibásat megnevezi (nem hallgatja el)', () => {
    expect(patchOf({ s_gameplay: '0', s_vr: '', playtimeMin: '4.5', overall: 'Jó', bugs: '', critical: false, device: 'x'.repeat(121) }))
      .toEqual({ set: { s_gameplay: 0, overall: 'Jó', critical: false }, clear: ['s_vr', 'bugs'], bad: ['playtimeMin', 'device'] });
  });
  it('a telefonon őrzött szöveg nem írja felül a szerveren lévő frissebb választ', () => {
    expect(restorable({ t: '2026-12-28T10:00:00Z', f: { overall: 'a', bugs: 'b', device: 'c' } }, { overall: '2026-12-28T11:00:00Z', bugs: '2026-12-28T09:00:00Z' })).toEqual({ bugs: 'b', device: 'c' });
  });
  it('a memóriában tartott űrlap csak addig érvényes, amíg a szerver ugyanazt a régi piszkozatot adja', () => {
    keepForm('a', { overall: 'új' }, { overall: 'régi' });
    expect(keptForm('a', { overall: 'régi' })).toEqual({ overall: 'új' });
    expect(keptForm('a', { overall: 'frissebb' })).toBeNull();
    expect(keptForm('b', null)).toBeNull();
    dropForm('a'); expect(keptForm('a', { overall: 'régi' })).toBeNull();
  });
});
