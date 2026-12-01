'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/components/api';
import { SendSheet } from '@/components/SendSheet';
import { fmtDateTime } from '@/lib/time';

type Data = {
  key: string; name: string; gist: string; links: { label: string; url: string }[];
  project: { id: string; name: string; kind: string } | null;
  threads: { id: string; subject: string; state: string; priority: string; priority_reason: string; draft_id: string | null; draft_summary: string | null; no_reply_suggested: boolean }[];
  messages: { id: string; thread_id: string; direction: 'in' | 'out'; from_addr: string; from_name: string; sent_at: string; body_text: string }[];
};
const initials = (n: string, a: string) => ((n || a).split(/[\s@.]+/).filter(Boolean).slice(0, 2).map((x) => x[0]).join('') || '?').toUpperCase();
/** Az idézett előzmények („On … wrote:”, „> …”) levágása, hogy a beszélgetésben csak az új szöveg látsszon. */
const fresh = (t: string) => t.split(/\n(?:On .{5,120}wrote:|-{2,}\s*Original Message|>.*\n>)/i)[0].replace(/\n\s*\n+/g, '\n').trim();

export function TopicView({ data }: { data: Data }) {
  const router = useRouter();
  const [sendFor, setSendFor] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const waiting = data.threads.filter((t) => t.state === 'valaszra_var');
  const create = async (kind: 'futo' | 'asztalon') => {
    setBusy(true);
    const r = await api<{ id?: string; error?: string }>('/api/topics/project', 'POST', { key: data.key, kind });
    setBusy(false);
    if (r.ok && r.data.id) router.push(`/${kind === 'asztalon' ? 'asztalon' : 'projektek'}/${r.data.id}`); else alert(r.data?.error ?? 'Nem sikerült.');
  };
  const noReply = async (id: string) => { setBusy(true); await api(`/api/threads/${id}/action`, 'POST', { type: 'nem_igenyel' }); setBusy(false); router.refresh(); };

  return (
    <div className="stack">
      <section className="card stack" style={{ gap: 6 }}>
        <div className="row tiny" style={{ gap: 12 }}>
          <span className={waiting.length ? 'ball-n' : 'ball-p'}>{waiting.length ? 'Válaszolnunk kell' : 'Rájuk várunk'}</span>
          <span className="muted">{data.threads.length} szál</span>
          <span className="spacer" />
          {data.project
            ? <Link className="lnk" style={{ fontSize: 12 }} href={`/${data.project.kind === 'asztalon' ? 'asztalon' : 'projektek'}/${data.project.id}`}>Projekt: {data.project.name}</Link>
            : <><button className="tbtn" style={{ minHeight: 32, padding: 0, fontSize: 13 }} disabled={busy} onClick={() => create('asztalon')} data-testid="topic-to-desk">+ Asztalra</button>
               <button className="tbtn sub" style={{ minHeight: 32, padding: 0, fontSize: 13 }} disabled={busy} onClick={() => create('futo')}>+ Futó projekt</button></>}
        </div>
        {data.gist && <p style={{ margin: 0, fontSize: 14, lineHeight: 1.5 }}>{data.gist}</p>}
        {data.links.length > 0 && <div className="row" style={{ gap: 14 }}>{data.links.map((l) => <a key={l.url} className="lnk" href={l.url} target="_blank" rel="noopener noreferrer">{l.label}</a>)}</div>}
      </section>

      <div className="list" data-testid="topic-timeline">
        {data.messages.map((m) => {
          const txt = fresh(m.body_text);
          const long = txt.length > 420;
          return (
            <div key={m.id} className="lrow" style={{ flexDirection: 'row', gap: 10 }}>
              <div className={`av ${m.direction === 'out' ? 'team' : ''}`} aria-hidden="true">{initials(m.from_name, m.from_addr)}</div>
              <div style={{ flex: 1, minWidth: 0 }} className="stack">
                <div className="row small" style={{ gap: 6, alignItems: 'baseline', flexWrap: 'nowrap' }}>
                  <b className="ellipsis">{m.from_name || m.from_addr}</b>
                  {!(m.direction === 'out' && /arctavia/i.test(m.from_name)) && <span className="tiny muted ellipsis">{m.direction === 'out' ? 'Arctavia' : m.from_addr.split('@')[1]}</span>}
                  <span className="spacer" /><span className="tiny muted" style={{ whiteSpace: 'nowrap' }}>{fmtDateTime(m.sent_at)}</span>
                </div>
                <div className="gist" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{long && !open[m.id] ? txt.slice(0, 420) + '…' : txt}</div>
                <div className="row tiny" style={{ gap: 14 }}>
                  {long && <button className="tbtn sub" style={{ minHeight: 28, padding: 0, fontSize: 12 }} onClick={() => setOpen({ ...open, [m.id]: !open[m.id] })}>{open[m.id] ? 'Kevesebb' : 'Tovább'}</button>}
                  <Link className="muted" href={`/levelek/${m.thread_id}`}>Teljes szál</Link>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {waiting.map((t) => (
        <section key={t.id} className="card stack" style={{ gap: 6 }} data-testid="topic-reply">
          <div className="tiny muted">Válasz erre: {t.subject}</div>
          {t.no_reply_suggested && <div className="small muted" style={{ fontStyle: 'italic' }}>Kéretlen ajánlat – általában nem válaszolunk rá.</div>}
          {t.draft_summary && <div className="gist">{t.draft_summary}</div>}
          <div className="row" style={{ gap: 18 }}>
            {t.draft_id && <button className="tbtn" onClick={() => setSendFor(t.draft_id)}>OK és küldés</button>}
            <Link className="tbtn sub" href={`/levelek/${t.id}`}>Szerkesztés</Link>
            <button className="tbtn sub" disabled={busy} onClick={() => noReply(t.id)}>Nincs válasz</button>
          </div>
        </section>
      ))}
      {sendFor && <SendSheet draftId={sendFor} mode="lista" onClose={() => setSendFor(null)} onDone={() => router.refresh()} />}
    </div>
  );
}
