'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/components/api';

/** Mentett szűrők sávja (V1.8 2.: „Szűrhető kereső, mentett szűrők”) – személyes; egy koppintás visszaállítja a szűrőt. */
export function SavedFilters({ page, base, current, items, canSave }: {
  page: 'levelek' | 'jatekok'; base: string; current: string; items: { id: string; name: string; query: string }[]; canSave: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const save = async () => {
    setBusy(true); setErr('');
    const r = await api<{ error?: string }>('/api/saved-filters', 'POST', { page, name, query: current });
    setBusy(false);
    if (!r.ok) { setErr(r.data?.error ?? 'Nem sikerült menteni.'); return; }
    setOpen(false); setName(''); router.refresh();
  };
  const remove = async (id: string, n: string) => {
    if (!confirm(`Törlöd a(z) „${n}” mentett szűrőt? (Csak a mentés törlődik, levél / játék nem.)`)) return;
    const r = await api<{ error?: string }>(`/api/saved-filters/${id}`, 'DELETE');
    if (!r.ok) alert(r.data?.error ?? 'Nem sikerült törölni.');
    router.refresh();
  };
  if (!items.length && !canSave) return null;
  return (
    <div className="card small" data-testid="saved-filters" style={{ display: 'grid', gap: 6 }}>
      <div className="row" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
        <b>⭐ Mentett szűrők</b>
        {items.length === 0 && <span className="muted">még nincs</span>}
        {items.map((s) => (
          <span key={s.id} className="chip" style={{ display: 'inline-flex', alignItems: 'center', gap: 4, ...(s.query === current ? { background: 'var(--fg)', color: 'var(--bg)', borderColor: 'var(--fg)' } : {}) }} data-testid="saved-filter">
            <Link href={`${base}?${s.query}`} aria-current={s.query === current ? 'true' : undefined} style={{ textDecoration: 'none', color: 'inherit' }}>{s.name}</Link>
            <button type="button" className="btn ghost small" style={{ minHeight: 28, padding: '0 6px', border: 0, color: 'inherit' }} aria-label={`„${s.name}” törlése`} data-testid="saved-filter-del" onClick={() => remove(s.id, s.name)}>×</button>
          </span>
        ))}
        <span className="spacer" />
        {canSave && !open && <button type="button" className="btn ghost small" data-testid="saved-filter-open" onClick={() => setOpen(true)}>+ Mostani szűrő mentése</button>}
      </div>
      {open && (
        <form className="row" style={{ gap: 6, flexWrap: 'wrap' }} onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <input aria-label="A szűrő neve" placeholder="Név (pl. Ma AI válaszolta)" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} data-testid="saved-filter-name" style={{ flex: '1 1 160px' }} />
          <button type="submit" className="btn primary small" disabled={busy || !name.trim()} data-testid="saved-filter-save">Mentés</button>
          <button type="button" className="btn ghost small" onClick={() => { setOpen(false); setErr(''); }}>Mégse</button>
        </form>
      )}
      {err && <p className="alert bad small" role="alert">{err}</p>}
    </div>
  );
}
