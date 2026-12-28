import { describe, expect, it } from 'vitest';
import { draftOf, dropForm, keepForm, keptForm } from '@/lib/qa-draft-util';

describe('teszt-űrlap piszkozata (Dani 2026-12-28)', () => {
  it('az üres és a hibás szám kimarad, a többi mentődik', () => {
    expect(draftOf({ s_gameplay: '0', s_vr: '', playtimeMin: '4.5', overall: 'Jó', bugs: '', critical: false })).toEqual({ s_gameplay: 0, overall: 'Jó', critical: false });
  });
  it('a memóriában tartott űrlap csak addig érvényes, amíg a szerver ugyanazt a régi piszkozatot adja', () => {
    keepForm('a', { overall: 'új' }, { overall: 'régi' });
    expect(keptForm('a', { overall: 'régi' })).toEqual({ overall: 'új' });
    expect(keptForm('a', { overall: 'frissebb' })).toBeNull();
    expect(keptForm('b', null)).toBeNull();
    dropForm('a'); expect(keptForm('a', { overall: 'régi' })).toBeNull();
  });
});
