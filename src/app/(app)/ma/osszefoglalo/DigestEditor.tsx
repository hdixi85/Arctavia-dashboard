'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api } from '@/components/api';
import type { DigestRow } from '@/lib/digest';

type Data = { current: DigestRow | null; recent: DigestRow[]; recipients: string[] };
const fmt = (s: string) => new Intl.DateTimeFormat('hu-HU', { timeZone: 'Europe/Budapest', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(s));
let lastMsg: { text: string; at: number } | null = null;           // az üzenet túléli a router.refresh utáni újrarajzolást

export function DigestEditor({ data }: { data: Data }) {
  const router = useRouter();
  const cur = data.current;
  const [text, setText] = useState(cur?.body ?? '');
  const [busy, setBusy] = useState(false);
  const [msg, setMsgState] = useState(lastMsg && Date.now() - lastMsg.at < 6000 ? lastMsg.text : '');
  const setMsg = (t: string) => { lastMsg = { text: t, at: Date.now() }; setMsgState(t); };
  useEffect(() => { setText(cur?.body ?? ''); }, [cur?.id, cur?.updated_at, cur?.body]);
  const dirty = !!cur && text !== cur.body;

  const refresh = async () => {
    if ((dirty || cur?.edited) && !confirm('A frissítés felülírja a kézi módosításaidat. Folytatod?')) return;
    setBusy(true);
    const r = await api<{ error?: string }>('/api/digest/refresh', 'POST', {});
    setBusy(false);
    setMsg(r.ok ? 'Frissítve a legfrissebb adatokból. Még NEM ment ki.' : r.data?.error ?? 'A frissítés nem sikerült.');
    router.refresh();
  };
  const save = async () => {
    if (!cur) return;
    setBusy(true);
    const r = await api<{ error?: string }>(`/api/digest/${cur.id}`, 'PUT', { body: text });
    setBusy(false);
    setMsg(r.ok ? 'Mentve. Még NEM ment ki.' : r.data?.error ?? 'A mentés nem sikerült.');
    router.refresh();
  };
  const send = async () => {
    if (!cur) return;
    if (!confirm(`Elküldöd az összefoglalót?\n\nCímzettek: ${data.recipients.join(', ')}\nFeladó: az info@ cím`)) return;
    setBusy(true);
    const r = await api<{ error?: string; to?: string[] }>(`/api/digest/${cur.id}/send`, 'POST', { body: dirty ? text : null, confirm: true });
    setBusy(false);
    setMsg(r.ok ? `Elküldve: ${(r.data.to ?? []).join(', ')}` : r.data?.error ?? 'A küldés nem sikerült.');
    router.refresh();
  };

  return (
    <div className="stack" data-testid="digest">
      {msg && <div className="card small" role="status" data-testid="digest-msg">{msg}</div>}
      <div className="card small muted">
        Ez a levél <b>csak akkor megy ki, ha te elküldöd</b>. Címzettek: <b data-testid="digest-rcpt">{data.recipients.join(', ') || '— nincs beállítva —'}</b>.
        Munkanapokon reggel automatikusan elkészül a tervezet, és értesítést kapsz.
      </div>
      {!cur ? (
        <div className="card stack">
          <div>Nincs jóváhagyásra váró összefoglaló.</div>
          <button className="btn" disabled={busy} onClick={refresh} data-testid="digest-create">{busy ? 'Készül…' : 'Összefoglaló készítése most'}</button>
        </div>
      ) : (
        <>
          <div className="row"><b className="small">{cur.subject}</b><span className="spacer" />
            <span className="tiny muted">frissítve: {fmt(cur.updated_at)}{cur.edited ? ' · kézzel szerkesztve' : ''}</span></div>
          {cur.items.length > 0 && (
            <div className="stack" style={{ gap: 6 }} data-testid="digest-items">
              {cur.items.map((it) => (
                <Link key={it.threadId} href={`/levelek/${it.threadId}`} className="card small dlink" data-testid="digest-item">
                  <div className="row"><b>{it.name}</b><span className="spacer" />{it.score !== null && <span className="badge">{it.score}/100</span>}</div>
                  <div className="tiny muted">Tesztelés: {it.priority}{it.decks.some((d) => d.status === 'kesz') ? ' · 📎 deck feldolgozva' : ''}{it.keys.length ? ` · 🔑 ${it.keys.length} kulcs` : ''}</div>
                </Link>
              ))}
            </div>
          )}
          <label className="tiny muted" htmlFor="digest-body">A levél szövege (szerkeszthető):</label>
          <textarea id="digest-body" className="digest-body" value={text} onChange={(e) => setText(e.target.value)} rows={18} data-testid="digest-body" />
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <button className="btn" disabled={busy || !text.trim()} onClick={send} data-testid="digest-send">Küldés Márknak és az info@-ra</button>
            {dirty && <button className="btn ghost" disabled={busy} onClick={save} data-testid="digest-save">Mentés</button>}
            <button className="btn ghost" disabled={busy} onClick={refresh} data-testid="digest-refresh">↻ Frissítés az adatokból</button>
          </div>
        </>
      )}
      {data.recent.length > 0 && (
        <section className="stack" style={{ gap: 6 }}>
          <div className="sec">Korábban elküldve</div>
          {data.recent.map((d) => (
            <details key={d.id} className="card small" data-testid="digest-sent">
              <summary>{fmt(d.sent_at!)} · {d.items.length} játék · {d.recipients.join(', ')}</summary>
              <pre className="digest-pre">{d.body}</pre>
            </details>
          ))}
        </section>
      )}
    </div>
  );
}
