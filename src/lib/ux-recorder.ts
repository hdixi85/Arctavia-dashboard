import { ACT_WORDS, cleanElem, maskPath, textHash, type UxEvent, type UxKind, type UxResult } from './ux-shared';

/**
 * Használat rögzítése a böngészőben (Dani 2026-12-29). Megfigyel, semmit nem változtat: a koppintás után megnézi, mi lett belőle –
 * sikeres / hibás kérés, új oldal, változás a képernyőn, vagy semmi. Beírt szöveget nem olvas; a kérésekből csak a rögzített szólista szavait veszi át.
 * Kötegelve küld (20 mp-enként, 40 lépésnél vagy az oldal elhagyásakor), hogy a kis adatbázist ne terhelje.
 */
const ACTIVE = 'a[href], button, summary, select, input, textarea, label, video, audio, iframe, [role=button], [role=switch], [role=tab]';
const FIELD = 'select, input:not([type=button]):not([type=submit]), textarea, label, video, audio, iframe';
const HAPTIC = '[data-haptic-overlay], [data-haptic-switch], [data-haptic-ignore]';
const URL_ = '/api/ux', BG = /^\/api\/(ux|changes|notifications|voice)(\/|$)/;
const EVERY = 20_000, MAX = 40, KEEP = 200, IDLE = 30 * 60_000, STORE = 'arctavia.ux', WAIT = 'arctavia.ux.wait';
export const MISS_EVENT = 'arctavia:ux-miss';

type Sess = { sid: string; n: number; last: number; pages: string[] };
type Tap = { ev: UxEvent; at: number; done: boolean; changed: boolean; busy: number; blocked: boolean; href: string; link: boolean; field: boolean; timers: ReturnType<typeof setTimeout>[]; idle?: ReturnType<typeof setTimeout> };

const fresh = (): Sess => ({ sid: crypto.randomUUID(), n: 0, last: Date.now(), pages: [] });
function load(): Sess {
  try { const s = JSON.parse(sessionStorage.getItem(STORE) ?? '') as Sess; if (s.sid && Date.now() - s.last < IDLE) return s; } catch { /* nincs vagy hibás */ }
  return fresh();
}

/** A kérés törzséből csak egy ismert műveletszó; minden más (szöveg, cím, név) figyelmen kívül marad. */
export function actOf(body: unknown): string | undefined {
  if (typeof body !== 'string' || body.length > 100_000) return undefined;
  try {
    const b = JSON.parse(body) as Record<string, unknown>;
    if (b.choice === null || b.decision === null) return 'vissza';
    for (const k of ['choice', 'decision', 'action', 'type']) { const v = b[k]; if (typeof v === 'string' && ACT_WORDS.has(v)) return v; }
  } catch { /* nem JSON */ }
  return undefined;
}

/** A gomb azonosítója: a saját data-testid; ha nincs, a legközelebbi dobozé + a felirat ellenőrzőszáma. */
export function elemOf(el: Element): string | undefined {
  const own = el.getAttribute('data-testid');
  if (own) return cleanElem(own) ?? undefined;
  // belső link: hova visz (az oldal mintája) – a felirata lehet partner vagy játék neve, azt nem nézzük
  if (el instanceof HTMLAnchorElement && el.origin === location.origin) return `link:${maskPath(el.pathname + el.search)}`;
  const box = cleanElem(el.closest('[data-testid]')?.getAttribute('data-testid')) ?? '';
  const text = el.getAttribute('aria-label') ?? el.textContent ?? '';
  return cleanElem(text.length <= 60 && text.trim() ? `${box}>${el.tagName.toLowerCase()}#${textHash(text)}` : box) ?? undefined;
}

