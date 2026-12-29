// A Meta fejlesztői oldalán: megjegyzi, melyik gombokra kattintottál a letöltés előtt. Csak a memóriában él; tartósan akkor mentjük,
// ha utána tényleg a havi jelentés töltődött le. Beírt szöveget, összeget, jelszót nem olvas.
let steps = [], at = location.href;
document.addEventListener('click', (e) => {
  if (!e.isTrusted) return;
  if (location.href !== at) { at = location.href; steps = []; }
  const el = arctaviaGomb(e.target);
  if (!el) return;
  const sig = arctaviaJel(el);
  steps.push({ sig: sig.norm, raw: sig.raw, index: arctaviaMind(sig.norm).indexOf(el) });
  steps = steps.slice(-6);
  chrome.runtime.sendMessage({ type: 'katt', url: at, steps }).catch(() => null);
}, true);
function arctaviaGomb(t) { return t instanceof Element ? t.closest('a,button,[role=button],[role=link],[role=menuitem],[role=option],[role=tab],[role=combobox]') : null; }
function arctaviaJel(el) {
  const raw = `${el.tagName}|${(el.getAttribute('aria-label') || el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 80)}`;
  return { raw, norm: raw.replace(/\b(jan(uary)?|feb(ruary)?|mar(ch)?|apr(il)?|may|june?|july?|aug(ust)?|sep(t(ember)?)?|oct(ober)?|nov(ember)?|dec(ember)?)\b/gi, '#').replace(/\d+/g, '#') };
}
function arctaviaMind(norm) {
  return [...document.querySelectorAll('a,button,[role=button],[role=link],[role=menuitem],[role=option],[role=tab],[role=combobox]')].filter((x) => x.getClientRects().length && arctaviaJel(x).norm === norm);
}
// Visszajátszás: a háttér kéri, a megtanult gombokat nyomja meg sorban
chrome.runtime.onMessage.addListener((m, _s, reply) => {
  if (m?.type !== 'jatszd') return;
  (async () => {
    for (const s of m.steps) {
      let el = null;
      for (let i = 0; i < 40 && !el; i++) { el = arctaviaMind(s.sig)[s.index] ?? null; if (!el) await new Promise((r) => setTimeout(r, 500)); }
      if (!el) return reply({ ok: false });
      el.scrollIntoView({ block: 'center' });
      el.click();
      await new Promise((r) => setTimeout(r, 800));
    }
    reply({ ok: true });
  })();
  return true;
});
