'use client';
import { Fragment, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { api } from '@/components/api';
import { BriefMore } from '@/components/StatusLine';
import { NoVideo, ThreadVideo } from '@/components/ThreadVideo';
import type { TaskGame } from '@/lib/task-test';
import { DIVISIONS, DIVISION_LABEL, isDivision, suggestDivision, type Division } from '@/lib/division-util';
import { isDecisionTask } from '@/lib/decision-task';
import { personLabel, TesterHint, type Person } from './people';

type Task = {
  id: string; title: string; reason: string; kind: string; source: string; source_ref: string | null; project_id: string | null; project_name: string | null;
  owner_id: string | null; owner_name: string | null; owner_text: string; priority: string; status: string; blocked_reason: string | null; due_at: string | null; overdue: boolean;
  depends_on: string | null; depends_title: string | null; depends_open: boolean; est_hours: number | null; actual_hours: number | null; updated_at: string; created_by_name: string | null;
  division: Division | null; division_hint: Division | null; division_why: string; assigned_at: string | null; result: string; result_sources: { url: string; quote: string }[];
  result_at: string | null; mail_open: boolean | null; park_why: string | null;
};
type Ev = { id: number; kind: string; from_value: string | null; to_value: string | null; note: string; at: string; user_name: string | null };

const STATUS: [string, string][] = [['uj', 'Új'], ['folyamatban', 'Folyamatban'], ['review', 'Átnézésre'], ['blokkolt', 'Elakadt'], ['kesz', 'Kész'], ['elutasitott', 'Elutasítva']];
const PRIO: [string, string][] = [['magas', 'Magas'], ['kozepes', 'Közepes'], ['alacsony', 'Alacsony']];
const KIND: [string, string][] = [['feladat', 'Feladat'], ['adatbekeres', 'Adatbekérés'], ['qa', 'Teszt'], ['bug', 'Hiba (bug)'], ['fejlesztesi_javaslat', 'Fejlesztési javaslat'], ['dontes_elokeszites', 'Döntés-előkészítés']];
const SRC: Record<string, string> = { kezi: 'kézi', level: 'levél', projekt: 'projekt', versenytars: 'versenytárs-elemzés', qa: 'Teszt', chat: 'chat', social: 'Social', hang: 'hangasszisztens' };
const EV: Record<string, string> = { letrehozva: 'Létrehozva', statusz: 'Státusz', felelos: 'Felelős', hatarido: 'Határidő', prioritas: 'Prioritás', megjegyzes: 'Megjegyzés',
  ora: 'Tényleges óra', becsles: 'Becsült óra', fugges: 'Függés', cim: 'Cím', indok: 'Indok módosítva', tipus: 'Típus', elakadas: 'Elakadás oka', torolve: 'Törölve', divizio: 'Divízió' };
const lbl = (list: [string, string][], v: string | null) => list.find((x) => x[0] === v)?.[1] ?? v ?? '—';
const day = (s: string | null) => (s ? new Date(s).toLocaleDateString('sv-SE', { timeZone: 'Europe/Budapest' }) : '');
const when = (s: string) => new Date(s).toLocaleString('hu-HU', { timeZone: 'Europe/Budapest', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
const HELP: Record<string, string> = {
  kiosztas: 'Oszd ki egy divíziónak vagy egy embernek. A javasolt divízió már ki van választva.',
  divizio: 'A Claude a következő futásában dolgozik rajtuk (hétköznap 7:40–17:40 között, kétóránként). Levelet nem küld, nem posztol.',
  ember: 'Ezekhez ember kell: elakadt a divíziónál, vagy eleve embernek osztottátok ki.',
  var: 'Ezekről most nem lehet dönteni. Nem számítanak a teendőid közé, és maguktól visszajönnek, amikor már lehet.',
  kesz: 'Az elmúlt 30 nap lezárt feladatai, az eredménnyel.',
};
const EMPTY: Record<string, string> = {
  kiosztas: 'Nincs kiosztásra váró feladat.', divizio: 'Most egyik divíziónál sincs feladat.', ember: 'Nincs emberre váró feladat.', var: 'Most semmi nincs félretéve.', kesz: 'Az elmúlt 30 napban nem zárult le feladat.',
};

const PARK: Record<string, string> = {
  teszt: 'A játék teszt alatt van. A beküldött teszt után magától visszajön.',
  build: 'A teszt hibát talált, új build kell. Amikor a fejlesztő ír, magától visszajön.',
  kezi: 'Félretetted. Új levélre vagy beküldött tesztre magától visszajön.',
};

export function TasksBoard({ view, games, items, people, projects, me, canEdit, mayAssign }: {
  view: string; games: Record<string, TaskGame>; items: Task[]; people: Person[]; projects: { id: string; name: string }[]; me: string; canEdit: boolean; mayAssign: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [events, setEvents] = useState<Ev[]>([]);
  const [nf, setNf] = useState({ title: '', ownerId: '', due: '', priority: 'kozepes', kind: 'feladat', reason: '', projectId: '' });

  // kiosztás: feladatonként a kiválasztott cél (alapból a javasolt divízió); több feladat egyszerre a jelölőnégyzettel
  const [to, setTo] = useState<Record<string, string>>({});
  const [sel, setSel] = useState<string[]>([]);
  const target = (t: Task) => to[t.id] ?? (view === 'kiosztas' ? suggestDivision(t).division : '');
  const picked = items.filter((t) => sel.includes(t.id));
  const assign = async (list: { id: string; to: string; note?: string }[], ok: string) => {
    setBusy(true); setMsg('');
    const r = await api<{ error?: string; results?: { id: string; ok: boolean; reason?: string }[] }>('/api/tasks/assign', 'POST', { items: list });
    setBusy(false);
    if (!r.ok) { setMsg(r.data?.error ?? 'Nem sikerült.'); router.refresh(); return; }
    const bad = r.data.results?.filter((x) => !x.ok) ?? [];
    setSel([]); setMsg(bad.length ? `${list.length - bad.length} kiosztva, ${bad.length} nem sikerült: ${bad[0].reason}` : ok); router.refresh();
  };
  const isTester = (v: string | null) => people.some((p) => p.id === v && p.role === 'tesztelo');
  const [msgTo, setMsgTo] = useState<Record<string, string>>({});   // üzenet a tesztelőnek, feladatonként
  const nameOf = (v: string) => (isDivision(v) ? DIVISION_LABEL[v] : people.find((p) => p.id === v)?.name ?? '');
  const picker = (t: Task) => (
    <select value={target(t)} disabled={busy} onChange={(e) => setTo({ ...to, [t.id]: e.target.value })} aria-label={`Kinek: ${t.title}`} data-testid="task-target">
      {view !== 'kiosztas' && <option value="">– újra kiosztom –</option>}
      <optgroup label="Divízió">{DIVISIONS.map((d) => <option key={d} value={d}>{DIVISION_LABEL[d]}</option>)}</optgroup>
      <optgroup label="Ember">{people.filter((p) => p.role !== 'tesztelo' || !isDecisionTask(t)).map((p) => <option key={p.id} value={p.id}>{personLabel(p)}</option>)}</optgroup>
    </select>
  );

  const create = async () => {
    setBusy(true); setMsg('');
    const r = await api<{ error?: string }>('/api/tasks', 'POST', { title: nf.title, ownerId: nf.ownerId || null, due: nf.due || null, priority: nf.priority, kind: nf.kind,
      reason: nf.reason, projectId: nf.projectId || null });
    setBusy(false);
    if (!r.ok) { setMsg(r.data?.error ?? 'Nem sikerült.'); return; }
    setNf({ ...nf, title: '', reason: '', due: '' }); setMsg(nf.ownerId ? 'Feladat felvéve – az „Emberre vár” fülön látod.' : 'Feladat felvéve – kiosztásra vár.'); router.refresh();
  };
  const upd = async (t: Task, patch: Record<string, unknown>, ok = 'Mentve.') => {
    setBusy(true); setMsg('');
    const r = await api<{ error?: string }>(`/api/tasks/${t.id}`, 'PUT', { ...patch, version: t.updated_at });
    setBusy(false);
    if (!r.ok) { setMsg(r.data?.error ?? 'Nem sikerült.'); return; }
    setMsg(ok); router.refresh();
    if (open === t.id) loadEvents(t.id);
  };
  // „Félreteszem” (Dani 2026-12-28): amiről most nem lehet dönteni, az új levélig eltűnik a teendők közül
  const park = (t: Task) => canEdit && t.source === 'level' && t.source_ref && (
    <button className="btn ghost small" disabled={busy} onClick={() => upd(t, { parked: true }, 'Félretéve – a „Várakozik” fülön van, és új levélre magától visszajön.')} data-testid="task-park">Félreteszem, amíg új levél jön</button>);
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
      <div className="tiny muted" data-testid="tasks-help">{HELP[view]}</div>
      {canEdit && (view === 'kiosztas' || !mayAssign) && (
        <details className="card" data-testid="task-new" >
          <summary><b>＋ Új feladat</b></summary>
          <div className="stack" style={{ gap: 6, marginTop: 8 }}>
            <input placeholder="Mi a feladat?" value={nf.title} maxLength={300} onChange={(e) => setNf({ ...nf, title: e.target.value })} data-testid="task-title" aria-label="Feladat" />
            <textarea placeholder="Rövid indok / részletek (nem kötelező)" value={nf.reason} rows={2} maxLength={2000} onChange={(e) => setNf({ ...nf, reason: e.target.value })} aria-label="Indok" />
            <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
              <select value={nf.ownerId} onChange={(e) => setNf({ ...nf, ownerId: e.target.value })} aria-label="Felelős" data-testid="task-owner">
                <option value="">Kiosztásra vár</option>{people.map((p) => <option key={p.id} value={p.id}>{personLabel(p)}</option>)}</select>
              <input type="date" value={nf.due} onChange={(e) => setNf({ ...nf, due: e.target.value })} aria-label="Határidő" data-testid="task-due" />
              <select value={nf.priority} onChange={(e) => setNf({ ...nf, priority: e.target.value })} aria-label="Prioritás">{PRIO.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
              <select value={nf.kind} onChange={(e) => setNf({ ...nf, kind: e.target.value })} aria-label="Típus">{KIND.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
              <select value={nf.projectId} onChange={(e) => setNf({ ...nf, projectId: e.target.value })} aria-label="Projekt">
                <option value="">– projekt nélkül –</option>{projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
            </div>
            {isTester(nf.ownerId) && <TesterHint reason />}
            <button className="btn primary" disabled={busy || !nf.title.trim()} onClick={create} data-testid="task-create">Felvétel</button>
          </div>
        </details>
      )}
      {!items.length && <div className="empty" data-testid="tasks-empty">{EMPTY[view]}</div>}
      {view === 'kiosztas' && mayAssign && items.length > 1 && (
        <div className="row" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'center' }} data-testid="task-bulk">
          <button className="btn small ghost" disabled={busy} onClick={() => setSel(sel.length === items.length ? [] : items.map((t) => t.id))} data-testid="task-select-all">
            {sel.length === items.length ? 'Kijelölés törlése' : `Mindet kijelölöm (${items.length})`}</button>
          <button className="btn small primary" disabled={busy || !picked.length} onClick={() => assign(picked.slice(0, 100).map((t) => ({ id: t.id, to: target(t) })), `${picked.length} feladat kiosztva.`)}
            data-testid="task-bulk-assign">Kijelöltek kiosztása ({picked.length})</button>
        </div>
      )}
      {items.map((t, i) => (<Fragment key={t.id}>
        {view === 'ember' && (i === 0 || (items[i - 1].owner_id === me) !== (t.owner_id === me)) && <div className="mailgroup-h" data-testid={t.owner_id === me ? 'tasks-mine' : 'tasks-others'}>{t.owner_id === me ? 'Rád vár' : 'Másra vár'}</div>}
        <div className="card" data-testid="task" data-status={t.status}>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'baseline' }}>
            {view === 'kiosztas' && mayAssign && <input type="checkbox" checked={sel.includes(t.id)} onChange={(e) => setSel(e.target.checked ? [...sel, t.id] : sel.filter((x) => x !== t.id))}
              aria-label={`Kijelölöm: ${t.title}`} data-testid="task-select" style={{ width: 22, height: 22, alignSelf: 'center' }} />}
            <button style={{ textAlign: 'left', flex: 1, minWidth: 160, overflowWrap: 'anywhere', background: 'none', border: 0, padding: '4px 0', color: 'inherit', font: 'inherit', minHeight: 44, cursor: 'pointer' }} onClick={() => toggle(t.id)} data-testid="task-open"><b>{t.title}</b></button>
            {t.priority === 'magas' && <span className="badge b-bad">Magas</span>}
            {t.status === 'blokkolt' && <span className="badge b-bad" data-testid="task-blocked">Elakadt</span>}
            {t.overdue && <span className="badge b-warn" data-testid="task-overdue">Lejárt</span>}
            {t.depends_open && <span className="badge b-warn" title={t.depends_title ?? ''}>Vár: {t.depends_title}</span>}
          </div>
          <div className="tiny muted" style={{ overflowWrap: 'anywhere' }}>
            {view === 'kiosztas' ? null : view === 'divizio' && t.division ? <><b>{DIVISION_LABEL[t.division]}</b> · kiosztva: {t.assigned_at ? when(t.assigned_at) : '—'} · </>
              : <>{lbl(STATUS, t.status)} · {t.owner_name || t.owner_text || (t.division ? DIVISION_LABEL[t.division] : 'nincs felelős')} · </>}{lbl(KIND, t.kind)}{t.due_at ? ` · határidő ${day(t.due_at)}` : ''}
            {t.project_name && <> · <a href={`/projektek/${t.project_id}`}>{t.project_name}</a></>}{t.source !== 'kezi' ? ` · forrás: ${SRC[t.source] ?? t.source}` : ''}{t.source === 'level' && t.source_ref ? <> · <a href={`/levelek/${t.source_ref}`} data-testid="task-thread-link">levelezés</a></> : null}
            {view !== 'kesz' && t.mail_open === false && <> · <span data-testid="task-mail-done">a levél már meg van válaszolva – lehet, hogy elintéződött</span></>}
          </div>
          {t.status === 'blokkolt' && t.blocked_reason && <div className="small" data-testid="task-stuck" style={{ marginTop: 6, overflowWrap: 'anywhere' }}><b>{t.division ? `${DIVISION_LABEL[t.division]} – elakadt: ` : 'Elakadt: '}</b>{t.blocked_reason}</div>}
          {view === 'var' && t.park_why && <div className="small" data-testid="task-parked" style={{ marginTop: 6 }}>⏸ {PARK[t.park_why]}</div>}
          {games[t.id] && <GameStep g={games[t.id]} task={t} done={view === 'kesz'} mayAssign={mayAssign} />}
          {t.result && (
            <details data-testid="task-result" open={view === 'ember'} style={{ marginTop: 6 }}>
              <summary className="small"><b>{view === 'kesz' ? 'Eredmény' : view === 'ember' ? 'Amit a divízió előkészített' : 'Korábbi eredmény'}</b></summary>
              <div className="small" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', marginTop: 4 }}>{t.result}</div>
              {t.result_sources.map((s, k) => <div key={k} className="tiny muted" style={{ overflowWrap: 'anywhere' }}><a href={s.url} target="_blank" rel="noreferrer">{s.url}</a> – „{s.quote}”</div>)}
            </details>
          )}
          {view === 'kiosztas' && mayAssign && (
            <div className="stack" style={{ gap: 4, marginTop: 8 }}>
              <div className="tiny muted" data-testid="task-suggested">Javaslat: <b>{DIVISION_LABEL[suggestDivision(t).division]}</b> – {suggestDivision(t).why}</div>
              <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                {picker(t)}
                <button className="btn primary small" disabled={busy} onClick={() => assign([{ id: t.id, to: target(t), ...(isTester(target(t)) && msgTo[t.id]?.trim() ? { note: msgTo[t.id] } : {}) }], `Kiosztva: ${nameOf(target(t))}.`)} data-testid="task-assign">Kiosztom</button>
                <button className="btn ghost small" disabled={busy} onClick={() => upd(t, { status: 'elutasitott' }, 'Lezárva – nem kell.')} data-testid="task-drop">Nem kell</button>
                {park(t)}
              </div>
              {isTester(target(t)) && <>
                <input placeholder="Üzenet a tesztelőnek: mit csináljon? (nem kötelező)" value={msgTo[t.id] ?? ''} maxLength={1000} onChange={(e) => setMsgTo({ ...msgTo, [t.id]: e.target.value })} aria-label="Üzenet a tesztelőnek" data-testid="task-tester-note" />
                <TesterHint reason={t.source === 'kezi'} /></>}
            </div>
          )}
          {view === 'divizio' && mayAssign && <button className="btn ghost small" style={{ marginTop: 6 }} disabled={busy} onClick={() => assign([{ id: t.id, to: 'vissza' }], 'Visszavéve – újra kiosztásra vár.')} data-testid="task-back">Visszaveszem</button>}
          {view === 'ember' && (
            <div className="row" style={{ gap: 6, flexWrap: 'wrap', marginTop: 8 }}>
              {canEdit && <button className="btn small" disabled={busy} onClick={() => upd(t, { status: 'kesz' }, 'Kész.')} data-testid="task-done">Kész</button>}
              {t.source === 'level' && t.source_ref && <a className="btn ghost small" href={`/levelek/${t.source_ref}`} data-testid="task-open-mail">Levél megnyitása</a>}
              {mayAssign && open !== t.id && <button className="btn ghost small" disabled={busy} onClick={() => toggle(t.id)} data-testid="task-give">Másnak adom</button>}
              {park(t)}
            </div>
          )}
          {view === 'var' && canEdit && (
            <div className="row" style={{ gap: 6, flexWrap: 'wrap', marginTop: 8 }}>
              <button className="btn small" disabled={busy} onClick={() => upd(t, { parked: false }, 'Visszatettem a teendők közé.')} data-testid="task-unpark">Vissza a teendők közé</button>
              {t.source === 'level' && t.source_ref && <a className="btn ghost small" href={`/levelek/${t.source_ref}`}>Levél megnyitása</a>}
              <button className="btn ghost small" disabled={busy} onClick={() => upd(t, { status: 'elutasitott' }, 'Lezárva – nem kell.')}>Nem kell</button>
            </div>
          )}
          {open === t.id && (
            <div className="stack" style={{ gap: 6, marginTop: 8 }} data-testid="task-detail">
              {t.reason && <div className="small" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{t.reason}</div>}
              {mayAssign && (view === 'ember' || view === 'kesz') && <Reassign picker={picker(t)} ready={!!target(t)} busy={busy} hint={isTester(target(t)) ? <TesterHint reason={t.source === 'kezi'} /> : null} onAssign={(note) => assign([{ id: t.id, to: target(t), note }], `Újra kiosztva: ${nameOf(target(t))}.`)} />}
              {canEdit && (
                <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                  <select value={t.status} disabled={busy} onChange={(e) => setStatus(t, e.target.value)} aria-label="Státusz" data-testid="task-status">
                    {STATUS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
                  <select value={t.owner_id ?? ''} disabled={busy} onChange={(e) => upd(t, { ownerId: e.target.value || null })} aria-label="Felelős" data-testid="task-owner-edit">
                    <option value="">– nincs felelős –</option>{people.filter((p) => p.role !== 'tesztelo' || !isDecisionTask(t)).map((p) => <option key={p.id} value={p.id}>{personLabel(p)}</option>)}</select>
                  <input type="date" defaultValue={day(t.due_at)} disabled={busy} onBlur={(e) => { if (e.target.value !== day(t.due_at)) upd(t, { due: e.target.value || null }); }} aria-label="Határidő" />
                  <select value={t.priority} disabled={busy} onChange={(e) => upd(t, { priority: e.target.value })} aria-label="Prioritás">{PRIO.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
                  <input type="number" min={0} step={0.5} placeholder="Óra" title="Tényleges ráfordított óra" defaultValue={t.actual_hours ?? ''} disabled={busy} style={{ width: 120 }}
                    onBlur={(e) => { const v = e.target.value === '' ? null : Number(e.target.value); if (v !== t.actual_hours) upd(t, { actualHours: v }); }} aria-label="Tényleges óra" />
                </div>
              )}
              {canEdit && <NoteBox onSave={(note) => upd(t, { note }, 'Megjegyzés mentve.')} busy={busy} tester={isTester(t.owner_id)} />}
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
      </Fragment>))}
    </div>
  );
}

function NoteBox({ onSave, busy, tester }: { onSave: (s: string) => void; busy: boolean; tester: boolean }) {
  const [v, setV] = useState('');
  return (
    <div className="row" style={{ gap: 6 }}>
      <input placeholder={tester ? 'Megjegyzés (a tesztelő is látja)' : 'Megjegyzés a naplóba'} value={v} maxLength={1000} onChange={(e) => setV(e.target.value)} style={{ flex: 1 }} aria-label="Megjegyzés" data-testid="task-note" />
      <button className="btn small" disabled={busy || !v.trim()} onClick={() => { onSave(v); setV(''); }} data-testid="task-note-save">Hozzáír</button>
    </div>
  );
}

/** Újra kiosztás (elakadt vagy kész feladat): kinek + mit javítson. A megjegyzést a divízió megkapja. */
function Reassign({ picker, ready, busy, hint, onAssign }: { picker: ReactNode; ready: boolean; busy: boolean; hint: ReactNode; onAssign: (note: string) => void }) {
  const [note, setNote] = useState('');
  return (
    <div className="stack" style={{ gap: 6 }} data-testid="task-reassign">
      <input placeholder="Mit javítson vagy mire figyeljen? (nem kötelező)" value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} aria-label="Megjegyzés a kiosztáshoz" data-testid="task-reassign-note" />
      <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>{picker}
        <button className="btn small" disabled={busy || !ready} onClick={() => onAssign(note)} data-testid="task-reassign-ok">Újra kiosztom</button></div>
      {hint}
    </div>
  );
}

const TEST_TEXT: Record<string, (g: NonNullable<TaskGame['test']>) => string> = {
  assigned: (x) => `A teszt ${x.tester} kezében van, határidő: ${x.due}.`, in_progress: (x) => `${x.tester} már teszteli, határidő: ${x.due}.`,
  submitted: (x) => `${x.tester} beküldte a tesztet – nézd át.`, retest_required: () => 'A legutóbbi teszt után újrateszt kell.', reviewed: (x) => `${x.tester} tesztje kész, átnézve.`,
};
/** Játékos feladat: videó, a közös összefoglaló, és ami innen a következő lépés (kiadás tesztelésre, vagy a már kiadott teszt). */
function GameStep({ g, task, done, mayAssign }: { g: TaskGame; task: Task; done: boolean; mayAssign: boolean }) {
  const running = !!g.test && ['assigned', 'in_progress', 'submitted'].includes(g.test.status);
  // a feladatnál már látszik, amit a divízió ehhez előkészített – kétszer ne
  const more = g.brief && { more: g.brief.more, prepared: g.brief.prepared && g.brief.prepared !== task.result ? g.brief.prepared : null };
  return (
    <div className="stack" style={{ gap: 6, marginTop: 8 }} data-testid="task-game">
      {!done && (g.media ? <ThreadVideo m={g.media} /> : <NoVideo />)}
      {!done && g.brief?.written && <div className="small"><b>Röviden:</b> <span data-testid="task-brief">{g.brief.text}</span>{more && <BriefMore s={more} />}</div>}
      {g.test && <div className="small" data-testid="task-test">🧪 {TEST_TEXT[g.test.status]?.(g.test)} <a className="lnk" href={`/teszteles/${g.test.id}`}>Teszt megnyitása ›</a></div>}
      {!done && mayAssign && task.kind === 'qa' && !running && (g.gameId
        ? <div><a className="btn primary small" href={`/teszteles?game=${g.gameId}`} data-testid="task-to-test">🧪 {g.test ? 'Újra kiadom tesztelésre' : 'Kiadom tesztelésre'}</a></div>
        : <div className="tiny muted" data-testid="task-no-game">A levelezés még nincs játék-adatlaphoz kötve, ezért tesztelésre innen nem adható ki – nyisd meg a levelet.</div>)}
    </div>
  );
}
