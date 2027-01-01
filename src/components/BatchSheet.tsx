'use client';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { api, newKey } from './api';
import { type Outcome, type PreviewData, statusBadge } from './SendSheet';

type Item = PreviewData & { eligible: boolean; reasonText: string };

/** Minden OK (Ma oldal): áttekinthető kijelölés darabszámmal, címzettekkel és minden elküldendő szöveggel. */
export function BatchSheet({ draftIds, onClose, onDone }: { draftIds: string[]; onClose: () => void; onDone: () => void }) {
  const [items, setItems] = useState<Item[] | null>(null);
  const [sel, setSel] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<Record<string, Outcome>>({});
  const [err, setErr] = useState('');
  const key = useRef(newKey('b'));
  const submitted = useRef(false);

  useEffect(() => {
    api<{ items: Item[]; error?: string }>('/api/batch/prepare', 'POST', { draftIds }, 30_000).then((r) => {
      if (!r.ok) { setErr(r.data?.error ?? 'Hiba'); return; }
      setItems([...r.data.items].sort((x, y) => Number(y.eligible) - Number(x.eligible)));   // a kimaradók (kitöltendő/kockázatos) a lista végén
      setSel(Object.fromEntries(r.data.items.map((i) => [i.draftId, i.eligible])));
    });
  }, [draftIds]);

  const chosen = (items ?? []).filter((i) => i.eligible && sel[i.draftId]);
  const done = Object.keys(results).length > 0;

  async function sendAll() {
    if (submitted.current || !chosen.length) return;
    submitted.current = true; setBusy(true);
    const r = await api<{ results: Outcome[]; error?: string }>('/api/batch/approve', 'POST', {
      batchKey: key.current, items: chosen.map((i) => ({ draftId: i.draftId, version: i.version, expectedLastMessageId: i.expectedLastMessageId })),
    });
    setBusy(false);
    if (!r.ok) { setErr(r.data?.error ?? 'Hiba'); submitted.current = false; return; }
    setResults(Object.fromEntries(r.data.results.map((x) => [x.draftId, x])));
  }
  async function reconcile(jobId: string, draftId: string) {
    const r = await api<Outcome>(`/api/jobs/${jobId}/reconcile`, 'POST', {});
    setResults((p) => ({ ...p, [draftId]: r.data }));
  }

  const okCount = Object.values(results).filter((x) => x.ok).length;
  return (
    <div className="sheet-bg" role="dialog" aria-modal="true" aria-label="Minden OK">
      <div className="sheet">
        <div className="row sheet-head"><button className="btn ghost small" disabled={busy} aria-label="Vissza" data-testid="sheet-back" onClick={() => { if (done) onDone(); onClose(); }}>‹ Vissza</button><h2>Minden OK</h2><span className="spacer" /><button className="btn ghost small" disabled={busy} onClick={() => { if (done) onDone(); onClose(); }}>Bezár</button></div>
        {err && <div className="alert bad">{err}</div>}
        {!items && !err && <p className="muted">Kijelölés előkészítése…</p>}
        {items && !done && (
          <p className="small" data-testid="batch-count"><b>{chosen.length} levél</b> kijelölve küldésre. Márk másolatot kap (a tervezetnél kivehető).</p>
        )}
        {done && <div className={`alert ${okCount === Object.keys(results).length ? 'ok' : 'warn'}`} role="status">{okCount} / {Object.keys(results).length} levél elküldve. Az alábbi listában levelenként látod az eredményt.</div>}
        <div className="stack">
          {(items ?? []).map((i) => {
            const res = results[i.draftId];
            return (
              <div key={i.draftId} className="card stack" data-testid="batch-item">
                <div className="row">
                  {!done && (
                    <input type="checkbox" aria-label={`Kijelölés: ${i.subject}`} checked={!!sel[i.draftId]} disabled={!i.eligible}
                      onChange={(e) => setSel((p) => ({ ...p, [i.draftId]: e.target.checked }))} style={{ width: 22, height: 22 }} />
                  )}
                  <span className="bold ellipsis" style={{ flex: 1 }}>{i.subject}</span>
                  {res && statusBadge(res.status)}
                </div>
                <div className="rcpt"><b>Címzett:</b> {i.to.join(', ')}{i.cc.length ? <> · <b>CC:</b> {i.cc.join(', ')}</> : null}{i.bcc.length ? <> · <b>BCC:</b> {i.bcc.join(', ')}</> : null}</div>
                <details><summary className="small muted">Teljes szöveg</summary><div className="msg"><pre>{i.body}</pre></div></details>
                {!i.eligible && <div className="alert warn small">Kimarad: {i.reasonText}. <Link href={`/levelek/${i.threadId}`}>Megnyitás és külön jóváhagyás ›</Link></div>}
                {res && !res.ok && <div className="small">{res.message}
                  {res.status === 'ellenorzes_alatt' && res.jobId && <> <button className="btn small" onClick={() => reconcile(res.jobId!, i.draftId)}>Visszaellenőrzés</button></>}
                </div>}
              </div>
            );
          })}
        </div>
        {items && !done && (
          <button className="btn primary" disabled={!chosen.length || busy} onClick={sendAll} data-testid="batch-send">
            {busy ? 'Küldés…' : `Közös küldés – ${chosen.length} levél`}
          </button>
        )}
      </div>
    </div>
  );
}
