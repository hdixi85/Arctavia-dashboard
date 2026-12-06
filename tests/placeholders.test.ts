import { describe, it, expect } from 'vitest';
import { placeholders } from '../src/lib/inbox';
describe('placeholders', () => {
  it('valódi helykitöltők', () => {
    for (const x of ['[ide írd a választ a kérdésére]', '[add your answer to their question here]', '[összeg]', '[amount]', '[százalék]', '[percentage]', '[dátum]', '[Name]', '[XX]', '[TBD]', '[a kiadó neve]', '[your studio contact person]'])
      expect(placeholders(`Hi, ${x} ok`), x).toEqual([x]);
  });
  it('nem helykitöltő: tárgycímke, rövid jelölés', () => {
    for (const x of ['Re: [Pitch] Lantern Drift', '[EXTERNAL] hello', '[Steam]', '[1]', '[PC VR]', '[Meta Quest]'])
      expect(placeholders(x), x).toEqual([]);
  });
});
