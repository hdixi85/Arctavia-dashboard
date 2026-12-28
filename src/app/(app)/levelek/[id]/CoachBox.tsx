'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/components/api';
import { fmtDateTime } from '@/lib/time';

type Item = { id: string; user_name: string; text: string; status: string; answer: string; result: { threadId: string; ok: boolean; version?: number; reason?: string }[];
  created_at: string; answered_at: string | null; draft_version: number | null; mine: boolean; thread_id: string | null };
type Suggestion = { id: string; text: string; scope: string; exceptions: string; kind: string; source_request_id: string | null };
type Version = { version: number; body: string; source: string; summary: string; editor: string | null; created_at: string };

const STATUS: Record<string, [string, string]> = { var: ['Feldolgozásra vár', 'b-muted'], kesz: ['Kész', 'b-ok'], hiba: ['Nem sikerült', 'b-warn'], visszavonva: ['Visszavonva', 'b-muted'] };
const SOURCE: Record<string, string> = { coach: 'AI (kérésre)', ember: 'kézi szerkesztés', ai: 'AI', '': '' };

/**
 * 5.2 „Mit változtassak?” – a kártyán többkörös kérés a választervhez. A kérést a chat (Claude) dolgozza fel a következő
 * ütemezett futáskor; új tervezet-verzió készül, levél NEM megy ki. „Mindig / mostantól” kérésnél szabályjavaslat jön.
 */
