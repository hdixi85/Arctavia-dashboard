import { describe, expect, it } from 'vitest';
import { withoutMail } from '@/lib/projects';
import { gameWithoutMail } from '@/lib/games';

// 2026-12-17, kódátnézés: „Leveleket csak Admin és Csapattag lát” – a Közreműködő / Olvasó a játék- és projektoldalon sem láthat levéltartalmat.
describe('levél-jog nélküli nézet', () => {
  it('projekt: a levelek és a levélből készült bejegyzések eltűnnek, a kézi bejegyzés marad', () => {
    const p = {
      id: 'p1', threads: [{ id: 't1', subject: 'Titkos tárgy' }],
      events: [
        { kind: 'level', text: 'Levélből létrehozva: „Titkos tárgy”', data: { threadId: 't1' } },
        { kind: 'allapot', text: 'AI-követés: ⚠ romló deal\nIdézet: „we signed elsewhere”', data: { quote: 'x' } },
        { kind: 'allapot', text: 'Claude-ellenőrzés', data: { auto: true } },
        { kind: 'jegyzet', text: 'Kézi jegyzet', data: {} },
        { kind: 'allapot', text: 'Állapot: Aktív', data: { changed: ['status'] } },
      ],
    };
    const v = withoutMail(p);
    expect(v.threads).toEqual([]);
    expect(v.events.map((e) => e.text)).toEqual(['Kézi jegyzet', 'Állapot: Aktív']);
    expect(p.threads).toHaveLength(1);   // az eredeti adat nem változik
  });
  it('játék: levélrészlet, belső visszajelzés, AI-indok, levélből idézett adat, kapcsolat és szakasz-idézet eltűnik', () => {
    const d = {
      threads: [{ id: 't1' }],
      events: ['email', 'belso', 'ai', 'kezi', 'store', 'scout', 'csv', 'osszevonas', 'valtozas'].map((s) => ({ source_type: s, text: s })),
      facts: ['email', 'ai', 'store', 'kezi', 'csv'].map((s) => ({ source_type: s })),
      contacts: [{ email: 'dev@example.com' }],
      game: { name: 'X', stage_quote: '„we will send the build next week”' },
    };
    const v = gameWithoutMail(d);
    expect(v.threads).toEqual([]);
    expect(v.events.map((e) => e.source_type)).toEqual(['kezi', 'store', 'scout', 'csv', 'osszevonas', 'valtozas']);
    expect(v.facts.map((f) => f.source_type)).toEqual(['store', 'kezi', 'csv']);
    expect(v.contacts).toEqual([]);
    expect(v.game).toEqual({ name: 'X', stage_quote: '' });
  });
});
