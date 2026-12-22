'use client';
/**
 * Valódi rezgés iPhone-on, iOS 26.5-től (Dani 2026-12-21: „Igen, próbáld meg”; 2026-12-22, a próba után: „Rezgés így működik,
 * mehet a többi gombra is … húzásnál nem rezeg, pedig az is jó lenne”).
 * Az iOS 26.5 óta a Safari csak akkor rezget, ha az ujj ténylegesen egy rendszer-kapcsolóra vagy annak feliratára koppint.
 * Ezért a gombokra egy átlátszó <label> kerül, benne egy rejtett kapcsolóval: a koppintás átbillenti a kapcsolót (→ rezgés),
 * a gomb pedig egy továbbított kattintást kap. Az ötlet a @mxerf/tappt (MIT) `attach()` megoldásáé; ez saját változat.
 * Húzás (alsó menü): ott a kapcsoló maga fedi a fület. A WebKit (CheckboxSwitch.cpp) az ujj alatt tartott kapcsolót 200 ms után
 * követi, és minden átbillenésnél rezget – fülváltáskor a láthatatlan kapcsolót az ujj másik oldalára toljuk, ettől átbillen.
 * A rezgés erőssége nem állítható: a kapcsoló rendszer-rezgése egyféle.
 * Csak iOS-en és csak ott fut, ahol a böngésző ismeri a kapcsolót; máshol nem változtat semmin.
 * Próbához (pl. teszthez) kényszeríthető: localStorage „arctavia.hapticOverlay” = „force”.
 */
import { hapticEnabled, isIOS, HAPTIC_CHANGED } from './haptic';

/** Minden gomb és gombként viselkedő link; a <label class="toggle"> a mi BE / KI kapcsolónk. */
export const HAPTIC_TARGETS = [
  'button', 'summary', '.tabbar a', '.toptabs a', '.appmenu a', 'label.toggle',
  'a.btn', 'a.cta', 'a.pbtn', 'a.tbtn', 'a.chip', 'a.chip2', 'a.iconbtn', 'a.kpi', 'a.card', 'a.dlink',
].join(', ');

/** Ezekre nem kerül réteg: a Hang oldal gombjai hangot / mikrofont nyitnak, ahhoz az iPhone közvetlen koppintást vár. */
const SKIP = '[data-haptic-ignore]';
const voiceButton = (el: Element) => location.pathname.startsWith('/hang') && !!el.closest('[data-testid^=voice-]');
/** Ha az elemben másik kattintható van, a réteg eltakarná azt. */
const INTERACTIVE = 'a, button, input, select, textarea, label, video, audio, iframe, [contenteditable], [role=button]';

/** A TabBar ezt küldi, amikor húzás közben fület vált. */
export const TAB_TICK = 'arctavia:tabtick';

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

/** Rejtett (vagy a fület lefedő) rendszer-kapcsoló; az eseményei nem jutnak ki. */
function makeSwitch(cover: boolean): HTMLInputElement {
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.setAttribute('switch', '');
  input.setAttribute('aria-hidden', 'true');
  input.setAttribute('data-haptic-switch', '');
  input.tabIndex = -1;
  input.style.cssText = cover
    ? 'position:absolute;inset:0;width:100%;height:100%;min-width:0;min-height:0;margin:0;opacity:0;z-index:3;cursor:inherit;touch-action:manipulation;-webkit-tap-highlight-color:transparent;'
    : 'position:absolute;width:1px;height:1px;margin:0;opacity:0;pointer-events:none;';
  for (const t of ['click', 'input', 'change']) input.addEventListener(t, stop);
  return input;
}

const isOff = (el: HTMLElement) => (el as HTMLButtonElement).disabled || el.getAttribute('aria-disabled') === 'true'
  || !!el.querySelector('input:not([data-haptic-switch]):disabled');

/** A gomb / link a saját kattintását kapja (a koordinátákkal együtt). */
function forward(el: HTMLElement, e: MouseEvent) {
  if (el.matches('label.toggle')) { el.querySelector<HTMLInputElement>('input:not([data-haptic-switch])')?.click(); return; }
  el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: e.clientX, clientY: e.clientY, screenX: e.screenX, screenY: e.screenY, view: window }));
}

/** Egy elemre teszi az átlátszó kapcsoló-réteget. */
export function attachOverlay(el: HTMLElement) {
  if (getComputedStyle(el).position === 'static') el.style.position = 'relative';
  el.setAttribute('data-haptic-attached', '');

  const label = document.createElement('label');
  label.setAttribute(MARK, '');
  label.setAttribute('aria-hidden', 'true');
  label.setAttribute('data-haptic-ignore', '');
  label.style.cssText = 'position:absolute;inset:0;z-index:3;display:block;margin:0;padding:0;border-radius:inherit;background:transparent;cursor:inherit;touch-action:manipulation;-webkit-tap-highlight-color:transparent;';
  const tab = !!el.closest('.tabbar');
  const input = makeSwitch(tab);
  if (tab) {
    // a kattintás a kapcsolóra vagy a feliratra is érkezhet – a továbbítás csak a kapcsoló kattintásából indul (egyszer)
    label.style.touchAction = input.style.touchAction = 'pan-y';
    label.addEventListener('click', stop);
    const slid = trackDrag(el.closest('.tabbar')!, input);
    input.addEventListener('click', (e) => { if (slid()) e.preventDefault(); else forward(el, e); });
  } else {
    label.addEventListener('click', (e) => {
      if (e.target !== label) return;
      e.stopPropagation();
      if (isOff(el)) { e.preventDefault(); return; }   // tiltott gomb: nem rezeg, nem fut
      forward(el, e);
    });
  }
  label.appendChild(input);
  el.appendChild(label);
}

