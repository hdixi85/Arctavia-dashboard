'use client';
import { MISS_EVENT } from '@/lib/ux-recorder';
import { flash } from './Flash';
import { Icon } from './Icon';

/** „Nem ezt akartam” (Dani 2026-12-29): egy koppintás, és az utolsó lépések bekerülnek a használhatósági listába. A fejlécben ikon, az „A” menüben felirattal. */
export function UxMiss({ row = false, onDone }: { row?: boolean; onDone?: () => void }) {
  const go = () => { window.dispatchEvent(new Event(MISS_EVENT)); onDone?.(); flash('Feljegyeztem, hogy nem ezt akartad. Az utolsó lépéseid bekerültek a listába.'); };
  if (row) return <button type="button" className="uxmiss" onClick={go} data-testid="ux-miss"><span><Icon name="miss" size={18} /> Nem ezt akartam</span><small>nem oda jutottál, ahova szerettél volna</small></button>;
  return <button type="button" className="iconbtn uxmiss" aria-label="Nem ezt akartam" title="Nem ezt akartam" onClick={go} data-testid="ux-miss"><Icon name="miss" /></button>;
}
