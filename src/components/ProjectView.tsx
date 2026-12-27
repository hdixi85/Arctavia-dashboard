'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Fragment, useState } from 'react';
import { api } from './api';
import { ProjectForm, type ProjectFormValues } from './ProjectForm';
import { FinanceEditor, type FinanceProps } from './FinanceEditor';
import { MarketAnalysis } from './MarketAnalysis';
import { EvaluationPanel } from './EvaluationPanel';
import { screenName } from '@/lib/ps-subs';
import { PsBadge, prescreenLabel, psBand, type PsBrief } from './PsBadge';
import { BALL_LABEL, EVENT_LABEL, PRIORITY_LABEL, RECURRENCE_LABEL, STATUS_LABEL, localToIso } from '@/lib/labels';
import { budapestDay, fmtDate, fmtDateTime, fmtShort } from '@/lib/time';
import type { DecisionRow, EventRow, ProjectCard, TodoRow } from '@/lib/projects';
import type { AnalysisRow } from '@/lib/market';

type Reminder = { id: string; target_type: string; target_id: string; title: string; next_at: string; recurrence: keyof typeof RECURRENCE_LABEL; status: string; last_fired_at: string | null };
export type ProjectData = {
  project: ProjectCard; decisions: DecisionRow[]; todos: TodoRow[]; events: EventRow[]; reminders: Reminder[];
  threads: { id: string; subject: string; state: string; last_message_at: string | null; links?: { label: string; url: string }[] }[];
  analyses?: AnalysisRow[];
  evaluation?: (import('@/lib/evaluation').Evaluation & { thread_id: string }) | null;
  ps?: PsBrief | null;
  suggestions?: { id: string; thread_id: string | null; subject: string | null; changes: Record<string, string>; reason: string; created_at: string }[];
};
const FIELD_LABEL: Record<string, string> = { ball: 'Labda', next_step: 'Következő lépés', next_step_owner: 'Ki lépi meg', next_step_due: 'Határidő', external_decider: 'Külső döntéshozó' };

