'use client';
/**
 * Valódi rezgés iPhone-on, iOS 26.5-től (Dani 2026-12-21: „Igen, próbáld meg” – először csak a fő gombokon).
 * Az iOS 26.5 óta a Safari csak akkor rezget, ha az ujj ténylegesen egy rendszer-kapcsolóra vagy annak feliratára koppint
 * (WebKit bug 309082). Ezért a kiválasztott gombokra egy átlátszó <label> kerül, benne egy rejtett kapcsolóval:
 * a koppintás a feliraton át átbillenti a kapcsolót (→ rezgés), a gomb pedig egy továbbított kattintást kap.
 * Az ötlet a @mxerf/tappt (MIT) `attach()` megoldásáé; ez saját, egyszerűsített változat.
 * Csak iOS-en és csak ott fut, ahol a böngésző ismeri a kapcsolót; máshol nem változtat semmin.
 * Próbához (pl. teszthez) kényszeríthető: localStorage „arctavia.hapticOverlay” = „force”.
 */
import { hapticEnabled, isIOS } from './haptic';

/** Az első körben bekötött gombok: Ma / Levelek kártya (Elküldöm, Átírom, Nincs válasz), levélnézet, döntési kártya, alsó menü. */
export const HAPTIC_TARGETS = [
  '[data-testid=ov-ok]', '[data-testid=ov-rewrite]', '[data-testid=ov-noreply]',
  '[data-testid=decision-send]', '[data-testid=decision-edit]', '[data-testid=decision-noreply]',
  '[data-testid=ok-send]', '[data-testid=quick-send]', '[data-testid=quick-edit]',
  '.tabbar a',
].join(', ');

const MARK = 'data-haptic-overlay';

function forced(): boolean {
  try { return localStorage.getItem('arctavia.hapticOverlay') === 'force'; } catch { return false; }
}

export function overlaySupported(): boolean {
  if (typeof document === 'undefined' || typeof HTMLInputElement === 'undefined') return false;
  if (forced()) return true;
  return isIOS() && 'switch' in HTMLInputElement.prototype;
}

const stop = (e: Event) => e.stopPropagation();

/** Egy elemre teszi az átlátszó kapcsoló-réteget (egyszer). */
export function attachOverlay(el: HTMLElement) {
  if (el.querySelector(`:scope > label[${MARK}]`)) return;
  const label = document.createElement('label');
  label.setAttribute(MARK, '');
  label.setAttribute('aria-hidden', 'true');
  label.setAttribute('data-haptic-ignore', '');
  label.style.cssText = 'position:absolute;inset:0;z-index:3;display:block;margin:0;padding:0;border-radius:inherit;background:transparent;cursor:inherit;touch-action:manipulation;-webkit-tap-highlight-color:transparent;';
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.setAttribute('switch', '');
  input.tabIndex = -1;
  input.style.cssText = 'position:absolute;width:1px;height:1px;margin:0;opacity:0;pointer-events:none;';
  // a kapcsoló saját eseményei ne jussanak el a gombig (különben kétszer futna a gomb)
  for (const t of ['click', 'input', 'change']) input.addEventListener(t, stop);
  label.addEventListener('click', (e) => {
    if (e.target !== label) return;
    e.stopPropagation();
    const off = !hapticEnabled() || (el as HTMLButtonElement).disabled || el.getAttribute('aria-disabled') === 'true';
    if (off) e.preventDefault();               // kikapcsolt rezgés / tiltott gomb: a kapcsoló nem billen
    if ((el as HTMLButtonElement).disabled) return;
    // a gomb / link a saját kattintását kapja (a koordinátákkal együtt)
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: e.clientX, clientY: e.clientY, screenX: e.screenX, screenY: e.screenY, view: window }));
  });
  label.appendChild(input);
  if (getComputedStyle(el).position === 'static') el.style.position = 'relative';
  el.setAttribute('data-haptic-attached', '');
  el.appendChild(label);
}

/** Bekötés most és minden DOM-változás után (új oldal, újrarajzolt kártya). Visszaadja a leállító függvényt. */
export function startHapticOverlays(): () => void {
  if (!overlaySupported()) return () => {};
  let raf = 0;
  const scan = () => { raf = 0; document.querySelectorAll<HTMLElement>(HAPTIC_TARGETS).forEach(attachOverlay); };
  const obs = new MutationObserver(() => { if (!raf) raf = requestAnimationFrame(scan); });
  scan();
  obs.observe(document.body, { childList: true, subtree: true });
  return () => { obs.disconnect(); if (raf) cancelAnimationFrame(raf); };
}
