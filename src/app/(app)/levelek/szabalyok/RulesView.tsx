'use client';
import { useRouter } from 'next/navigation';
import { Status } from '@/components/Toggle';
import { useState } from 'react';
import { api } from '@/components/api';
import { CATEGORIES, CAT_LABEL, type Category } from '@/lib/autonomy-categories';
import { fmtDateTime } from '@/lib/time';

type Rule = { id: string; text: string; scope: string; exceptions: string; kind: 'vallalati' | 'szemelyes'; owner_id: string | null; owner_name: string | null; status: string; version: number;
  proposed_by: string; approved_by_name: string | null; approved_at: string | null; updated_at: string;
  evidence?: { kind: string; id: string; quote: string; threadId: string | null; subject: string }[]; conflicts?: { ruleId: string; quote: string; newQuote: string; explanation: string; ruleText: string }[] };
type Side = { id: string; text: string; scope: string; version: number; quote: string };
type Conflict = { id: string; categories: string[]; explanation: string; source: string; created_at: string; a: Side; b: Side };
const catText = (cats: string[]) => cats.length >= CATEGORIES.length ? 'minden téma' : cats.map((c) => CAT_LABEL[c as Category] ?? c).join(', ');
type Version = { version: number; text: string; scope: string; exceptions: string; status: string; changed_by_name: string | null; changed_at: string };
const STATUS: Record<string, [string, string]> = { aktiv: ['Aktív', 'b-ok'], inaktiv: ['Kikapcsolva', 'b-muted'], javaslat: ['Javaslat', 'b-warn'] };

/**
 * 5.2 szabálytár: közös (Arctavia – minden választervnél, csak admin aktiválja/módosítja) és személyes (a saját kéréseidnél).
 * Minden változás új verzió; korábbi verzió visszaállítható.
 */
