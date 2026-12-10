'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { BriefItem } from '@/lib/briefing';
import { BatchSheet } from './BatchSheet';

const PRIO = { nagyon_magas: ['Nagyon magas', 'var(--ok)'], magas: ['Magas', 'var(--ok)'], kozepes: ['Közepes', 'var(--warn)'], alacsony: ['Alacsony', 'var(--bad)'] } as const;
const LINK: Record<string, string> = { steam: 'Steam', quest: 'Meta Quest', store: 'Bolt', demo: 'Demó', trailer: 'Videó', deck: 'Pitch deck', web: 'Weboldal', egyeb: 'Link' };

/** „Van új?” – projektenként: prioritás, lényeg, javasolt teendő; új játéknál kulcsszámok (idézettel ellenőrizve), figyelmeztetés, linkek; egy gombbal kiküldés. */
export function BriefingCard({ b }: { b: { id: string; created_at: string; headline: string; items: BriefItem[] } }) {
  const router = useRouter();
  const [send, setSend] = useState(false);
  const toSend = b.items.filter((x) => x.needsReply && x.draftId && !x.stale && x.waitingFor !== 'Elküldve');
  const when = new Intl.DateTimeFormat('hu-HU', { timeZone: 'Europe/Budapest', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(b.created_at));
  return (
    <section className="card stack" style={{ gap: 8 }} data-testid="briefing">
      <div className="row"><b>{b.headline}</b><span className="spacer" /><span className="tiny muted" title="Az AI-összefoglaló utoljára ekkor készült; a táblázat a postafiók szerint élő.">összefoglaló: {when}</span></div>
      {b.items.length > 0 && <div style={{ overflowX: 'auto' }}>
        <table className="fin brief" data-testid="briefing-table"><thead><tr><th>Projekt</th><th>Prioritás</th><th>Javasolt teendő</th></tr></thead>
          <tbody>{b.items.map((x) => (
            <tr key={x.threadId} data-testid="briefing-row">
              <td><Link className="lnk" href={x.gameId ? `/jatekok/${x.gameId}` : `/levelek/${x.threadId}`}>{x.gameName ?? x.subject}</Link></td>
              <td style={{ color: PRIO[x.priority][1], fontWeight: 600 }}>{PRIO[x.priority][0]}</td>
              <td>{x.waitingFor === 'Elküldve' ? <b className="b-ok">Megválaszolva / továbbítva</b> : x.needsReply ? x.suggestedAction : <span className="muted">{x.waitingFor || 'Most nem kell válasz.'}</span>}
                {x.stale && <div className="tiny b-warn">Közben új levél jött – nyomd meg újra a „Van új?”-at.</div>}
                {x.draftEdited && <div className="tiny muted">A kézzel szerkesztett tervezeted maradt meg.</div>}</td>
            </tr>))}</tbody></table></div>}
      {b.items.filter((x) => x.isNewGame || x.metrics.length || x.warnings.length).map((x) => (
        <article key={x.threadId} className="stack" style={{ gap: 6, borderTop: '1px solid var(--line)', paddingTop: 8 }} data-testid="briefing-game">
          <b>{x.gameName ?? x.subject}{x.isNewGame ? ' – új megkeresés' : ''}</b>
          <div className="small">{x.summary}</div>
          {x.metrics.length > 0 && <div className="bmetrics">{x.metrics.map((m) => <div key={m.label} title={`„${m.quote}”`}><div className="tiny muted">{m.label}</div><b>{m.value}</b></div>)}</div>}
          {x.warnings.map((w) => <div key={w.text} className="alert warn small">{w.text}<div className="tiny muted">„{w.quote}”</div></div>)}
          <div className="row tiny" style={{ gap: 10, flexWrap: 'wrap' }}>{x.links.map((l) => <a key={l.url} className="lnk" href={l.url} target="_blank" rel="noopener noreferrer">{LINK[l.label] ?? l.label}</a>)}
            <Link className="lnk" href={`/levelek/${x.threadId}`}>Eredeti levél</Link></div>
        </article>
      ))}
      {b.items.some((x) => x.needsReply && x.reply && x.waitingFor !== 'Elküldve') && (
        <details className="small"><summary className="muted">A megírt válaszok ({b.items.filter((x) => x.needsReply && x.reply && x.waitingFor !== 'Elküldve').length})</summary>
          {b.items.filter((x) => x.needsReply && x.reply && x.waitingFor !== 'Elküldve').map((x) => <div key={x.threadId} className="card small" style={{ marginTop: 6 }}><b>{x.gameName ?? x.subject}</b>
            <pre className="digest-pre">{x.reply}</pre><Link className="lnk tiny" href={`/levelek/${x.threadId}`}>Szerkesztés a levélnél ›</Link></div>)}
        </details>
      )}
      {toSend.length > 0 && <button className="btn primary" onClick={() => setSend(true)} data-testid="briefing-send-all">OK – mindet elküldöm ({toSend.length})</button>}
      <div className="tiny muted">Pénzügyi kötelezettséget a válaszok nem vállalnak; a számok csak a levelekből / deckből, idézettel ellenőrizve. Márk alapból másolatot kap.</div>
      {send && <BatchSheet draftIds={toSend.map((x) => x.draftId!)} onClose={() => setSend(false)} onDone={() => router.refresh()} />}
    </section>
  );
}
