'use client';
/**
 * Rezgő visszajelzés (Dani 2026-12-21: „haptic feedback legyen, amikor valami akció történik”).
 * - Android / Chrome: navigator.vibrate (rövid, 10 ms).
 * - iPhone (Safari, iOS 18-tól): a Safari nem engedi a vibrate-et; a rendszer-kapcsoló (`<input type="checkbox" switch>`)
 *   átbillentése viszont rendszer-rezgést ad – ezt egy rejtett kapcsolóval váltjuk ki. Régebbi iOS-en egyszerűen nem rezeg.
 * Kikapcsolható készülékenként (Beállítások → Általános); a beállítás a böngészőben marad (localStorage).
 */
const KEY = 'arctavia.haptic';
let label: HTMLLabelElement | null = null;

export function hapticEnabled(): boolean {
  try { return localStorage.getItem(KEY) !== 'off'; } catch { return true; }
}
export function setHapticEnabled(on: boolean) {
  try { localStorage.setItem(KEY, on ? 'on' : 'off'); } catch { /* privát mód */ }
}

function iosSwitch(): HTMLLabelElement | null {
  if (label?.isConnected) return label;
  if (typeof document === 'undefined') return null;
  const l = document.createElement('label');
  l.setAttribute('aria-hidden', 'true');
  l.setAttribute('data-haptic-ignore', '');
  l.style.cssText = 'position:fixed;left:-9999px;top:0;width:1px;height:1px;overflow:hidden;opacity:0;pointer-events:none';
  const i = document.createElement('input');
  i.type = 'checkbox';
  i.setAttribute('switch', '');
  i.tabIndex = -1;
  l.appendChild(i);
  document.body.appendChild(l);
  label = l;
  return l;
}

/** Egy rövid rezgés – csak felhasználói művelet (koppintás, húzás) közben hívd. */
export function haptic() {
  if (typeof window === 'undefined' || !hapticEnabled()) return;
  try {
    if (typeof navigator.vibrate === 'function' && navigator.vibrate(10)) return;
  } catch { /* nem támogatott */ }
  try { iosSwitch()?.click(); } catch { /* nem támogatott */ }
}
