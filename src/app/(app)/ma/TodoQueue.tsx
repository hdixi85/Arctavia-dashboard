'use client';
import Link from 'next/link';
import { useEffect, useRef, useState, type ReactNode } from 'react';

export type Todo = { key: string; el: ReactNode };
/** A nézet a süti szerint: alapból egyesével; „egyben” = a teljes, részletes Ma oldal. */
export const setMaView = (v: 'egyben' | 'egyesevel') => { document.cookie = `ma_nezet=${v}; path=/; max-age=31536000; samesite=lax`; location.assign('/ma'); };

/** Egyszerű teendő-kártya: mi az, és a gomb, ami odavisz. */
export function TodoLink({ n, text, href, button = 'Megnyitom', testid }: { n?: number; text: string; href: string; button?: string; testid: string }) {
  return <article className="card stack" style={{ gap: 12 }} data-testid={testid}><div style={{ fontSize: 18, lineHeight: 1.35 }}>{n !== undefined && <b>{n} </b>}{text}</div><Link className="btn primary" href={href}>{button}</Link></article>;
}

/**
 * Ma: egyszerre egy teendő (Dani 2026-12-30: „sosem tudom, mit kell csinálnom”). Ami elkészül, eltűnik a listából, és jön a következő;
 * a „Kihagyom most” csak a sor végére teszi, semmit nem ment. A sor a szerver adataiból jön – itt nincs külön állapot, ami elcsúszhatna.
 */
export function TodoQueue({ items, more, note, done }: { items: Todo[]; /** ennyi teendő nem fért a listába */ more: number; note: string; done: ReactNode }) {
  const [skipped, setSkipped] = useState<string[]>([]);
  const seen = useRef(new Set<string>()), top = useRef<HTMLDivElement>(null);
  for (const i of items) seen.current.add(i.key);
  const left = [...items.filter((i) => !skipped.includes(i.key)), ...skipped.map((k) => items.find((i) => i.key === k)).filter((i): i is Todo => !!i)];
  const cur = left[0], total = seen.current.size, finished = total - items.length, key = cur?.key;
  const first = useRef(key);
  useEffect(() => { if (key !== first.current) { first.current = key; top.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }); } }, [key]);
  return (
    <div className="stack" ref={top} style={{ gap: 12, scrollMarginTop: 90 }} data-testid="todo-queue" data-left={items.length}>
      <div className="todo-head" role="status"><b data-testid="todo-count">{cur ? `${finished + 1} / ${total} teendő` : 'Mára kész vagy ✓'}</b></div>
      <div className={`todo-bar ${cur ? '' : 'full'}`} aria-hidden><i style={{ width: `${cur ? Math.max(4, (finished / total) * 100) : 100}%` }} /></div>
      {note && <div className="small" role="status" data-testid="todo-note">{note}</div>}
      {cur ? <div key={cur.key} data-testid="todo-item" data-key={cur.key}>{cur.el}</div> : done}
      {left.length > 1 && <button type="button" className="btn ghost" onClick={() => setSkipped([...skipped.filter((k) => k !== cur!.key), cur!.key])} data-testid="todo-skip">Kihagyom most, jöjjön a következő</button>}
      {more > 0 && <div className="tiny muted" data-testid="todo-more">Ezeken kívül még {more} vár rád; ha ezekkel végeztél, jönnek azok is.</div>}
    </div>
  );
}
