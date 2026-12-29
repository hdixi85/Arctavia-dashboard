'use client';
import { api } from './api';
/** Üzenet a böngésző-bővítménynek ugyanezen az oldalon (window.postMessage, csak a saját címünkre). null: nincs bővítmény ebben a böngészőben. */
export type ExtInfo = { version: string; paired: boolean; taught: boolean; issue: string };
export function askExt(type: 'ping' | 'par' | 'indul', payload: Record<string, string> = {}, wait = 1500): Promise<ExtInfo | null> {
  return new Promise((res) => {
    const id = crypto.randomUUID();
    const done = (v: ExtInfo | null) => { clearTimeout(t); window.removeEventListener('message', on); res(v); };
    const on = (e: MessageEvent) => {
      if (e.source !== window || e.origin !== location.origin || e.data?.from !== 'arctavia-bovitmeny' || e.data.id !== id) return;
      done({ version: String(e.data.version ?? ''), paired: !!e.data.paired, taught: !!e.data.taught, issue: String(e.data.issue ?? '').slice(0, 200) });
    };
    const t = setTimeout(() => done(null), wait);
    window.addEventListener('message', on);
    window.postMessage({ from: 'arctavia-app', type, id, ...payload }, location.origin);
  });
}
/** Összekapcsolás ebben a böngészőben: kulcs kérése → átadás a bővítménynek. Ha a bővítmény nem veszi át, a kulcsot visszavonjuk (ne látsszon összekapcsoltnak). */
export async function pairExt(): Promise<{ ok: boolean; text: string; ext: ExtInfo | null }> {
  const r = await api<{ key: string; id: string; error?: string }>('/api/own-data/meta', 'POST', { action: 'kulcs', label: /Windows/.test(navigator.userAgent) ? 'Windows-gép böngészője' : 'Böngésző' });
  if (!r.ok) return { ok: false, text: r.data?.error ?? 'Nem sikerült összekapcsolni.', ext: null };
  const ext = await askExt('par', { key: r.data.key }, 4000);
  if (ext?.paired) return { ok: true, ext, text: ext.taught ? 'Összekapcsolva.' : 'Összekapcsolva. Még egy lépés: a Meta oldalán egyszer töltsd le kézzel a havi jelentést, ebből tanulja meg.' };
  await api('/api/own-data/meta', 'POST', { action: 'kulcs_vissza', id: r.data.id });
  return { ok: false, ext, text: 'A bővítmény nem vette át a kapcsolatot. Töltsd újra ezt az oldalt, és próbáld újra.' };
}
export async function fileB64(f: File): Promise<string> {
  const bytes = new Uint8Array(await f.arrayBuffer());
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
