import { expect, it } from 'vitest';
import { placeOf } from '@/app/(app)/ma/TodoQueue';

// Dani 2027-01-01: lapozáskor és visszalépéskor ne ugorjon a teendők elejére
it('a Ma teendősora ott folytatódik, ahol tartottál', () => {
  const k = ['a', 'b', 'c', 'd'];
  expect(placeOf(k, null)).toBe(0);
  expect(placeOf(k, { key: 'c', idx: 2 })).toBe(2);
  expect(placeOf(['uj', ...k], { key: 'c', idx: 2 })).toBe(3);        // elé új teendő jött: ugyanaz a teendő marad
  expect(placeOf(['a', 'b', 'd'], { key: 'c', idx: 2 })).toBe(2);     // elkészült: a helyére lépő következő
  expect(placeOf(['a', 'b', 'c'], { key: 'd', idx: 3 })).toBe(0);     // az utolsó készült el: a kihagyottak elölről
  expect(placeOf([], { key: 'a', idx: 0 })).toBe(0);
});
