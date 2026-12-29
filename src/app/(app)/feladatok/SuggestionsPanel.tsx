'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { api } from '@/components/api';
import { isDecisionTask } from '@/lib/decision-task';
import { personLabel, TesterHint, type Person } from './people';

type S = { id: string; thread_id: string; thread_title: string; title: string; reason: string; kind: string; priority: string; owner_id: string | null; owner_name: string | null;
  due_on: string | null; due_quote: string | null; open: boolean };
const KIND: Record<string, string> = { feladat: 'Feladat', adatbekeres: 'Adatbekérés', qa: 'Teszt', bug: 'Hiba', fejlesztesi_javaslat: 'Fejlesztési javaslat', dontes_elokeszites: 'Döntés' };
const PRIO: Record<string, string> = { magas: 'Magas', kozepes: 'Közepes', alacsony: 'Alacsony' };

/** 16.1: a levelekből javasolt teendők – feladat csak elfogadás után lesz belőlük (jóváhagyásos mód). */
export function SuggestionsPanel({ items, people }: { items: S[]; people: Person[] }) {
  const router = useRouter();
  const [owner, setOwner] = useState<Record<string, string>>(Object.fromEntries(items.map((s) => [s.id, s.owner_id ?? ''])));
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState('');
  const decide = async (s: S, action: 'elfogad' | 'elvet') => {
    setBusy(s.id); setMsg('');
    const r = await api<{ error?: string }>(`/api/tasks/suggestions/${s.id}`, 'POST', action === 'elfogad' ? { action, ownerId: owner[s.id] || null } : { action });
    setBusy(null);
    if (!r.ok) { setMsg(r.data?.error ?? 'Nem sikerült.'); return; }
    setMsg(action === 'elfogad' ? (owner[s.id] ? 'Kiosztva – feladat lett belőle.' : 'Feladat lett belőle, de még nincs felelőse.') : 'Lezárva – nem kell.'); router.refresh();
  };
  const open = items.filter((s) => s.open), done = items.filter((s) => !s.open);
  const card = (s: S) => (
        <div key={s.id} className="card stack small" style={{ gap: 6 }} data-testid="task-suggestion">
          <div><b>{s.title}</b></div>
          <div className="tiny muted">{KIND[s.kind] ?? s.kind} · {PRIO[s.priority] ?? s.priority} prioritás{s.due_on ? ` · határidő ${s.due_on}` : ''} · <a href={`/levelek/${s.thread_id}`}>{s.thread_title}</a></div>
          {s.reason && <div>{s.reason}</div>}
          {s.due_quote && <div className="tiny muted">„{s.due_quote}”</div>}
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            <select value={owner[s.id]} onChange={(e) => setOwner({ ...owner, [s.id]: e.target.value })} aria-label="Felelős" data-testid="suggestion-owner">
              <option value="">Nincs felelős</option>
              {people.filter((p) => p.role !== 'tesztelo' || !isDecisionTask({ ...s, source: 'level' })).map((p) => <option key={p.id} value={p.id}>{personLabel(p)}</option>)}
            </select>
            <button className="btn primary small" disabled={busy === s.id} onClick={() => decide(s, 'elfogad')} data-testid="suggestion-accept">Kiosztom</button>
            <button className="btn ghost small" disabled={busy === s.id} onClick={() => decide(s, 'elvet')} data-testid="suggestion-reject">Nem kell</button>
          </div>
          {people.some((p) => p.id === owner[s.id] && p.role === 'tesztelo') && <TesterHint />}
        </div>
      );
  return (
    <div className="stack" data-testid="task-suggestions" style={{ marginTop: 16 }}>
      <div className="section-title">💡 Javaslatok a levelekből · {items.length}</div>
      <div className="tiny muted">A még megválaszolatlan levelekből magától feladat lesz (fent, „Kiosztásra vár”). A már megválaszoltakról te döntesz; amire „Nem kell”-t nyomsz, nem jön vissza.</div>
      {open.length > 0 && <div className="mailgroup-h" data-testid="suggestions-open">Még megválaszolatlan levélből ({open.length})</div>}
      {open.map(card)}
      {done.length > 0 && (
        <details data-testid="suggestions-done" open={open.length === 0}>
          <summary className="small"><b>Már megválaszolt vagy lezárt levélből ({done.length})</b> <span className="muted">– lehet, hogy elintéződött</span></summary>
          <div className="stack" style={{ marginTop: 8 }}>{done.map(card)}</div>
        </details>
      )}
      {msg && <div className="tiny muted" role="status">{msg}</div>}
    </div>
  );
}
