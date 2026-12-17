'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { api } from '@/components/api';

type Task = {
  id: string; title: string; reason: string; kind: string; source: string; source_ref: string | null; project_id: string | null; project_name: string | null;
  owner_id: string | null; owner_name: string | null; owner_text: string; priority: string; status: string; blocked_reason: string | null; due_at: string | null; overdue: boolean;
  depends_on: string | null; depends_title: string | null; depends_open: boolean; est_hours: number | null; actual_hours: number | null; updated_at: string; created_by_name: string | null;
};
type Ev = { id: number; kind: string; from_value: string | null; to_value: string | null; note: string; at: string; user_name: string | null };

const STATUS: [string, string][] = [['uj', 'Új'], ['folyamatban', 'Folyamatban'], ['review', 'Átnézésre'], ['blokkolt', 'Blokkolt'], ['kesz', 'Kész'], ['elutasitott', 'Elutasítva']];
const PRIO: [string, string][] = [['magas', 'Magas'], ['kozepes', 'Közepes'], ['alacsony', 'Alacsony']];
const KIND: [string, string][] = [['feladat', 'Feladat'], ['adatbekeres', 'Adatbekérés'], ['qa', 'QA'], ['bug', 'Hiba (bug)'], ['fejlesztesi_javaslat', 'Fejlesztési javaslat'], ['dontes_elokeszites', 'Döntés-előkészítés']];
const SRC: Record<string, string> = { kezi: 'kézi', level: 'levél', projekt: 'projekt', versenytars: 'versenytárs-elemzés', qa: 'QA', chat: 'chat', jatek: 'játék' };
const EV: Record<string, string> = { letrehozva: 'Létrehozva', statusz: 'Státusz', felelos: 'Felelős', hatarido: 'Határidő', prioritas: 'Prioritás', megjegyzes: 'Megjegyzés',
  ora: 'Tényleges óra', becsles: 'Becsült óra', fugges: 'Függés', cim: 'Cím', indok: 'Indok módosítva', tipus: 'Típus', elakadas: 'Elakadás oka', torolve: 'Törölve' };