export function startRecorder(): () => void {
  let s = load(), queue: UxEvent[] = [], timer: ReturnType<typeof setTimeout> | null = null, tap: Tap | null = null, off = false, leaving = false, lastUrl = '', lastPointer = 0;
  const realFetch = window.fetch;
  const save = () => { try { sessionStorage.setItem(STORE, JSON.stringify(s)); } catch { /* privát mód */ } };

  // ami még nem ért oda (vagy oldalváltáskor megszakadt), az a lapon marad, és a következő oldal újraküldi; a szerver az ismétlést eldobja
  let flying: UxEvent[] = [];
  const keep = () => { try { const all = [...flying, ...queue]; if (all.length && !off) sessionStorage.setItem(WAIT, JSON.stringify({ sid: s.sid, ev: all.slice(-KEEP) })); else sessionStorage.removeItem(WAIT); } catch { /* privát mód */ } };
  const post = (sid: string, ev: UxEvent[]) => realFetch(URL_, { method: 'POST', credentials: 'same-origin', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sid, sent: Date.now(), ev }) })
    .then((r) => { if ([202, 401, 403].includes(r.status)) off = true; return r.status < 500; }, () => false);
  const flush = () => {
    if (timer) { clearTimeout(timer); timer = null; }
    if (off || !queue.length) return;
    const ev = queue.slice(0, 100), sid = s.sid; queue = queue.slice(100); flying = [...flying, ...ev];
    void post(sid, ev).then((ok) => {
      if (sid !== s.sid) return;
      flying = flying.filter((x) => !ev.includes(x)); if (!ok) queue = [...ev, ...queue].slice(-KEEP); keep();
    });
  };
  try {
    const w = JSON.parse(sessionStorage.getItem(WAIT) ?? 'null') as { sid: string; ev: UxEvent[] } | null;
    if (w?.ev.length) { if (w.sid === s.sid) { queue = w.ev; timer = setTimeout(flush, 1000); } else { sessionStorage.removeItem(WAIT); void post(w.sid, w.ev.slice(-100)); } }
  } catch { /* hibás adat: eldobjuk */ }
  const push = (ev: UxEvent) => { if (off) return; queue.push(ev); keep(); if (queue.length >= MAX) flush(); else timer ??= setTimeout(flush, EVERY); };
  const make = (k: UxKind, e?: string): UxEvent => {
    if (Date.now() - s.last > IDLE) { settle('gyors'); flush(); s = fresh(); flying = []; queue = []; }
    const full = textHash(location.pathname + location.search);
    let pn = s.pages.indexOf(full); if (pn < 0) { if (s.pages.length < 300) s.pages.push(full); pn = s.pages.length - 1; }
    s.n += 1; s.last = Date.now(); save();
    return { n: s.n, t: s.last, k, p: maskPath(location.pathname + location.search), pn, ...(e ? { e } : {}) };
  };

  /* ── mi lett a koppintásból? ── */
  const settle = (r: UxResult, st?: number) => {
    const t = tap; if (!t || t.done) return;
    t.done = true; t.timers.forEach(clearTimeout); if (t.idle) clearTimeout(t.idle); mo.disconnect();
    // üres helyre koppintás, amelyből semmi nem következik és nem is tartozik hozzá doboz: nem érdekes
    if (!(t.ev.k === 'koppintas' && !t.ev.e)) push({ ...t.ev, r, ...(st ? { s: st } : {}) });
  };
  const moved = (t: Tap) => location.href !== t.href;
  const look = (final: boolean) => {
    const t = tap; if (!t || t.done || t.busy || t.idle) return;   // folyamatban lévő vagy épp sikerült kérés
    if (moved(t)) settle('oldal');
    else if (t.link) { if (final) settle('lassu'); }
    else if (t.changed || t.field) settle('valtozas');
    else if (t.blocked) settle('megse');
    else if (final) settle('semmi');
  };
  /** Hiba: maga a hibaüzenet jelent meg. A most megnyílt oldalban / ablakban eleve benne lévő piros figyelmeztetés nem a gomb hibája. */
  const isError = (n: Node) => n instanceof Element && n.matches('[role=alert], .alert.bad');
  const mo = new MutationObserver((list) => {
    const t = tap; if (!t || t.done) return;
    for (const m of list) {
      const nodes = [...m.addedNodes, ...m.removedNodes];
      if (nodes.length && nodes.every((x) => x instanceof Element && x.matches(HAPTIC))) continue;
      t.changed = true;
      if (!t.link && [...m.addedNodes].some(isError)) { settle('hiba'); return; }
    }
  });

  const onClick = (e: MouseEvent) => {
    const at = e.target as Element | null;
    if (!at?.closest || at.closest(HAPTIC)) return;                 // a rezgő réteg: a gomb rögtön utána a saját kattintását is megkapja
    if (at.closest('[data-testid=ux-miss]')) return;
    const lab = at.closest('label');
    if (lab && lab.querySelector('input, select') && !at.closest('input, select, button, a')) return;   // a felirat után a mező kattintása is jön
    const el = at.closest(ACTIVE), a = el?.closest('a[href]') as HTMLAnchorElement | null;
    if (tap && !tap.done) settle(tap.busy ? 'gyors' : moved(tap) ? 'oldal' : tap.changed || tap.field ? 'valtozas' : Date.now() - tap.at >= 700 ? (tap.link ? 'lassu' : 'semmi') : 'gyors');
    const ev = make(el ? 'gomb' : 'koppintas', elemOf(el ?? at.closest('[data-testid]') ?? at));
    const out = !!a && (a.origin !== location.origin || a.target === '_blank' || a.hasAttribute('download'));
    const link = !!a && !out && a.href !== location.href && a.pathname + a.search !== location.pathname + location.search;
    const t: Tap = tap = { ev, at: Date.now(), done: false, changed: false, busy: 0, blocked: false, href: location.href, link, field: !!el?.matches(FIELD) || (!!a && !link), timers: [] };
    if (out) { settle('kulso'); return; }
    mo.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['class', 'open', 'hidden', 'disabled', 'aria-expanded', 'aria-pressed', 'aria-checked', 'aria-current'] });
    t.timers.push(setTimeout(() => tap === t && look(false), 1200), setTimeout(() => tap === t && look(true), link ? 10_000 : 5000));
  };
  // letiltott gombra koppintás: kattintás-esemény nincs, csak az ujj felengedése látszik
  const onUp = (e: PointerEvent) => {
    lastPointer = Date.now();
    const el = (e.target as Element | null)?.closest?.('button, [aria-disabled=true]') as HTMLButtonElement | null;
    if (el && (el.disabled || el.getAttribute('aria-disabled') === 'true')) push({ ...make('gomb', elemOf(el)), r: 'tiltott' });
  };

  /* ── kérések: melyik koppintáshoz tartoznak, és sikerültek-e ── */
  const watched: typeof window.fetch = (input, init) => {
    const p = realFetch(input, init);
    try {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href);
      const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
      if (url.origin !== location.origin || !url.pathname.startsWith('/api/') || BG.test(url.pathname)) return p;
      const t = tap && !tap.link && (!tap.done || tap.busy) ? tap : null;   // link: az új oldal háttérkérései nem a linkhez tartoznak
      if (!t && Date.now() - lastPointer > 3000) return p;            // magától futó kérés (pl. automatikus mentés)
      if (t) t.busy += 1;
      const act = actOf(init?.body);
      const ready = (ok: boolean, st: number) => {
        // oldalváltáskor megszakított kérés nem hiba; olvasásnál a megszakadt kapcsolat sem a gomb hibája
        if (!st && (leaving || method === 'GET')) { if (t) t.busy -= 1; return; }
        if (method !== 'GET') push({ ...make('muvelet', undefined), p: maskPath(url.pathname), r: ok ? 'siker' : 'hiba', ...(act ? { a: act } : {}), ...(st ? { s: st } : {}) });
        if (!t) return;
        t.busy -= 1;
        if (t.done) return;
        if (!ok) { settle('hiba', st || undefined); return; }
        if (method === 'GET') { t.changed = true; return; }
        // egy gomb több kérést is indíthat egymás után: a siker csak akkor végleges, ha rövid ideig nem jön újabb
        t.idle = setTimeout(() => { if (!t.busy && tap === t) settle('siker'); }, 500);
      };
      p.then((r) => ready(r.ok, r.status), () => ready(false, 0));
      if (t?.idle) clearTimeout(t.idle);
    } catch { /* a megfigyelés soha ne zavarja a kérést */ }
    return p;
  };
  window.fetch = watched;

  // a böngésző kérdésére adott „Mégse”: a gomb jól működött, csak meggondolták (a kérdés szövegét nem nézzük)
  const realConfirm = window.confirm;
  const askedConfirm: typeof window.confirm = (m) => { const yes = realConfirm.call(window, m); if (tap && !tap.done) tap.blocked = !yes; return yes; };
  window.confirm = askedConfirm;

  const onMiss = () => { settle('gyors'); push(make('nemezt')); flush(); };
  const onHide = () => { if (document.visibilityState === 'hidden') flush(); };
  const onLeave = () => { leaving = true; settle('oldal'); flush(); };
  const onBack = () => { leaving = false; };   // a böngésző „vissza” gombja a régi oldalt adhatja vissza
  document.addEventListener('click', onClick, true);
  document.addEventListener('pointerup', onUp, true);
  document.addEventListener('visibilitychange', onHide);
  window.addEventListener('pagehide', onLeave); window.addEventListener('pageshow', onBack);
  window.addEventListener(MISS_EVENT, onMiss);
  // oldalváltás: a címsor figyelése (a Next kliensoldalon vált), koppintásnál és negyed másodpercenként – csak szöveg-összehasonlítás
  const page = () => { const u = location.pathname + location.search; if (u === lastUrl) return; lastUrl = u; if (tap && !tap.done && !tap.busy) settle('oldal'); push(make('oldal')); };
  page(); const poll = setInterval(page, 250);

  return () => {
    clearInterval(poll); settle('gyors'); flush(); mo.disconnect(); keep(); off = true;
    if (window.fetch === watched) window.fetch = realFetch;
    if (window.confirm === askedConfirm) window.confirm = realConfirm;
    document.removeEventListener('click', onClick, true); document.removeEventListener('pointerup', onUp, true);
    document.removeEventListener('visibilitychange', onHide); window.removeEventListener('pagehide', onLeave); window.removeEventListener('pageshow', onBack); window.removeEventListener(MISS_EVENT, onMiss);
  };
}
