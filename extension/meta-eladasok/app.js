// Az Arctavia Desk oldala ↔ bővítmény. Csak a saját oldalunktól fogad üzenetet, és csak ezt a három kérést ismeri.
const TYPES = ['ping', 'par', 'indul'];
window.addEventListener('message', async (e) => {
  if (e.source !== window || e.origin !== location.origin || e.data?.from !== 'arctavia-app' || !TYPES.includes(e.data.type)) return;
  const r = await chrome.runtime.sendMessage({ type: e.data.type, key: e.data.type === 'par' ? String(e.data.key ?? '') : undefined }).catch(() => null);
  if (r) window.postMessage({ from: 'arctavia-bovitmeny', id: e.data.id, ...r }, location.origin);
});