export function RulesView({ rules, conflicts = [], admin, userId }: { rules: Rule[]; conflicts?: Conflict[]; admin: boolean; userId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ t: string; k: string } | null>(null);
  const [nw, setNw] = useState({ text: '', scope: '', exceptions: '', kind: admin ? 'vallalati' : 'szemelyes' as 'vallalati' | 'szemelyes' });
  const [edit, setEdit] = useState<{ id: string; text: string; scope: string; exceptions: string; version: number } | null>(null);
  const [versions, setVersions] = useState<{ id: string; list: Version[] } | null>(null);
  const call = async (url: string, method: 'POST' | 'PUT', body: unknown, done: string) => {
    setBusy(true); setMsg(null);
    const r = await api<{ error?: string }>(url, method, body);
    setBusy(false);
    setMsg(r.ok ? { t: done, k: 'ok' } : { t: r.data?.error ?? 'Nem sikerült.', k: 'bad' });
    if (r.ok) router.refresh();
    return r.ok;
  };
  const may = (r: Rule) => r.kind === 'vallalati' ? admin : r.owner_id === userId;
  const showVersions = async (id: string) => {
    if (versions?.id === id) { setVersions(null); return; }
    const r = await api<{ versions: Version[] }>(`/api/rules/${id}`);
    if (r.ok) setVersions({ id, list: r.data.versions });
  };
  const group = (kind: 'vallalati' | 'szemelyes') => rules.filter((r) => r.kind === kind);
  const editRule = (id: string) => {
    const r = rules.find((x) => x.id === id);
    if (!r) return;
    setEdit({ id: r.id, text: r.text, scope: r.scope, exceptions: r.exceptions, version: r.version });
    setTimeout(() => document.getElementById(`rule-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 50);
  };
  const side = (n: string, x: Side) => (
    <div className="small"><b>{n} szabály</b>{x.scope ? <span className="muted"> ({x.scope})</span> : null}: {x.text}
      <div className="tiny muted">Ütköző rész: „{x.quote}”</div></div>
  );
  const conflictCard = (k: Conflict) => (
    <li key={k.id} className="card stack" style={{ gap: 6, borderColor: 'var(--warn, #c80)' }} data-testid="rule-conflict">
      <div>{k.explanation}</div>
      {side('1.', k.a)}
      {side('2.', k.b)}
      <div className="tiny b-warn">Amíg nem döntesz, ezekben a témákban nem megy ki levél magától: {catText(k.categories)}.</div>
      {admin ? <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
        <button className="tbtn sub" disabled={busy} data-testid="conflict-a-off" onClick={() => { if (confirm('Kikapcsolod az 1. szabályt?')) call(`/api/rules/conflicts/${k.id}`, 'POST', { action: 'a_ki' }, 'Az 1. szabály kikapcsolva – az ütközés megoldva.'); }}>1. kikapcsolása</button>
        <button className="tbtn sub" disabled={busy} data-testid="conflict-b-off" onClick={() => { if (confirm('Kikapcsolod a 2. szabályt?')) call(`/api/rules/conflicts/${k.id}`, 'POST', { action: 'b_ki' }, 'A 2. szabály kikapcsolva – az ütközés megoldva.'); }}>2. kikapcsolása</button>
        <button className="tbtn sub" disabled={busy} data-testid="conflict-edit-a" onClick={() => editRule(k.a.id)}>1. átírása</button>
        <button className="tbtn sub" disabled={busy} data-testid="conflict-edit-b" onClick={() => editRule(k.b.id)}>2. átírása</button>
        <button className="tbtn sub" disabled={busy} data-testid="conflict-dismiss" onClick={() => call(`/api/rules/conflicts/${k.id}`, 'POST', { action: 'nem_utkozes' }, 'Rendben – nem ütközik, az önálló küldés folytatódik.')}>Nem ütközik</button>
      </div> : <div className="tiny muted">Az admin dönt róla.</div>}
    </li>
  );
  const ruleRow = (r: Rule) => {
    const [label] = STATUS[r.status] ?? STATUS.inaktiv;
    const waitsAdmin = r.kind === 'vallalati' && r.status === 'javaslat';
    return (
      <li key={r.id} id={`rule-${r.id}`} className="card stack" style={{ gap: 6 }} data-testid="rule">
        {edit?.id === r.id ? <>
          <textarea rows={2} style={{ minHeight: 76 }} maxLength={500} aria-label="Szabály" value={edit.text} onChange={(e) => setEdit({ ...edit, text: e.target.value })} />
          <input type="text" maxLength={200} aria-label="Mikor érvényes" placeholder="Mikor érvényes (pl. VR-pitch)" value={edit.scope} onChange={(e) => setEdit({ ...edit, scope: e.target.value })} />
          <input type="text" maxLength={300} aria-label="Kivétel" placeholder="Kivétel (nem kötelező)" value={edit.exceptions} onChange={(e) => setEdit({ ...edit, exceptions: e.target.value })} />
          <div className="row" style={{ gap: 6 }}><button className="tbtn sub" onClick={() => setEdit(null)}>Mégse</button><span className="spacer" />
            <button className="tbtn" disabled={busy} onClick={async () => { if (await call(`/api/rules/${r.id}`, 'PUT', { text: edit.text, scope: edit.scope, exceptions: edit.exceptions, expectVersion: edit.version }, 'Mentve (új verzió).')) setEdit(null); }} data-testid="rule-edit-save">Mentés</button></div>
        </> : <>
          <div className="row" style={{ gap: 6 }}><Status kind={r.status === 'aktiv' ? 'fut' : r.status === 'javaslat' ? 'var' : 'ki'} testid="rule-status">{label}</Status>{r.proposed_by === 'ai' && r.status === 'javaslat' && <span className="badge b-info">AI-javaslat</span>}
            <span className="spacer" /><span className="tiny muted">v{r.version}</span></div>
          <div>{r.text}</div>
          {(r.scope || r.exceptions) && <div className="small muted">{r.scope ? `Mikor: ${r.scope}` : ''}{r.scope && r.exceptions ? ' · ' : ''}{r.exceptions ? `Kivéve: ${r.exceptions}` : ''}</div>}
          <div className="tiny muted">{r.owner_name ? `${waitsAdmin ? 'Javasolta' : 'Létrehozta'}: ${r.owner_name}` : ''}{r.approved_by_name && r.status === 'aktiv' ? ` · jóváhagyta: ${r.approved_by_name}${r.approved_at ? `, ${fmtDateTime(r.approved_at)}` : ''}` : ''}</div>
          {waitsAdmin && !admin && <div className="tiny muted">Az admin jóváhagyására vár.</div>}
          {r.status === 'javaslat' && !!r.evidence?.length && <div className="stack tiny" style={{ gap: 2 }} data-testid="rule-evidence">
            <span className="muted">Ezekből a javításokból (ismétlődő {r.evidence.length} eset):</span>
            {r.evidence.map((e) => <span key={e.id}>{e.threadId ? <a href={`/levelek/${e.threadId}`}>{e.subject}</a> : e.subject} – {e.kind === 'edit' ? 'kézi átírás' : 'utasítás'}: „{e.quote}”</span>)}
          </div>}
          {r.status === 'javaslat' && !!r.conflicts?.length && <div className="stack tiny b-warn" style={{ gap: 2 }} data-testid="rule-suggestion-conflict">
            {r.conflicts.map((c) => <span key={c.ruleId}>⚠️ Ütközik ezzel: „{c.ruleText}” – {c.explanation} Ha bekapcsolod, a két szabály ütközését el kell döntened, addig az érintett témákban nem megy ki levél magától.</span>)}
          </div>}
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            {may(r) && r.status !== 'aktiv' && <button className="tbtn" disabled={busy} onClick={() => call(`/api/rules/${r.id}`, 'POST', { action: 'aktiv' }, 'Bekapcsolva.')} data-testid="rule-on">{waitsAdmin ? 'Jóváhagyás' : 'Bekapcsolás'}</button>}
            {may(r) && r.status === 'aktiv' && <button className="tbtn sub" disabled={busy} onClick={() => call(`/api/rules/${r.id}`, 'POST', { action: 'inaktiv' }, 'Kikapcsolva.')} data-testid="rule-off">Kikapcsolás</button>}
            {may(r) && <button className="tbtn sub" disabled={busy} onClick={() => setEdit({ id: r.id, text: r.text, scope: r.scope, exceptions: r.exceptions, version: r.version })} data-testid="rule-edit">Szerkesztés</button>}
            {may(r) && r.status === 'javaslat' && <button className="tbtn sub" disabled={busy} onClick={() => call(`/api/rules/${r.id}`, 'POST', { action: 'elvet' }, 'Elvetve.')}>Elvetés</button>}
            <button className="tbtn sub" onClick={() => showVersions(r.id)} data-testid="rule-versions">Előzmények</button>
          </div>
          {versions?.id === r.id && <div className="stack small" style={{ gap: 4 }}>
            {versions.list.map((v) => <div key={v.version} className="tiny"><b>v{v.version}</b> · {fmtDateTime(v.changed_at)}{v.changed_by_name ? ` · ${v.changed_by_name}` : ''} · {STATUS[v.status]?.[0] ?? v.status}: {v.text}
              {may(r) && v.version !== r.version && <button className="tbtn sub" style={{ minHeight: 24, marginLeft: 6 }} disabled={busy} onClick={() => call(`/api/rules/${r.id}`, 'POST', { action: 'restore', version: v.version }, `Visszaállítva a v${v.version} szövegére.`)}>Visszaállítás</button>}</div>)}
          </div>}
        </>}
      </li>
    );
  };
  return (
    <div className="stack">
      <div className="card small muted">A szabályokat a választervek írásakor a chat (Claude) és – API módban – az app is figyelembe veszi. Sorrend: az Arctavia kötelező szabályai (pl. nincs ígéret, nincs kitalált szám) &gt; közös szabály &gt; a levélre jogosult ember utasítása &gt; személyes stílus. A szabály soha nem küld levelet.</div>
      {msg && <div className={`alert ${msg.k} small`} role="status">{msg.t}</div>}
      {conflicts.length > 0 && <>
        <div className="section-title" data-testid="rule-conflicts">⚠️ Ütköző szabályok ({conflicts.length})</div>
        <ul className="stack" style={{ listStyle: 'none', padding: 0, margin: 0 }}>{conflicts.map(conflictCard)}</ul>
      </>}
      <div className="section-title">Közös szabályok (Arctavia)</div>
      {group('vallalati').length ? <ul className="stack" style={{ listStyle: 'none', padding: 0, margin: 0 }}>{group('vallalati').map(ruleRow)}</ul> : <div className="small muted">Még nincs közös szabály.</div>}
      <div className="section-title">Saját szabályaim</div>
      {group('szemelyes').length ? <ul className="stack" style={{ listStyle: 'none', padding: 0, margin: 0 }}>{group('szemelyes').map(ruleRow)}</ul> : <div className="small muted">Még nincs saját szabályod.</div>}
      <div className="section-title">Új szabály</div>
      <div className="card stack" style={{ gap: 6 }} data-testid="rule-new">
        <textarea rows={2} style={{ minHeight: 76 }} maxLength={500} aria-label="Új szabály" placeholder="Pl. „VR-pitchnél mindig kérj Steam- vagy Meta-store linket”" value={nw.text} onChange={(e) => setNw({ ...nw, text: e.target.value })} data-testid="rule-new-text" />
        <input type="text" maxLength={200} aria-label="Mikor érvényes" placeholder="Mikor érvényes (nem kötelező)" value={nw.scope} onChange={(e) => setNw({ ...nw, scope: e.target.value })} />
        <input type="text" maxLength={300} aria-label="Kivétel" placeholder="Kivétel (nem kötelező)" value={nw.exceptions} onChange={(e) => setNw({ ...nw, exceptions: e.target.value })} />
        <select aria-label="Fajta" value={nw.kind} onChange={(e) => setNw({ ...nw, kind: e.target.value as 'vallalati' | 'szemelyes' })} data-testid="rule-new-kind">
          <option value="vallalati">{admin ? 'Közös (mindenkinél érvényes)' : 'Közös – javaslat az adminnak'}</option>
          <option value="szemelyes">Saját (csak az én kéréseimnél)</option>
        </select>
        <div className="row"><span className="spacer" /><button className="tbtn" disabled={busy || nw.text.trim().length < 5} data-testid="rule-new-save"
          onClick={async () => { if (await call('/api/rules', 'POST', nw, nw.kind === 'vallalati' && !admin ? 'Javaslat elküldve az adminnak.' : 'Szabály mentve és bekapcsolva.')) setNw({ ...nw, text: '', scope: '', exceptions: '' }); }}>Mentés</button></div>
      </div>
    </div>
  );
}
