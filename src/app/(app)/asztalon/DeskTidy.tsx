'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/components/api';
import type { TidyView } from '@/lib/desk-tidy';

/** Az Asztal rendezése: mi marad, mi kerül le (Dani 2026-12-29). Semmi nem mozdul, amíg az admin meg nem nyomja. */
export function DeskTidy({ v }: { v: TidyView }) {
  const router = useRouter();
  const [off, setOff] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false), [msg, setMsg] = useState(''), [err, setErr] = useState('');
  if (!v.go.length && !v.back.length && !msg) return null;
  const pick = v.go.filter((x) => !off.has(x.id));
  const post = async (body: object, done: (r: { moved?: number; skipped?: number }) => string) => {
    setBusy(true); setErr(''); setMsg('');
    const r = await api<{ error?: string; moved?: number; skipped?: number }>('/api/desk/tidy', 'POST', body).catch(() => null);
    setBusy(false);
    if (!r?.ok) { setErr(r?.data?.error ?? 'Nem sikerült, próbáld újra.'); return; }
    setMsg(done(r.data)); router.refresh();
  };
  return (
    <div className="card small stack" style={{ gap: 10, marginBottom: 12 }} data-testid="desk-tidy">
      {v.go.length > 0 && <>
        <div><b>Rendezzük az Asztalt?</b> {v.go.length} játékot régebben az app tett ide magától, és azóta senki nem döntött róluk. Ezek lekerülhetnek innen: amelyik átment a szűrőn, a Játékok közé megy, a többi a Keresőbe, ott jobbra vagy balra húzhatod. Semmi nem törlődik, és bármelyik visszatehető.</div>
        <details data-testid="desk-tidy-go"><summary><b>Lekerülne ({pick.length})</b> – vedd ki a pipát, ha valamelyik maradjon</summary>
          <div className="stack" style={{ gap: 2, marginTop: 6 }}>{v.go.map((x) => (
            <label key={x.id} className="row" style={{ gap: 8, minHeight: 40, flexWrap: 'nowrap' }}>
              <input type="checkbox" checked={!off.has(x.id)} style={{ width: 20, height: 20, flex: 'none' }} onChange={() => { const s = new Set(off); if (s.has(x.id)) s.delete(x.id); else s.add(x.id); setOff(s); }} />
              <span style={{ overflowWrap: 'anywhere' }}><b>{x.name}</b>{x.partner && <span className="muted"> · {x.partner}</span>}<span className="muted"> → {x.to === 'jatekok' ? 'Játékok' : x.to === 'kereso' ? 'Kereső' : 'nincs élő játék-adatlapja, az Archivált szűrőnél marad meg'}</span></span>
            </label>))}</div></details>
        {v.keep.length > 0 && <details data-testid="desk-tidy-keep"><summary><b>Marad az Asztalon ({v.keep.length})</b></summary>
          <ul style={{ margin: '6px 0 0 18px' }}>{v.keep.map((x) => <li key={x.id} style={{ overflowWrap: 'anywhere' }}><b>{x.name}</b> – {x.keep}</li>)}</ul></details>}
        <button className="btn primary" disabled={busy || !pick.length} data-testid="desk-tidy-do"
          onClick={() => confirm(`${pick.length} játék lekerül az Asztalról. Levél nem megy, semmi nem törlődik. Mehet?`) && post({ action: 'tidy', ids: pick.map((x) => x.id) }, (r) => `${r.moved} játék lekerült az Asztalról.${r.skipped ? ` ${r.skipped} maradt, mert közben döntés született róla.` : ''}`)}>
          {pick.length} játék le az Asztalról</button></>}
      {v.back.length > 0 && <details data-testid="desk-tidy-back"><summary>Lekerült az Asztalról ({v.back.length}) – visszatehető</summary>
        <div className="stack" style={{ gap: 4, marginTop: 6 }}>{v.back.map((x) => <div key={x.id} className="row" style={{ gap: 8, flexWrap: 'nowrap' }}><span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>{x.name}</span>
          <button className="pbtn" disabled={busy} onClick={() => post({ action: 'back', id: x.id }, () => `${x.name} újra az Asztalon van.`)} data-testid="desk-tidy-undo">Visszateszem</button></div>)}</div></details>}
      {msg && <div role="status" data-testid="desk-tidy-msg">{msg}</div>}
      {err && <div className="alert bad" role="alert">{err}</div>}
    </div>
  );
}
