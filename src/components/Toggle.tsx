/**
 * Egységes be/ki kapcsoló és állapotjel (Dani 2026-12-21: „ami funkciót ki-be lehet kapcsolni, az mindenhol ugyanúgy
 * nézzen ki … a kikapcs piros, a bekapcs zöld … legyen jelezve mi fut, mi nem, vagy mi fut hibára”).
 *
 * <Toggle> egy valódi jelölőnégyzet kapcsolónak formázva (így a billentyűzet, a képernyőolvasó és a tesztek is ugyanúgy
 * kezelik), mellette a felirat és a BE / KI szöveg. <Status> a futási állapot: Fut (zöld) · Ki (piros) · Hiba (narancs) · Vár (szürke).
 * Csak megjelenítés: a kapcsoló ugyanazt a meglévő műveletet hívja (onChange), a jogosultságot a szerver ellenőrzi.
 */
import type { ReactNode } from 'react';

export function Toggle({ on, onChange, label, note, disabled, busy, testid, rowTestid, adminOnly, onText = 'BE', offText = 'KI' }: {
  on: boolean; onChange?: (next: boolean) => void; label: ReactNode; note?: ReactNode; disabled?: boolean; busy?: boolean;
  testid?: string; rowTestid?: string; adminOnly?: boolean; onText?: string; offText?: string;
}) {
  return (
    <label className={`toggle${on ? ' is-on' : ' is-off'}${disabled ? ' is-disabled' : ''}`} data-testid={rowTestid}>
      <span className="toggle-text">
        <span className="toggle-label">{label}</span>
        {note && <span className="toggle-note">{note}</span>}
        {disabled && adminOnly && <span className="toggle-note">Csak admin módosíthatja.</span>}
      </span>
      <span className="toggle-ctl">
        <span className="toggle-state" aria-hidden>{on ? onText : offText}</span>
        <input type="checkbox" role="switch" className="switch" checked={on} disabled={disabled || busy} aria-checked={on}
          readOnly={!onChange} onChange={onChange ? (e) => onChange(e.target.checked) : undefined} data-testid={testid} />
      </span>
    </label>
  );
}

export type StatusKind = 'fut' | 'ki' | 'hiba' | 'var';
const STATUS_TEXT: Record<StatusKind, string> = { fut: 'Fut', ki: 'Ki', hiba: 'Hiba', var: 'Vár' };

/** Állapotjel: zöld = fut, piros = ki / leállítva, narancs ⚠ = hibára futott vagy elakadt, szürke = még nincs adat / vár. */
export function Status({ kind, children, testid, title }: { kind: StatusKind; children?: ReactNode; testid?: string; title?: string }) {
  return (
    <span className={`status st-${kind}`} data-testid={testid} data-status={kind} title={title}>
      <span className="st-dot" aria-hidden>{kind === 'hiba' ? '⚠' : ''}</span>{children ?? STATUS_TEXT[kind]}
    </span>
  );
}
