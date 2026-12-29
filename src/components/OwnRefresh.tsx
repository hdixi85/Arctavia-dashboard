'use client';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Part, RefreshState } from '@/lib/own-refresh';
import { api } from './api';
import { askExt, type ExtInfo, fileB64, pairExt } from './meta-ext';
import { Status } from './Toggle';

/** „Eladások frissítése” – egy gomb a Steamnek és a Metának; amíg fut, magától frissül. BIZALMAS, csak admin oldalon használható. */
const day = (d: string) => new Intl.DateTimeFormat('hu-HU', { timeZone: 'UTC', month: 'short', day: 'numeric' }).format(new Date(`${d}T12:00:00Z`));
const KIND = { fut: 'var', kesz: 'fut', hiba: 'hiba', ki: 'ki', nincs: 'var' } as const;
const LABEL = { fut: 'Dolgozik', kesz: 'Rendben', hiba: 'Hiba', ki: 'Ki', nincs: 'Nincs adat' };

function Line({ name, p, id }: { name: string; p: Part; id: string }) {
  return <div data-testid={`refresh-${id}`} data-state={p.state}>
    <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}><b>{name}</b><Status kind={KIND[p.state]}>{LABEL[p.state]}</Status><span className="tiny muted">{p.last ? `adat ${day(p.last)}-ig` : 'még nincs adat'}</span></div>
    {p.state !== 'kesz' && <div className={`tiny ${p.state === 'hiba' ? 'b-bad' : 'muted'}`} style={{ overflowWrap: 'anywhere' }}>{p.text}</div>}
  </div>;
}

export function OwnRefresh() {
  const router = useRouter();
  const [s, setS] = useState<RefreshState | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [ext, setExt] = useState<ExtInfo | null>(null);
  const was = useRef(false);
  const file = useRef<HTMLInputElement>(null);
  const running = !!s && [s.steam, s.wishlist, s.meta].some((p) => p.state === 'fut');

  const load = useCallback(async () => { const r = await api<RefreshState>('/api/own-data/refresh'); if (r.ok) setS(r.data); }, []);
  useEffect(() => { void load(); void askExt('ping').then(setExt); }, [load]);
  useEffect(() => {
    if (!running) { if (was.current) { was.current = false; router.refresh(); } return; }
    was.current = true;
    const t = setInterval(() => { if (!document.hidden) void load(); }, 5000);
    return () => clearInterval(t);
  }, [running, load, router]);

  const go = async () => {
    setBusy(true); setMsg(null);
    const r = await api<RefreshState & { error?: string }>('/api/own-data/refresh', 'POST');
    setBusy(false);
    if (!r.ok) { setMsg({ ok: false, text: r.data?.error ?? 'Nem sikerült elindítani.' }); return; }
    setS(r.data);
    if (r.data.meta.state === 'fut') void askExt('indul');   // ha épp ezen a gépen van a bővítmény, rögtön indul (különben egy percen belül)
  };
  // a bővítmény fent van ebben a böngészőben, csak nincs összekapcsolva (Dani 2026-12-29: „telepítsd” – pedig már fent volt) → itt helyben egy gomb
  const pair = async () => { setBusy(true); setMsg(null); const r = await pairExt(); setBusy(false); setExt(r.ext); setMsg(r); await load(); };
  const canPair = !!s && !!ext && !ext.paired && s.meta.state !== 'fut' && s.meta.auto;
  const upload = async (f: File) => {
    setBusy(true); setMsg(null);
    const r = await api<{ error?: string; days?: number; first?: string; last?: string }>('/api/own-data/meta', 'POST', { action: 'fajl', data: await fileB64(f) });
    setBusy(false);
    setMsg(r.ok ? { ok: true, text: `Meta-fájl betöltve: ${r.data.days} nap (${r.data.first} – ${r.data.last}).` } : { ok: false, text: r.data?.error ?? 'A fájl nem töltődött be.' });
    if (r.ok) { await load(); router.refresh(); }
  };
  return (
    <div className="stack" style={{ gap: 8 }} data-testid="own-refresh">
      <button className="btn primary" disabled={busy || running} onClick={go} data-testid="refresh-go">{running ? 'Frissítés folyamatban…' : '↻ Eladások frissítése'}</button>
      {s && <><Line name="Steam-eladás" id="steam" p={s.steam} /><Line name="Steam-kívánságlista" id="wishlist" p={s.wishlist} /><Line name="Meta Quest" id="meta" p={canPair ? { ...s.meta, state: 'ki', text: 'A bővítmény fent van ebben a böngészőben, már csak össze kell kapcsolni.' } : s.meta} />
        {canPair ? <div><button className="btn primary small" disabled={busy} onClick={pair} data-testid="refresh-pair">Összekapcsolás</button></div>
          : s.meta.auto && !s.meta.installed && <a className="lnk small" href="/beallitasok/sajat-adatok" data-testid="refresh-setup">Beállítás megnyitása ›</a>}</>}
      <div>
        <button className="btn small" disabled={busy} onClick={() => file.current?.click()} data-testid="refresh-file">Meta-fájl feltöltése kézzel</button>
        <input ref={file} type="file" accept=".zip,.csv" hidden data-testid="refresh-file-input" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void upload(f); }} />
      </div>
      {msg && <div className={`small ${msg.ok ? '' : 'b-bad'}`} role="status" data-testid="refresh-msg">{msg.text}</div>}
    </div>
  );
}