export function CoachBox({ threadId, items, suggestions, history, quick, admin, canAsk }: {
  threadId: string; items: Item[]; suggestions: Suggestion[]; history: Version[]; quick: string[]; admin: boolean; canAsk: boolean;
}) {
  const router = useRouter();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ t: string; k: string } | null>(null);
  const mineReq = new Set(items.filter((i) => i.mine).map((i) => i.id));
  const send = async (t: string) => {
    if (t.trim().length < 2) return;
    setBusy(true); setMsg(null);
    const r = await api<{ error?: string }>(`/api/threads/${threadId}/coach`, 'POST', { text: t });
    setBusy(false);
    if (!r.ok) { setMsg({ t: r.data?.error ?? 'Nem sikerült.', k: 'bad' }); return; }
    setText(''); setMsg({ t: 'Rögzítve. A következő feldolgozáskor elkészül az új változat – addig nem megy ki semmi.', k: 'ok' }); router.refresh();
  };
  const cancel = async (id: string) => {
    setBusy(true); const r = await api<{ error?: string }>(`/api/coach/${id}`, 'DELETE'); setBusy(false);
    if (!r.ok) setMsg({ t: r.data?.error ?? 'Nem sikerült.', k: 'bad' }); router.refresh();
  };
  const decide = async (id: string, action: 'kozos' | 'sajat' | 'elvet', done: string) => {
    setBusy(true); const r = await api<{ error?: string }>(`/api/rules/${id}`, 'POST', { action }); setBusy(false);
    setMsg(r.ok ? { t: done, k: 'ok' } : { t: r.data?.error ?? 'Nem sikerült.', k: 'bad' }); router.refresh();
  };
  const mine = (i: Item) => i.result.find((x) => x.threadId === threadId);
  return (
    <section className="card stack" style={{ gap: 8 }} data-testid="coach-box">
      <b className="small">Mit változtassak?</b>
      {items.length > 0 && (
        <div className="stack" style={{ gap: 6 }} data-testid="coach-items">
          {items.map((i) => {
            const [label, cls] = STATUS[i.status] ?? STATUS.var;
            const r = mine(i);
            return (
              <div key={i.id} className="small" style={{ borderLeft: '3px solid var(--line, #ddd)', paddingLeft: 8 }} data-testid="coach-item">
                <div className="row" style={{ gap: 6 }}><b>{i.user_name}</b>{!i.thread_id && <span className="badge b-info">közös utasítás</span>}<span className={`badge ${cls}`}>{label}</span><span className="spacer" />
                  <span className="tiny muted">{fmtDateTime(i.created_at)}</span></div>
                {i.text.length > 400 ? <details><summary>„{i.text.slice(0, 120)}…” – teljes kérés</summary><div style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{i.text}</div></details> : <div>„{i.text}”</div>}
                {i.answer && <div className="muted">↳ {i.answer}</div>}
                {r && !r.ok && r.reason && <div className="tiny muted">Ennél a levélnél: {r.reason}</div>}
                {r?.ok && r.version && <div className="tiny muted">Új változat: v{r.version}</div>}
                {i.status === 'var' && i.mine && <button className="tbtn sub" style={{ minHeight: 28 }} disabled={busy} onClick={() => cancel(i.id)} data-testid="coach-cancel">Visszavonás</button>}
              </div>
            );
          })}
        </div>
      )}
      {suggestions.map((s) => {
        // a személyes javaslatról csak a gazdája dönt; a közösről a kérés gazdája vagy az admin
        const can = (s.source_request_id != null && mineReq.has(s.source_request_id)) || (admin && s.kind === 'vallalati');
        return (
          <div key={s.id} className="alert info small stack" style={{ gap: 6 }} data-testid="rule-suggestion">
            <div><b>Mostantól mindig így?</b> {s.text}{s.scope ? <span className="muted"> · mikor: {s.scope}</span> : null}{s.exceptions ? <span className="muted"> · kivéve: {s.exceptions}</span> : null}</div>
            {can ? (
              <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                {admin
                  ? <button className="tbtn" disabled={busy} onClick={() => decide(s.id, 'kozos', 'Közös szabályként mentve – mostantól minden választervnél érvényes.')} data-testid="rule-save-common">Mentés közös szabályként</button>
                  : <button className="tbtn" disabled={busy} onClick={() => decide(s.id, 'kozos', 'Javasoltad közösnek – az admin jóváhagyása után érvényes.')} data-testid="rule-propose-common">Javaslom közösnek</button>}
                <button className="tbtn sub" disabled={busy} onClick={() => decide(s.id, 'sajat', 'Saját szabályként mentve – a te kéréseidnél érvényes.')} data-testid="rule-save-own">Mentés saját szabályként</button>
                <button className="tbtn sub" disabled={busy} onClick={() => decide(s.id, 'elvet', 'Elvetve.')} data-testid="rule-dismiss">Elvetés</button>
              </div>
            ) : <div className="tiny muted">A kérés gazdája vagy az admin dönt róla.</div>}
          </div>
        );
      })}
      {msg && <div className={`alert ${msg.k} small`}>{msg.t}</div>}
      {canAsk ? <>
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          {quick.map((qa) => <button key={qa} className="tbtn sub" style={{ minHeight: 30 }} disabled={busy} onClick={() => send(qa)} data-testid="coach-quick">{qa}</button>)}
        </div>
        <textarea rows={2} style={{ minHeight: 76 }} maxLength={1500} placeholder="Pl. „Kérdezz rá a megjelenés dátumára” vagy „Mostantól mindig kérj store linket”" aria-label="Mit változtassak?"
          value={text} onChange={(e) => setText(e.target.value)} data-testid="coach-text" />
        <div className="row"><span className="tiny muted">A következő ütemezett feldolgozáskor (hétköznap 2 óránként, hétvégén naponta egyszer, 9:40-kor) készül el, vagy azonnal, ha a chatben kéred. Semmi nem megy ki jóváhagyás nélkül.</span>
          <span className="spacer" /><button className="tbtn" disabled={busy || text.trim().length < 2} onClick={() => send(text)} data-testid="coach-send">Kérés</button></div>
      </> : <div className="tiny muted">Ehhez a levélhez most nem kérhető változtatás (lezárt vagy belső levelezés).</div>}
      {history.length > 1 && (
        <details className="small" data-testid="draft-history"><summary className="muted">Tervezet változatai ({history.length})</summary>
          <div className="stack" style={{ gap: 6, marginTop: 6 }}>
            {history.map((v) => (
              <details key={v.version} className="tiny"><summary>v{v.version} · {fmtDateTime(v.created_at)}{v.editor ? ` · ${v.editor}` : ''}{SOURCE[v.source] ? ` · ${SOURCE[v.source]}` : ''}{v.summary ? ` – ${v.summary}` : ''}</summary>
                <pre style={{ whiteSpace: 'pre-wrap', margin: '4px 0 0', fontFamily: 'inherit' }}>{v.body}</pre></details>
            ))}
          </div>
        </details>
      )}
    </section>
  );
}
