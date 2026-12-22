'use client';
/**
 * Rezgő visszajelzés (Dani 2026-12-21: „haptic feedback legyen, amikor valami akció történik”).
 * FONTOS (2026-12-21, Dani iPhone-ján iOS 27.3-mal nem rezgett): az Apple az iOS 26.5-ben letiltotta a kapcsoló programból kiváltott rezgését
 *   (ios-haptics README: „only works on ios 17.4 to 26.4, as apple patched it in ios 26.5”) – újabb iOS-en a haptic-overlay.ts kapcsoló-rétege rezeg (Dani telefonján igazolva, 2026-12-22).
 * - iPhone / iPad (Safari, iOS 17.4–26.4): a Safari nem rezget a `navigator.vibrate`-tel, ezért iOS-en azt nem is próbáljuk
 *   (Dani 2026-12-21: „nincs haptic jelzés” – ha a böngésző üres vibrate-et ad, az korábban elnyelte a próbát).
 *   Helyette a rendszer-kapcsoló (`<input type="checkbox" switch>`) átbillentése ad rendszer-rezgést: minden koppintásnál új,
 *   rejtett kapcsolót teszünk a <head>-be, rákattintunk, és rögtön eltávolítjuk (az ismert, iOS 18-on működő minta szerint).
 * - Más eszközön (Android / Chrome): navigator.vibrate(10).
 * Kikapcsolható készülékenként (Beállítások → Általános); a beállítás a böngészőben marad (localStorage).
 */
const KEY = 'arctavia.haptic';
/** A beállítás változását jelző esemény (haptic-overlay.ts). */
export const HAPTIC_CHANGED = 'arctavia:haptic';

export function hapticEnabled(): boolean {
  try { return localStorage.getItem(KEY) !== 'off'; } catch { return true; }
}
export function setHapticEnabled(on: boolean) {
  try { localStorage.setItem(KEY, on ? 'on' : 'off'); } catch { /* privát mód */ }
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(HAPTIC_CHANGED));
}

export function isIOS(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

function iosSwitchTick(): boolean {
  const label = document.createElement('label');
  label.setAttribute('aria-hidden', 'true');
  label.setAttribute('data-haptic-ignore', '');
  label.style.display = 'none';
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.setAttribute('switch', '');
  label.appendChild(input);
  document.head.appendChild(label);
  try { label.click(); } finally { label.remove(); }
  return true;
}

export type HapticMethod = 'ki' | 'ios-kapcsolo' | 'vibrate' | 'nincs';

/** Egy rövid rezgés – csak felhasználói művelet (koppintás, húzás) közben hívd. Visszaadja, melyik módot próbálta. */
export function haptic(): HapticMethod {
  if (typeof window === 'undefined') return 'nincs';
  if (!hapticEnabled()) return 'ki';
  try {
    if (isIOS()) return iosSwitchTick() ? 'ios-kapcsolo' : 'nincs';
    if (typeof navigator.vibrate === 'function' && navigator.vibrate(10)) return 'vibrate';
  } catch { /* nem támogatott */ }
  return 'nincs';
}
