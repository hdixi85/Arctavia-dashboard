'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type ReactNode } from 'react';

export type Todo = { key: string; el: ReactNode };
/** A nézet a süti szerint: alapból egyesével; „egyben” = a teljes, részletes Ma oldal. */
export const setMaView = (v: 'egyben' | 'egyesevel') => { document.cookie = `ma_nezet=${v}; path=/; max-age=31536000; samesite=lax`; location.assign('/ma'); };

/** Egyszerű teendő-kártya: mi az, és a gomb, ami odavisz. */
export function TodoLink({ n, text, href, button = 'Megnyitom', testid }: { n?: number; text: string; href: string; button?: string; testid: string }) {
  return <article className="card stack" style={{ gap: 12 }} data-testid={testid}><div style={{ fontSize: 18, lineHeight: 1.35 }}>{n !== undefined && <b>{n} </b>}{text}</div><Link className="btn primary" href={href}>{button}</Link></article>;
}

/** Hol tartasz a sorban. A kulcs számít; ha az a teendő közben elkészült, a helyére lépő következő jön (idx). */
type Pos = { key: string; idx: number; day: string };
const KEY = 'ma.sor', today = () => new Date().toDateString();
const fresh = (p: Pos | null) => (p && p.day === today() ? p : null);   // másnap a legfontosabbtól indul
let memory: Pos | null = null;   // appon belüli visszalépéshez; a sessionStorage az oldal újratöltéséhez
const read = (): Pos | null => { try { return fresh(JSON.parse(sessionStorage.getItem(KEY) ?? 'null')); } catch { return null; } };
const save = (p: Pos | null) => { memory = p; try { if (p) sessionStorage.setItem(KEY, JSON.stringify(p)); else sessionStorage.removeItem(KEY); } catch { /* privát mód */ } };
/** Melyik teendő látszik: a megjegyzett; ha az már nincs, az, amelyik a helyére lépett; a sor végén elölről. */
export const placeOf = (keys: string[], p: { key: string; idx: number } | null) => {
  const at = p ? keys.indexOf(p.key) : 0;
  return at >= 0 ? at : p!.idx < keys.length ? p!.idx : 0;
};

/**
 * Ma: egyszerre egy teendő (Dani 2026-12-30: „sosem tudom, mit kell csinálnom”). Dani 2027-01-01: lapozáskor a számláló is lép (2 / 10), elvégzett
 * teendőnél az összes csökken (x / 9), és egy megnyitott teendőből visszalépve ott folytatódik, ahol tartottál. A lapozás semmit nem ment és nem dönt el.
 */
export function TodoQueue({ items, more, note, done }: { items: Todo[]; /** ennyi teendő nem fért a listába */ more: number; note: string; done: ReactNode }) {
  const router = useRouter();
  const [pos, setPos] = useState<Pos | null>(() => fresh(memory));
  const [round, setRound] = useState(false);   // a végére ért, elölről indul
  const top = useRef<HTMLDivElement>(null), ready = useRef(false);
  const keys = items.map((i) => i.key), at = placeOf(keys, pos), cur = items[at], key = cur?.key, total = items.length + more;
  const shown = useRef(key);
  useEffect(() => {
    if (!ready.current) {
      ready.current = true;
      if (memory) router.refresh();   // visszalépéskor az oldal a régi adattal jön vissza: az elkészült teendő tűnjön el
      else { const s = read(); if (s) { shown.current = keys[placeOf(keys, s)]; memory = s; setPos(s); return; } }
    }
    save(key ? { key, idx: at, day: today() } : null);
    if (key !== shown.current) { shown.current = key; top.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }); }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, at]);
  const go = (d: 1 | -1) => { const n = (at + d + items.length) % items.length; setRound(d === 1 && n === 0); setPos({ key: keys[n], idx: n, day: today() }); };
  return (
    <div className="stack" ref={top} style={{ gap: 12, scrollMarginTop: 90 }} data-testid="todo-queue" data-left={items.length}>
      <div className="todo-head" role="status"><b data-testid="todo-count">{cur ? `${at + 1} / ${total} teendő` : 'Mára kész vagy ✓'}</b></div>
      <div className={`todo-bar ${cur ? '' : 'full'}`} aria-hidden><i style={{ width: `${cur ? ((at + 1) / total) * 100 : 100}%` }} /></div>
      {note && <div className="small" role="status" data-testid="todo-note">{note}</div>}
      {round && cur && at === 0 && <div className="small muted" role="status" data-testid="todo-round">A végére értél, elölről kezdjük.</div>}
      {cur ? <div key={cur.key} data-testid="todo-item" data-key={cur.key}>{cur.el}</div> : done}
      {items.length > 1 && <div className="row" style={{ gap: 8 }}>
        <button type="button" className="btn ghost" style={{ flex: 1 }} onClick={() => go(-1)} data-testid="todo-prev">‹ Előző</button>
        <button type="button" className="btn ghost" style={{ flex: 2 }} onClick={() => go(1)} data-testid="todo-skip">Következő ›</button></div>}
      {more > 0 && <div className="tiny muted" data-testid="todo-more">Ezekből {more} még nem fért ide; ha ezekkel végeztél, jönnek azok is.</div>}
    </div>
  );
}