/** Húzás közbeni rezgés: a kapcsolót úgy toljuk, hogy az ujj mindig a gomb felőli oldalán legyen, fülváltáskor a másikon. */
function trackDrag(bar: Element, input: HTMLInputElement): () => boolean {
  let id: number | null = null, tracking = false, thumbLeft = true, tick = false, timer = 0, y0 = 0, slid = false;
  const onTick = () => { tick = true; };
  const place = (x: number) => {
    input.style.transform = '';
    const r = input.getBoundingClientRect();
    const at = thumbLeft ? -2 * r.width : 3 * r.width;      // az ujj helye a kapcsoló bal széléhez képest
    input.style.transform = `translateX(${x - r.left - at}px)`;
    input.getBoundingClientRect();                          // a böngésző még ebben az eseményben számoljon az új hellyel
  };
  const end = () => {
    id = null; tracking = false; tick = false; clearTimeout(timer);
    input.style.transform = '';
    bar.removeEventListener(TAB_TICK, onTick);
  };
  input.addEventListener('touchstart', (e) => {
    if (id !== null || e.targetTouches.length !== 1) return;
    id = e.targetTouches[0].identifier;
    tick = false; slid = false; y0 = e.targetTouches[0].clientY;
    bar.addEventListener(TAB_TICK, onTick);
    timer = window.setTimeout(() => { tracking = true; thumbLeft = !input.checked; }, 201);   // a WebKit 200 ms után kezdi követni
  }, { passive: true });
  input.addEventListener('touchmove', (e) => {
    const t = [...e.changedTouches].find((c) => c.identifier === id);
    if (t && Math.abs(t.clientY - y0) > 40) slid = true;    // lecsúszott a sávról: ez már nem koppintás
    if (!t || !tracking) return;                            // gyors húzásnál a váltás rezgése a követés kezdetéig vár
    if (tick) { tick = false; thumbLeft = !thumbLeft; }
    place(t.clientX);
  }, { passive: true });
  input.addEventListener('touchend', end);
  // megszakított érintés (pl. görgetés lett belőle): a WebKit ilyenkor is kattinthat, azt nem továbbítjuk
  input.addEventListener('touchcancel', () => { slid = true; end(); });
  return () => slid;
}

/** React már átvette-e az elemet (előtte tilos hozzányúlni, különben eltérne a szerver HTML-jétől). */
const hydrated = (el: Element) => Object.keys(el).some((k) => k.startsWith('__reactFiber$'));

/** Bekötés most és minden DOM-változás után (új oldal, újrarajzolt kártya). Visszaadja a leállító függvényt. */
export function startHapticOverlays(): () => void {
  if (!overlaySupported()) return () => {};
  let raf = 0, retry = 0;
  const scan = () => {
    raf = 0;
    let waiting = false;
    const add: HTMLElement[] = [];
    document.querySelectorAll<HTMLElement>(HAPTIC_TARGETS).forEach((el) => {
      if (el.querySelector(`:scope > [${MARK}]`) || el.closest(SKIP) || voiceButton(el)) return;
      if (!hydrated(el)) { waiting = true; return; }
      const inner = el.querySelectorAll(INTERACTIVE).length;
      if (el.matches('label.toggle') ? inner !== 1 : inner > 0) return;
      const d = getComputedStyle(el).display;
      if (d === 'inline' || d === 'contents') return;       // szövegközi link: a réteg nem fedné jól
      add.push(el);
    });
    add.forEach(attachOverlay);
    clearTimeout(retry);
    if (waiting) retry = window.setTimeout(scan, 400);
  };
  // kikapcsolt rezgésnél a rétegek eltűnnek (globals.css), a gombok közvetlenül kapják a koppintást
  const sync = () => document.documentElement.toggleAttribute('data-haptic-off', !hapticEnabled());
  const obs = new MutationObserver(() => { if (!raf) raf = requestAnimationFrame(scan); });
  sync(); scan();
  window.addEventListener(HAPTIC_CHANGED, sync);
  obs.observe(document.body, { childList: true, subtree: true });
  return () => { obs.disconnect(); clearTimeout(retry); window.removeEventListener(HAPTIC_CHANGED, sync); if (raf) cancelAnimationFrame(raf); };
}
