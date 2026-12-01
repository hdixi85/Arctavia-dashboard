import { describe, expect, it } from 'vitest';
import { fillPlaceholders, formatDate, isDatePlaceholder } from '@/components/PlaceholderFill';

describe('kitöltendő részek a válaszban', () => {
  it('a kitöltött helyek minden előfordulása cserélődik, az üresek maradnak', () => {
    const b = 'Díj: [díj]. Határidő: [dátum]. Ismét: [díj]. [döntés]';
    expect(fillPlaceholders(b, { '[díj]': ' 2 500 EUR ', '[döntés]': '' })).toBe('Díj: 2 500 EUR. Határidő: [dátum]. Ismét: 2 500 EUR. [döntés]');
  });
  it('dátum a levél nyelvén', () => {
    expect(formatDate('2026-12-05', 'hu')).toBe('2026. december 5.');
    expect(formatDate('2026-12-05', 'en')).toBe('5 December 2026');
  });
  it('melyik helyhez kell naptár', () => {
    expect(isDatePlaceholder('[dátum]')).toBe(true);
    expect(isDatePlaceholder('[date]')).toBe(true);
    expect(isDatePlaceholder('[határidő]')).toBe(true);
    expect(isDatePlaceholder('[díj]')).toBe(false);
    expect(isDatePlaceholder('[update details]')).toBe(false);
    expect(isDatePlaceholder('[number of days]')).toBe(false);
  });
});

import { skipPlaceholder } from '@/components/PlaceholderFill';
describe('kihagyás', () => {
  it('a kitöltendőt tartalmazó mondat (vagy sor) kikerül, a többi marad', () => {
    const b = 'Hi Sam,\n\nThank you for your message. [add your answer to their question here]\n\nWe will get back to you by [date]. Thanks again!\n\nBest regards,\nThe Arctavia Team';
    let out = skipPlaceholder(b, '[add your answer to their question here]');
    out = skipPlaceholder(out, '[date]');
    expect(out).toBe('Hi Sam,\n\nThank you for your message.\n\nThanks again!\n\nBest regards,\nThe Arctavia Team');
    expect(/\[[^\]\n]{2,}\]/.test(out)).toBe(false);
  });
});
