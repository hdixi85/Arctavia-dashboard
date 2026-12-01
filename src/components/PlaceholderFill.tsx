'use client';
import { useState } from 'react';

const HU_MONTHS = ['január', 'február', 'március', 'április', 'május', 'június', 'július', 'augusztus', 'szeptember', 'október', 'november', 'december'];
const EN_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** Dátum-jellegű helyőrző (pl. [dátum], [határidő], [date], [deadline]) – ezekhez naptár jelenik meg. */
export const isDatePlaceholder = (p: string) => /d[aá]tum|\bdate\b|hat[aá]rid|deadline|\bnap\b|\bday\b/i.test(p);

/** A naptárból választott dátum a levél nyelvén: magyarul „2026. december 5.”, angolul „5 December 2026”. */
export function formatDate(iso: string, lang: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return iso;
  const [y, mo, d] = [Number(m[1]), Number(m[2]) - 1, Number(m[3])];
  return lang === 'hu' ? `${y}. ${HU_MONTHS[mo]} ${d}.` : `${d} ${EN_MONTHS[mo]} ${y}`;
}

/** A kitöltött helyőrzők beírása a szövegbe (minden előfordulásukba); az üresen hagyottak maradnak. */
export function fillPlaceholders(body: string, values: Record<string, string>): string {
  let out = body;
  for (const [ph, v] of Object.entries(values)) if (v.trim()) out = out.split(ph).join(v.trim());
  return out;
}

/**
 * Kitöltő a válasz szövegében maradt [díj], [dátum], [döntés] stb. helyekhez: mindegyikhez külön mező,
 * dátumnál naptár; a „Beírás a levélbe” egyszerre cseréli ki az összeset, a szöveg utána is szerkeszthető.
 */
export function PlaceholderFill({ placeholders, lang, onApply }: { placeholders: string[]; lang: string; onApply: (values: Record<string, string>) => void }) {
  const uniq = [...new Set(placeholders)];
  const [vals, setVals] = useState<Record<string, string>>({});
  if (!uniq.length) return null;
  const filled = uniq.filter((p) => (vals[p] ?? '').trim()).length;
  const apply = () => {
    const out: Record<string, string> = {};
    for (const p of uniq) { const v = vals[p] ?? ''; if (v.trim()) out[p] = isDatePlaceholder(p) && /^\d{4}-\d{2}-\d{2}$/.test(v) ? formatDate(v, lang) : v; }
    onApply(out);
    setVals({});
  };
  return (
    <div className="card stack" style={{ borderColor: 'var(--warn, #D98E04)' }} data-testid="ph-fill">
      <div className="bold small">Kitöltendő ({uniq.length})</div>
      {uniq.map((p) => (
        <div key={p} className="field">
          <label className="small">{p.slice(1, -1)}</label>
          {!isDatePlaceholder(p) && p.length > 26 ? (
            // hosszabb tartalmi rész (pl. „ide írd a konkrét választ”) – több soros mező
            <textarea rows={3} value={vals[p] ?? ''} aria-label={p.slice(1, -1)} data-testid="ph-input" style={{ minHeight: 80 }}
              onChange={(e) => setVals({ ...vals, [p]: e.target.value })} />
          ) : (
            <input type={isDatePlaceholder(p) ? 'date' : 'text'} value={vals[p] ?? ''} aria-label={p.slice(1, -1)} data-testid="ph-input"
              onChange={(e) => setVals({ ...vals, [p]: e.target.value })}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); apply(); } }} />
          )}
        </div>
      ))}
      <button className="tbtn" disabled={!filled} onClick={apply} data-testid="ph-apply">Beírás a levélbe{filled ? ` (${filled})` : ''}</button>
      <div className="tiny muted">Ami üresen marad, az a szövegben marad kitöltendőnek. A szöveg utána is szabadon javítható.</div>
    </div>
  );
}
