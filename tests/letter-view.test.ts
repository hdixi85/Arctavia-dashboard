import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import '../scripts/env';
import { readFileSync } from 'node:fs';
import { isDraftField, RESUME_MIN, shouldGoHome } from '@/components/ResumeHome';
import { closePool, pool } from '@/lib/db';
import { splitQuoted } from '@/lib/quoted';
import { activeTopicCount, activeTopics } from '@/lib/topics';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/** Dani 2026-12-30: „a leveleket nehéz megnyitni, az összefoglalás átláthatatlan, lassan tölt be az app, és nem a Mával kezdődik”. */
beforeAll(async () => { await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;'); await migrate(false); await seed(false); }, 30000);
afterAll(closePool);

describe('levél: az idézett rész összecsukva', () => {
  it('a korábbi levelezés külön; semmi nem vész el', () => {
    const r = splitQuoted('Hi,\n\nThe price is 19.99.\n\nTheo\n\nOn Tue, Dec 29, 2026 at 8:14 PM <info@arctavia.games> wrote:\n\n> Hi Theo,\n> thanks');
    expect(r.fresh).toBe('Hi,\n\nThe price is 19.99.\n\nTheo'); expect(r.quoted).toContain('> Hi Theo,');
    expect(splitQuoted('Szia,\nmehet.\n\n2026. dec. 18. dátummal, 16:06 időpontban Valaki <a@x.example> írta:\n\nRégi levél').quoted).toContain('Régi levél');
    expect(splitQuoted('Yes.\n\nOn Tue, Dec 29, 2026 at 8:14 PM Some Longer Name\n<info@arctavia.games> wrote:\n> Hi').fresh).toBe('Yes.');
  });
  it('idézet alá írt válasz, sima és továbbított levél egyben marad', () => {
    for (const t of ['> What is the price?\n19.99 USD\n> And the date?\nMarch', 'On Monday we wrote a new build.\nBest', 'Továbbított levél kezdete:\nFeladó: a@x.example\n\nSzöveg', '> csak idézet'])
      expect(splitQuoted(t)).toEqual({ fresh: t, quoted: '' });
  });
});

describe('az app a Mán nyílik', () => {
  const b = { hiddenMs: RESUME_MIN * 60_000, path: '/levelek/x', home: '/ma', typed: false, standalone: true };
  it('hosszabb szünet után igen; rövid szünet, elkezdett szöveg vagy böngészőlap esetén marad', () => {
    expect(shouldGoHome(b)).toBe(true);
    expect([shouldGoHome({ ...b, hiddenMs: 60_000 }), shouldGoHome({ ...b, typed: true }), shouldGoHome({ ...b, standalone: false }), shouldGoHome({ ...b, path: '/ma' })]).toEqual([false, false, false, false]);
  });
  // Dani 2027-01-01: „nem a mával kezdődik, hanem a levelekkel”
  it('a Levelek keresője és a már elküldött (üres) szöveg nem tartja ott az appot, az elkezdett válasz igen', () => {
    const f = { isConnected: true, tagName: 'INPUT', type: 'text', name: '', value: 'kitalált szó' };
    expect([isDraftField({ ...f, tagName: 'TEXTAREA', type: 'textarea' }), isDraftField(f)]).toEqual([true, true]);
    expect([isDraftField({ ...f, name: 'q' }), isDraftField({ ...f, type: 'search' }), isDraftField({ ...f, value: ' ' }), isDraftField({ ...f, isConnected: false }), isDraftField({ ...f, tagName: 'SELECT' })]).toEqual([false, false, false, false, false]);
  });
});

it('a „Folyamatban” darabszáma a teljes lista nélkül is ugyanaz', async () => {
  expect(await activeTopicCount()).toBe((await activeTopics()).length);
});
it('a levélkártya linkjét nem szabad pozicionálni (különben csak a szövege koppintható)', () => {
  expect(readFileSync('src/app/globals.css', 'utf8')).not.toMatch(/\.pitch a\s*[,{]/);
});