const lbl = (list: [string, string][], v: string | null) => list.find((x) => x[0] === v)?.[1] ?? v ?? '—';
const day = (s: string | null) => (s ? new Date(s).toLocaleDateString('sv-SE', { timeZone: 'Europe/Budapest' }) : '');
const when = (s: string) => new Date(s).toLocaleString('hu-HU', { timeZone: 'Europe/Budapest', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
const EMPTY: Record<string, string> = {
  nekem: 'Nincs rád osztott nyitott feladat.', csapat: 'Nincs nyitott feladat.', elakadt: 'Nincs elakadt feladat (blokkolt, lejárt vagy másikra váró).',
};

export function TasksBoard({ view, items, closed, people, projects, me, canEdit }: {
  view: string; items: Task[]; closed: Task[]; people: { id: string; name: string }[]; projects: { id: string; name: string }[]; me: string; canEdit: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [events, setEvents] = useState<Ev[]>([]);
  const [nf, setNf] = useState({ title: '', ownerId: view === 'nekem' ? me : '', due: '', priority: 'kozepes', kind: 'feladat', reason: '', projectId: '' });

  const create = async () => {
    setBusy(true); setMsg('');
    const r = await api<{ error?: string }>('/api/tasks', 'POST', { title: nf.title, ownerId: nf.ownerId || null, due: nf.due || null, priority: nf.priority, kind: nf.kind,
      reason: nf.reason, projectId: nf.projectId || null });
    setBusy(false);
    if (!r.ok) { setMsg(r.data?.error ?? 'Nem sikerült.'); return; }
    setNf({ ...nf, title: '', reason: '', due: '' }); setMsg('Feladat felvéve.'); router.refresh();
  };
  const upd = async (t: Task, patch: Record<string, unknown>, ok = 'Mentve.') => {
    setBusy(true); setMsg('');
    const r = await api<{ error?: string }>(`/api/tasks/${t.id}`, 'PUT', { ...patch, version: t.updated_at });
    setBusy(false);
    if (!r.ok) { setMsg(r.data?.error ?? 'Nem sikerült.'); return; }
    setMsg(ok); router.refresh();
    if (open === t.id) loadEvents(t.id);
  };
  const loadEvents = async (id: string) => {
    const r = await api<{ events: Ev[] }>(`/api/tasks/${id}`);
    if (r.ok) setEvents(r.data.events);
  };
  const toggle = (id: string) => { if (open === id) { setOpen(null); return; } setOpen(id); setEvents([]); loadEvents(id); };
  const setStatus = (t: Task, s: string) => {
    if (s === 'blokkolt') {
      const why = prompt('Min akadt el? (röviden)');
      if (!why || !why.trim()) return;
      upd(t, { status: s, blockedReason: why });
    } else upd(t, { status: s });
  };

  return (
    <div className="stack" data-testid="tasks">
      {msg && <div className="card small" role="status" data-testid="tasks-msg">{msg}</div>}
      {canEdit && (
        <details className="card" data-testid="task-new" open={items.length === 0 && view === 'nekem'}>
          <summary><b>＋ Új feladat</b></summary>
          <div className="stack" style={{ gap: 6, marginTop: 8 }}>
            <input placeholder="Mi a feladat?" value={nf.title} maxLength={300} onChange={(e) => setNf({ ...nf, title: e.target.value })} data-testid="task-title" aria-label="Feladat" />
            <textarea placeholder="Rövid indok / részletek (nem kötelező)" value={nf.reason} rows={2} maxLength={2000} onChange={(e) => setNf({ ...nf, reason: e.target.value })} aria-label="Indok" />
            <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
              <select value={nf.ownerId} onChange={(e) => setNf({ ...nf, ownerId: e.target.value })} aria-label="Felelős" data-testid="task-owner">
                <option value="">– nincs felelős –</option>{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
              <input type="date" value={nf.due} onChange={(e) => setNf({ ...nf, due: e.target.value })} aria-label="Határidő" data-testid="task-due" />
              <select value={nf.priority} onChange={(e) => setNf({ ...nf, priority: e.target.value })} aria-label="Prioritás">{PRIO.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
              <select value={nf.kind} onChange={(e) => setNf({ ...nf, kind: e.target.value })} aria-label="Típus">{KIND.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
              <select value={nf.projectId} onChange={(e) => setNf({ ...nf, projectId: e.target.value })} aria-label="Projekt">
                <option value="">– projekt nélkül –</option>{projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
            </div>
            <button className="btn primary" disabled={busy || !nf.title.trim()} onClick={create} data-testid="task-create">Felvétel</button>
          </div>
        </details>
      )}
      {!items.length && <div className="empty" data-testid="tasks-empty">{EMPTY[view]}</div>}
      {items.map((t) => (
        <div key={t.id} className="card" data-testid="task" data-status={t.status}>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'baseline' }}>
            <button style={{ textAlign: 'left', flex: 1, minWidth: 160, overflowWrap: 'anywhere', background: 'none', border: 0, padding: '4px 0', color: 'inherit', font: 'inherit', minHeight: 44, cursor: 'pointer' }} onClick={() => toggle(t.id)} data-testid="task-open"><b>{t.title}</b></button>
            {t.priority === 'magas' && <span className="badge b-bad">Magas</span>}
            {t.status === 'blokkolt' && <span className="badge b-bad" data-testid="task-blocked">Blokkolt</span>}
            {t.overdue && <span className="badge b-warn" data-testid="task-overdue">Lejárt</span>}
            {t.depends_open && <span className="badge b-warn" title={t.depends_title ?? ''}>Vár: {t.depends_title}</span>}
          </div>
          <div className="tiny muted" style={{ overflowWrap: 'anywhere' }}>
            {lbl(STATUS, t.status)} · {t.owner_name ?? (t.owner_text || 'nincs felelős')}{t.due_at ? ` · határidő ${day(t.due_at)}` : ''} · {lbl(KIND, t.kind)}
            {t.project_name && <> · <a href={`/projektek/${t.project_id}`}>{t.project_name}</a></>}{t.source !== 'kezi' ? ` · forrás: ${SRC[t.source] ?? t.source}` : ''}{t.source === 'level' && t.source_ref ? <> · <a href={`/levelek/${t.source_ref}`} data-testid="task-thread-link">levelezés</a></> : null}{t.source === 'jatek' && t.source_ref ? <> · <a href={`/jatekok/${t.source_ref}`} data-testid="task-game-link">játék</a></> : null}
          </div>
          {t.status === 'blokkolt' && t.blocked_reason && <div className="tiny b-bad">Elakadás: {t.blocked_reason}</div>}
          {open === t.id && (
            <div className="stack" style={{ gap: 6, marginTop: 8 }} data-testid="task-detail">
              {t.reason && <div className="small" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{t.reason}</div>}
              {canEdit && (
                <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                  <select value={t.status} disabled={busy} onChange={(e) => setStatus(t, e.target.value)} aria-label="Státusz" data-testid="task-status">
                    {STATUS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
                  <select value={t.owner_id ?? ''} disabled={busy} onChange={(e) => upd(t, { ownerId: e.target.value || null })} aria-label="Felelős" data-testid="task-owner-edit">
                    <option value="">– nincs felelős –</option>{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
                  <input type="date" defaultValue={day(t.due_at)} disabled={busy} onBlur={(e) => { if (e.target.value !== day(t.due_at)) upd(t, { due: e.target.value || null }); }} aria-label="Határidő" />
                  <select value={t.priority} disabled={busy} onChange={(e) => upd(t, { priority: e.target.value })} aria-label="Prioritás">{PRIO.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
                  <input type="number" min={0} step={0.5} placeholder="Óra" title="Tényleges ráfordított óra" defaultValue={t.actual_hours ?? ''} disabled={busy} style={{ width: 120 }}
                    onBlur={(e) => { const v = e.target.value === '' ? null : Number(e.target.value); if (v !== t.actual_hours) upd(t, { actualHours: v }); }} aria-label="Tényleges óra" />
                </div>
              )}
              {canEdit && <NoteBox onSave={(note) => upd(t, { note }, 'Megjegyzés mentve.')} busy={busy} />}
              <div className="tiny muted" data-testid="task-events">
                <b>Napló</b>
                {events.map((e) => <div key={e.id}>{when(e.at)} · {e.user_name ?? 'rendszer'} · {EV[e.kind] ?? e.kind}
                  {e.kind === 'statusz' ? `: ${lbl(STATUS, e.from_value)} → ${lbl(STATUS, e.to_value)}` : e.kind === 'prioritas' ? `: ${lbl(PRIO, e.from_value)} → ${lbl(PRIO, e.to_value)}`
                    : e.kind === 'letrehozva' || e.kind === 'indok' || e.kind === 'fugges' ? '' : (e.from_value || e.to_value) ? `: ${e.from_value ?? '—'} → ${e.to_value ?? '—'}` : ''}
                  {e.note ? ` – ${e.note}` : ''}</div>)}
              </div>
              {canEdit && <button className="btn ghost small" disabled={busy} onClick={() => { if (confirm('Törlöd ezt a feladatot?')) upd(t, { deleted: true }, 'Törölve.'); }}>Törlés</button>}
            </div>
          )}
        </div>
      ))}
      {closed.length > 0 && (
        <details className="card small" data-testid="tasks-closed">
          <summary>Az elmúlt 7 napban lezárva · {closed.length}</summary>
          {closed.map((t) => <div key={t.id} className="tiny muted" style={{ overflowWrap: 'anywhere' }}>{lbl(STATUS, t.status)} · {t.title} · {t.owner_name ?? '—'}</div>)}
        </details>
      )}
    </div>
  );
}

function NoteBox({ onSave, busy }: { onSave: (s: string) => void; busy: boolean }) {
  const [v, setV] = useState('');
  return (
    <div className="row" style={{ gap: 6 }}>
      <input placeholder="Megjegyzés a naplóba" value={v} maxLength={1000} onChange={(e) => setV(e.target.value)} style={{ flex: 1 }} aria-label="Megjegyzés" data-testid="task-note" />
      <button className="btn small" disabled={busy || !v.trim()} onClick={() => { onSave(v); setV(''); }} data-testid="task-note-save">Hozzáír</button>
    </div>
  );
}
