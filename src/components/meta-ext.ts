'use client';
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
export async function fileB64(f: File): Promise<string> {
  const bytes = new Uint8Array(await f.arrayBuffer());
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