export function ProjectView({ data, finance }: { data: ProjectData; finance?: FinanceProps }) {
  const router = useRouter();
  const p = data.project;
  const base = p.kind === 'asztalon' ? '/asztalon' : '/projektek';
  const deleted = !!p.deleted_at;
  const today = budapestDay(new Date());
  const [msg, setMsg] = useState<{ t: 'ok' | 'bad'; m: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [edit, setEdit] = useState(false);

  const call = async (url: string, method: 'POST' | 'PUT', body: unknown, ok?: string) => {
    setBusy(true); setMsg(null);
    const r = await api<{ error?: string }>(url, method, body);
    setBusy(false);
    if (!r.ok) { setMsg({ t: 'bad', m: r.data?.error ?? 'Sikertelen művelet.' }); return false; }
    if (ok) setMsg({ t: 'ok', m: ok });
    router.refresh();
    return true;
  };
  const action = (body: unknown, ok: string) => call(`/api/projects/${p.id}/action`, 'POST', body, ok);

  const formValues: ProjectFormValues = {
    name: p.name, partner: p.partner ?? '', phase: p.phase, priority: p.priority, internal_owner: p.internal_owner, external_decider: p.external_decider,
    ball: p.ball, next_step: p.next_step, next_step_owner: p.next_step_owner, next_step_due: p.next_step_due ?? '', description: p.description,
    genre: p.genre, platforms: (p.platforms ?? []).join(', '), business_model: p.business_model, arctavia_role: p.arctavia_role,
    strategic_fit: p.strategic_fit?.toString() ?? '', deal_probability: p.deal_probability?.toString() ?? '', market_evidence: p.market_evidence,
    keywords: (p.keywords ?? []).join(', '), partner_domains: (p.partner_domains ?? []).join(', '),
  };

  // --- új döntés / teendő / emlékeztető / jegyzet állapotai
  const [dec, setDec] = useState({ title: '', decider: p.external_decider || '', owner: p.internal_owner || '', due: '', side: p.ball });
  const [todo, setTodo] = useState({ title: '', owner: '', due: '' });
  const [rem, setRem] = useState({ target: 'project:' + p.id, title: '', at: '', rec: 'egyszeri' as Reminder['recurrence'] });
  const [note, setNote] = useState('');
  const openTodos = data.todos.filter((t) => !t.done_at);
  const links = [...new Map(data.threads.flatMap((t) => t.links ?? []).map((l) => [l.url, l])).values()].slice(0, 12);

  return (
    <div className="stack">
      <nav className="jumpnav" aria-label="Ugrás" data-testid="jumpnav">
        <a href="#sec-attekintes">Áttekintés</a>
        <a href="#sec-dontesek">Döntések{data.decisions.filter((d) => d.status === 'nyitott').length ? ` · ${data.decisions.filter((d) => d.status === 'nyitott').length}` : ''}</a>
        <a href="#sec-teendok">Teendők{openTodos.length ? ` · ${openTodos.length}` : ''}</a>
        {(data.ps || data.evaluation) && <a href="#sec-ertekeles">Publisher Score · {data.ps ? psBand(data.ps) : 'vár'}</a>}
        <a href="#piacelemzes">Piacelemzés</a>
        {finance && <a href="#sec-penzugy">Pénzügy</a>}
        <a href="#sec-levelek">Levelek · {data.threads.length}</a>
        <a href="#sec-idovonal">Idővonal</a>
      </nav>
      <div id="sec-attekintes" />
      {msg && <div className={`alert ${msg.t}`} role={msg.t === 'bad' ? 'alert' : 'status'}>{msg.m}</div>}
      {deleted && (
        <div className="alert warn row" data-testid="trash-banner">A projekt a kukában van ({fmtDateTime(p.deleted_at)}). <span className="spacer" />
          <button className="btn small" disabled={busy} onClick={() => action({ type: 'restore' }, 'Visszaállítva.')} data-testid="restore">Visszaállítás</button></div>
      )}

      {!deleted && (data.suggestions ?? []).map((sg) => {
        const cur: Record<string, string> = { ball: BALL_LABEL[p.ball], next_step: p.next_step || '—', next_step_owner: p.next_step_owner || '—', next_step_due: p.next_step_due ? fmtDate(p.next_step_due) : '—', external_decider: p.external_decider || '—' };
        const show = (k: string, v: string) => (k === 'ball' ? BALL_LABEL[v as keyof typeof BALL_LABEL] ?? v : k === 'next_step_due' ? fmtDate(v) : v);
        return (
          <section key={sg.id} className="dontes stack" data-testid="suggestion">
            <div className="bold">Javaslat a levél alapján</div>
            <div className="tiny muted">{sg.subject ? <>Levél: {sg.thread_id ? <Link href={`/levelek/${sg.thread_id}`}>{sg.subject}</Link> : sg.subject} · </> : ''}{fmtDateTime(sg.created_at)}</div>
            <dl className="kv small">{Object.entries(sg.changes).map(([k, v]) => <Fragment key={k}><dt>{FIELD_LABEL[k] ?? k}</dt><dd><s className="muted">{cur[k]}</s> → <b>{show(k, v)}</b></dd></Fragment>)}</dl>
            {sg.reason && <div className="small">{sg.reason}</div>}
            <div className="row">
              <button className="btn small primary" disabled={busy} onClick={() => call(`/api/suggestions/${sg.id}`, 'POST', { accept: true }, 'Módosítás elfogadva.')} data-testid="suggestion-accept">Elfogadom</button>
              <button className="btn small" disabled={busy} onClick={() => call(`/api/suggestions/${sg.id}`, 'POST', { accept: false }, 'Javaslat elvetve.')}>Elvetem</button>
            </div>
            <p className="tiny muted" style={{ margin: 0 }}>Az AI javasolta; elfogadásig semmi nem változik.</p>
          </section>
        );
      })}

      {!deleted && p.deal_health === 'romlik' && (
        <section className="alert warn stack" data-testid="deal-warning">
          <div className="bold">⚠ Romló deal</div>
          <div className="small">{p.deal_issue}</div>
          {p.deal_quote && <div className="small muted">„{p.deal_quote}”</div>}
          <div className="tiny muted">Az AI jelezte a levelek alapján{p.deal_flagged_at ? ` (${fmtDateTime(p.deal_flagged_at)})` : ''}. A kérdés a Döntések között van – ha eldöntöttétek, jelöld kezeltnek.</div>
          <div className="row"><button className="tbtn sub" disabled={busy} onClick={() => action({ type: 'deal_ok' }, 'Jelzés lezárva.')} data-testid="deal-ok">Kezeltük</button></div>
        </section>
      )}

      <section className="card stack">
        <div className="row"><span className={`ball ${p.ball}`} data-testid="ball">Labda: {BALL_LABEL[p.ball]}</span>
          <span className="badge">{STATUS_LABEL[p.status]}</span>
          {p.priority !== 'fontos' && <span className="badge" style={{ color: p.priority === 'surgos' ? 'var(--bad)' : 'var(--muted)' }}>{PRIORITY_LABEL[p.priority]}</span>}
          <span className="spacer" />{!deleted && <button className="btn small" onClick={() => setEdit(true)}>Szerkesztés</button>}</div>
        <dl className="kv">
          {/* üres mezőt nem mutatunk – mobilon így rövidebb; a Szerkesztésben minden mező elérhető */}
          {p.partner && <><dt>Partner</dt><dd>{p.partner}</dd></>}
          {p.phase && <><dt>Fázis</dt><dd>{p.phase}</dd></>}
          {p.internal_owner && <><dt>Belső felelős</dt><dd>{p.internal_owner}</dd></>}
          {p.external_decider && <><dt>Külső döntéshozó</dt><dd data-testid="decider">{p.external_decider}</dd></>}
          <dt>Következő lépés</dt><dd>{p.next_step || '—'}{p.next_step_owner ? ` (${p.next_step_owner})` : ''}</dd>
          {p.next_step_due && <><dt>Határidő</dt><dd data-testid="due" className={p.next_step_due < today ? 'late' : ''}>{fmtDate(p.next_step_due)}{p.next_step_due < today ? ' – lejárt' : ''}</dd></>}
          <dt>Utolsó érdemi mozgás</dt><dd>{fmtDateTime(p.activity_at)}</dd>
        </dl>
        {(p.genre || (p.platforms ?? []).length > 0) && <div className="small muted">{[p.genre, (p.platforms ?? []).join(', '), p.business_model === 'f2p' ? 'F2P' : 'prémium'].filter(Boolean).join(' · ')}</div>}
        {p.description && <p className="small" style={{ margin: 0, whiteSpace: 'pre-wrap' }}>{p.description}</p>}
        {links.length > 0 && (
          <div className="row small" data-testid="project-links" style={{ flexWrap: 'wrap', gap: 10 }}>
            {links.map((l) => <a key={l.url} className="lnk" href={l.url} target="_blank" rel="noreferrer noopener">{l.label}</a>)}
          </div>
        )}
        {p.auto_created && <div className="tiny muted">Az AI hozta létre, mert érdeklődve válaszoltunk a megkeresésre.</div>}
      </section>

      {(data.ps || data.evaluation) && (
        <section className="stack" style={{ gap: 6 }}>
          <h2 className="section-title" id="sec-ertekeles">Publisher Score</h2>
          <div className="card row" style={{ gap: 8 }} data-testid="project-ps">
            <PsBadge ps={data.ps ?? null} />
            {data.ps ? <span className="small">{screenName(data.ps.stage)}: {prescreenLabel(data.ps.prescreen)} · adatbizalom {data.ps.trust}/100 · <a className="lnk" href={`/levelek/${data.ps.threadId}`}>részletek és döntés a levelezésnél</a></span>
              : <span className="small muted">Még nincs – a Claude a következő futáskor pontozza.</span>}
          </div>
          {data.evaluation && <div className="card"><EvaluationPanel e={data.evaluation} threadId={data.evaluation.thread_id} /></div>}
        </section>
      )}
      <MarketAnalysis projectId={p.id} analyses={data.analyses ?? []} readOnly={deleted} />

      <h2 className="section-title" id="sec-dontesek">Döntések</h2>
      {data.decisions.length === 0 && <div className="small muted">Nincs rögzített döntés.</div>}
      {data.decisions.map((d) => (
        <div key={d.id} className="card small" data-testid="decision" style={{ opacity: d.status === 'nyitott' ? 1 : 0.6 }}>
          <div className="bold">{(d as { source?: string }).source === 'ai' && <span className="badge" style={{ marginRight: 6 }}>AI kérdése</span>}{d.title}</div>
          <div>Dönt: <b>{d.decider || 'nincs megadva'}</b> · {BALL_LABEL[d.side]}{d.owner ? ` · felelős: ${d.owner}` : ''}
            {d.due && <> · <span className={d.status === 'nyitott' && d.due < today ? 'late' : ''}>{fmtDate(d.due)}</span></>}</div>
          {d.status !== 'nyitott' ? <div className="muted">{d.status === 'eldontve' ? 'Eldöntve' : 'Elvetve'}{d.outcome ? `: ${d.outcome}` : ''}</div> : !deleted && (
            <div className="row" style={{ marginTop: 6 }}>
              <button className="btn small" disabled={busy} onClick={() => { const o = prompt('Mi lett a döntés? (nem kötelező)'); if (o !== null) call(`/api/decisions/${d.id}`, 'POST', { status: 'eldontve', outcome: o }, 'Döntés rögzítve.'); }}>Eldöntve</button>
              <button className="btn small ghost" disabled={busy} onClick={() => call(`/api/decisions/${d.id}`, 'POST', { status: 'elvetve', outcome: '' }, 'Döntés elvetve.')}>Elvetve</button>
            </div>
          )}
        </div>
      ))}
      {!deleted && (
        <details className="box card"><summary>+ Új döntés</summary>
          <div className="stack" style={{ marginTop: 8 }}>
            <input type="text" aria-label="Miről kell dönteni?" placeholder="Miről kell dönteni?" value={dec.title} onChange={(e) => setDec({ ...dec, title: e.target.value })} />
            <div className="grid2"><input type="text" aria-label="Ki dönt?" placeholder="Ki dönt?" value={dec.decider} onChange={(e) => setDec({ ...dec, decider: e.target.value })} />
              <input type="text" aria-label="Belső felelős" placeholder="Belső felelős" value={dec.owner} onChange={(e) => setDec({ ...dec, owner: e.target.value })} /></div>
            <div className="grid2"><input type="date" aria-label="Határidő" value={dec.due} onChange={(e) => setDec({ ...dec, due: e.target.value })} />
              <select aria-label="Kinél van?" value={dec.side} onChange={(e) => setDec({ ...dec, side: e.target.value as typeof dec.side })}>{Object.entries(BALL_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div>
            <button className="btn primary" disabled={busy || !dec.title.trim()} onClick={async () => { if (await call(`/api/projects/${p.id}/decisions`, 'POST', { ...dec, due: dec.due || null }, 'Döntés felvéve.')) setDec({ ...dec, title: '', due: '' }); }}>Döntés felvétele</button>
          </div>
        </details>
      )}

      <h2 className="section-title" id="sec-teendok">Teendők ({openTodos.length} nyitott)</h2>
      {data.todos.map((t) => (
        <div key={t.id} className="card checkline" data-testid="todo">
          <input type="checkbox" aria-label={`Kész: ${t.title}`} checked={!!t.done_at} disabled={busy || deleted} onChange={(e) => call(`/api/todos/${t.id}`, 'PUT', { done: e.target.checked })} />
          <div style={{ flex: 1, textDecoration: t.done_at ? 'line-through' : undefined }}>
            <div>{t.title}</div>
            <div className="tiny muted">{t.owner || 'nincs felelős'}{t.due_at && <> · <span className={!t.done_at && new Date(t.due_at) < new Date() ? 'late' : ''}>{fmtDateTime(t.due_at)}</span></>}</div>
          </div>
          {!deleted && <button className="btn small ghost" aria-label={`Teendő törlése: ${t.title}`} disabled={busy} onClick={() => confirm('Törlöd a teendőt?') && call(`/api/todos/${t.id}`, 'PUT', { deleted: true })}>✕</button>}
        </div>
      ))}
      {!deleted && (
        <details className="box card"><summary>+ Új teendő</summary>
          <div className="stack" style={{ marginTop: 8 }}>
            <input type="text" aria-label="Teendő" placeholder="Teendő" value={todo.title} onChange={(e) => setTodo({ ...todo, title: e.target.value })} />
            <div className="grid2"><input type="text" aria-label="Felelős" placeholder="Felelős" value={todo.owner} onChange={(e) => setTodo({ ...todo, owner: e.target.value })} />
              <input type="datetime-local" aria-label="Határidő" value={todo.due} onChange={(e) => setTodo({ ...todo, due: e.target.value })} /></div>
            <button className="btn primary" disabled={busy || !todo.title.trim()} onClick={async () => { if (await call('/api/todos', 'POST', { projectId: p.id, title: todo.title, owner: todo.owner, dueAt: localToIso(todo.due) }, 'Teendő felvéve.')) setTodo({ title: '', owner: '', due: '' }); }}>Teendő felvétele</button>
          </div>
        </details>
      )}

      <h2 className="section-title">Emlékeztetők</h2>
      {data.reminders.length === 0 && <div className="small muted">Nincs emlékeztető.</div>}
      {data.reminders.map((r) => (
        <div key={r.id} className="card small row" data-testid="reminder">
          <div style={{ flex: 1 }}><div className="bold">{r.title || 'Emlékeztető'}</div>
            <div className="muted">{r.status === 'aktiv' ? `Következő: ${fmtDateTime(r.next_at)}` : 'Lefutott'} · {RECURRENCE_LABEL[r.recurrence]}{r.target_type === 'todo' ? ' · teendőhöz' : ''}</div></div>
          {!deleted && <>
            <button className="btn small" disabled={busy} onClick={() => {
              const from = Math.max(Date.now(), new Date(r.next_at).getTime());
              call(`/api/reminders/${r.id}`, 'PUT', { nextAt: new Date(from + 864e5).toISOString() }, 'Elhalasztva 1 nappal.');
            }}>+1 nap</button>
            <button className="btn small ghost" disabled={busy} aria-label="Emlékeztető törlése" onClick={() => call(`/api/reminders/${r.id}`, 'PUT', { delete: true }, 'Emlékeztető törölve.')}>✕</button>
          </>}
        </div>
      ))}
      {!deleted && (
        <details className="box card"><summary>+ Új emlékeztető</summary>
          <div className="stack" style={{ marginTop: 8 }}>
            <select aria-label="Mihez?" value={rem.target} onChange={(e) => setRem({ ...rem, target: e.target.value })}>
              <option value={'project:' + p.id}>A projekthez</option>
              {openTodos.map((t) => <option key={t.id} value={'todo:' + t.id}>Teendő: {t.title}</option>)}
            </select>
            <input type="text" aria-label="Szöveg" placeholder="Mire emlékeztessen?" value={rem.title} onChange={(e) => setRem({ ...rem, title: e.target.value })} />
            <div className="grid2"><input type="datetime-local" aria-label="Időpont" value={rem.at} onChange={(e) => setRem({ ...rem, at: e.target.value })} />
              <select aria-label="Ismétlődés" value={rem.rec} onChange={(e) => setRem({ ...rem, rec: e.target.value as Reminder['recurrence'] })}>{Object.entries(RECURRENCE_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div>
            <p className="tiny muted" style={{ margin: 0 }}>Az emlékeztetőt a szerver küldi (akkor is, ha az app nincs megnyitva); értesítés a 🔔 alatt, és push, ha be van kapcsolva.</p>
            <button className="btn primary" disabled={busy || !rem.at} onClick={async () => {
              const [targetType, targetId] = rem.target.split(':');
              if (await call('/api/reminders', 'POST', { targetType, targetId, title: rem.title, nextAt: localToIso(rem.at), recurrence: rem.rec }, 'Emlékeztető beállítva.')) setRem({ ...rem, title: '', at: '' });
            }} data-testid="reminder-save">Beállítás</button>
          </div>
        </details>
      )}

      <div id="sec-penzugy" />
      {finance && <FinanceEditor {...finance} readOnly={deleted} />}

      <h2 className="section-title" id="sec-levelek">Kapcsolt levelek ({data.threads.length})</h2>
      {data.threads.length === 0 && <div className="small muted">Nincs kapcsolt levél. A Levelek fülön egy levelezést projekthez lehet kapcsolni.</div>}
      {data.threads.map((t) => (
        <Link key={t.id} href={`/levelek/${t.id}`} className="card small" style={{ textDecoration: 'none' }}>
          <div className="ellipsis bold">{t.subject}</div><div className="tiny muted">{fmtShort(t.last_message_at)}</div></Link>
      ))}

      <h2 className="section-title" id="sec-idovonal">Idővonal</h2>
      {!deleted && (
        <div className="row" style={{ alignItems: 'stretch' }}>
          <input type="text" aria-label="Jegyzet" placeholder="Jegyzet hozzáadása…" value={note} onChange={(e) => setNote(e.target.value)} style={{ flex: 1 }} />
          <button className="btn" disabled={busy || !note.trim()} onClick={async () => { if (await call(`/api/projects/${p.id}/notes`, 'POST', { text: note })) setNote(''); }}>Mentés</button>
        </div>
      )}
      <ul className="timeline">
        {data.events.map((e) => (
          <li key={e.id} className={e.substantive ? 'sub' : ''}>
            <div className="tiny muted">{fmtDateTime(e.at)} · {EVENT_LABEL[e.kind] ?? e.kind}{e.user_name ? ` · ${e.user_name}` : ''}</div>
            <div style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{e.text}</div>
            {!deleted && e.data?.auto === true && !!e.data.before && !e.data.undone && (
              <button className="tbtn sub" style={{ marginTop: 4, minHeight: 30 }} disabled={busy} data-testid="undo-tracking"
                onClick={() => action({ type: 'undo', eventId: e.id }, 'Visszavonva.')}>Visszavonás</button>
            )}
            {e.data?.undone === true && <div className="tiny muted">visszavonva</div>}
          </li>
        ))}
      </ul>

      {!deleted && (
        <section className="card stack">
          <div className="bold">Projekt állapota</div>
          {p.kind === 'asztalon' && p.status === 'aktiv' && (
            <button className="btn primary" disabled={busy} data-testid="convert" onClick={async () => {
              if (confirm('Jóváhagyod, hogy ez a lehetőség futó projekt legyen? Az előzmények és az elemzés megmaradnak.') && await action({ type: 'convert', confirm: true }, 'Futó projekt lett.')) router.push(`/projektek/${p.id}`);
            }}>Jóváhagyás: futó projekt lesz</button>
          )}
          <div className="row">
            {p.status === 'aktiv' ? <>
              <button className="btn small" disabled={busy} onClick={() => action({ type: 'status', status: 'lezart' }, 'Lezárva.')}>Lezárás</button>
              <button className="btn small" disabled={busy} onClick={() => action({ type: 'status', status: 'archivalt' }, 'Archiválva.')}>Archiválás</button>
              {p.kind === 'asztalon' && <button className="btn small" disabled={busy} onClick={() => action({ type: 'status', status: 'elvetett' }, 'Elvetve.')}>Elvetés</button>}
            </> : <button className="btn small" disabled={busy} onClick={() => action({ type: 'status', status: 'aktiv' }, 'Újranyitva.')}>Újranyitás</button>}
            <span className="spacer" />
            <button className="btn small danger" disabled={busy} data-testid="trash" onClick={async () => {
              if (confirm('Kukába teszed? Bármikor visszaállítható; az emlékeztetői leállnak, a levélkapcsolatok megmaradnak.') && await action({ type: 'trash' }, 'Kukába téve.')) router.push(`${base}?f=kuka`);
            }}>Kukába</button>
          </div>
        </section>
      )}
      {edit && <ProjectForm kind={p.kind} initial={formValues} projectId={p.id} onClose={() => setEdit(false)} />}
      <p className="tiny muted">Létrehozva: {fmtDateTime(p.created_at)}{p.converted_at ? ` · futó projekt lett: ${fmtDateTime(p.converted_at)}` : ''}</p>
    </div>
  );
}
