'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/components/api';
import { BatchSheet } from '@/components/BatchSheet';
import { SendSheet } from '@/components/SendSheet';
import type { Card } from '@/lib/inbox';
import { budapestDay, fmtDate, fmtShort } from '@/lib/time';

const PRIO: Record<string, string> = { surgos: 'Magas', fontos: 'Közepes', alacsony: 'Alacsony' };
const STATE: Record<string, string> = { uj: 'Új', valaszra_var: 'Válaszra vár', kesobbre: 'Későbbre', nem_igenyel: 'Nem igényel választ', megvalaszolva: 'Megválaszolva' };
const RISK: Record<string, string> = { jogi: 'Jogi', penzugyi: 'Pénzügyi', szerzodes: 'Szerződéses', vallalas: 'Vállalás', tisztazatlan: 'Tisztázatlan' };
const CHIPS: [string, string, string][] = [
  ['dontes', 'Döntésre vár', 'dontes'], ['osszes', 'Összes', 'osszes'], ['kesobbre', 'Későbbre', 'kesobbre'],
  ['tajekoztato', 'Tájékoztató', 'tajekoztato'], ['lezart', 'Lezárt', 'lezart'],
];

type Due = { decisions: { id: string; title: string; decider: string; due: string; side: string; project_id: string; project_name: string }[]; overdueTodos: number; overdueDecisions: number };
export function MailBoard({ filter, cards, counts, configProblems, due, suggestions }: {
  filter: string; cards: Card[]; counts: Record<string, number>; configProblems: { code: string; message: string }[]; due: Due;
  suggestions: { id: string; project_id: string; project_name: string }[];
}) {
  const router = useRouter();
  const [sendFor, setSendFor] = useState<string | null>(null);
  const [batch, setBatch] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [syncMsg, setSyncMsg] = useState('');
  // az „OK mindegyik” nem küld udvarias elutasítást kéretlen ajánlatokra – azokat egyenként döntjük el
  const withDraft = cards.filter((c) => c.draft_id && c.state === 'valaszra_var' && !c.no_reply_suggested);
  const [closed, setClosed] = useState<{ id: string; from: string; subject: string } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const noReply = async (c: Card) => {
    setBusyId(c.id);
    const r = await api<{ error?: string }>(`/api/threads/${c.id}/action`, 'POST', { type: 'nem_igenyel' });
    setBusyId(null);
    if (r.ok) { setClosed({ id: c.id, from: (c.from_addr ?? '').toLowerCase(), subject: c.subject }); router.refresh(); }
  };
  const alwaysFrom = async (pattern: string) => {
    const r = await api<{ error?: string }>('/api/sender-rules', 'POST', { pattern, category: 'tajekoztato' });
    setClosed(null);
    if (!r.ok) alert(r.data?.error ?? 'Nem sikerült.');
    router.refresh();
  };

  return (
    <div className="stack">
      {configProblems.length > 0 && (
        <div className="alert bad" role="alert">
          <b>A küldés blokkolva.</b> {configProblems.map((p) => p.message).join(' ')} <Link href="/beallitasok">Beállítások ›</Link>
        </div>
      )}

      <section className="dontes" aria-labelledby="dontes-h">
        <div className="row"><h2 id="dontes-h" style={{ margin: 0, fontSize: 16 }}>Döntésre vár</h2><span className="spacer" />
          <button className="btn small ghost" disabled={syncing} onClick={async () => {
              setSyncing(true); setSyncMsg('');
              const r = await api<{ error?: string; busy?: boolean; limited?: boolean; newMessages?: number }>('/api/sync', 'POST', {});
              setSyncing(false);
              setSyncMsg(!r.ok ? (r.data?.error ?? 'A frissítés nem sikerült.') : r.data.busy ? 'Épp fut egy frissítés a háttérben – pár másodperc múlva nézd újra.'
                : r.data.limited ? 'A Google átmenetileg lassításra kért; a többi levél pár percen belül magától bejön.' : `Kész – ${r.data.newMessages ?? 0} új levél.`);
              router.refresh();
            }}>
            {syncing ? 'Frissítés…' : '↻ Frissítés'}
          </button>
        </div>
        {syncMsg && <div className="tiny muted" role="status" style={{ marginTop: 4 }}>{syncMsg}</div>}
        <div className="kpis">
          <Link className="kpi" href="/levelek?f=dontes"><div className="n" data-testid="kpi-valasz">{counts.dontes ?? 0}</div><div className="l">jóváhagyható / megválaszolandó levél</div></Link>
          <Link className="kpi" href="/levelek?f=kesobbre"><div className="n" style={{ color: (counts.lejart ?? 0) > 0 ? 'var(--bad)' : undefined }} data-testid="kpi-lejart">{counts.lejart ?? 0}</div><div className="l">lejárt teendő</div></Link>
          <Link className="kpi" href="/beallitasok#kuldesek"><div className="n" style={{ color: (counts.ellenorzes ?? 0) > 0 ? 'var(--warn)' : undefined }}>{counts.ellenorzes ?? 0}</div><div className="l">ellenőrizendő küldés</div></Link>
        </div>
        {due.decisions.length > 0 && (
          <ul className="stack" style={{ listStyle: 'none', padding: 0, margin: '10px 0 0' }} data-testid="due-decisions">
            {due.decisions.map((d) => (
              <li key={d.id}><Link href={`/projektek/${d.project_id}`} className="small" style={{ textDecoration: 'none' }}>
                <b>{d.project_name}:</b> {d.title} — dönt: {d.decider || 'nincs megadva'} · <span className={d.due < budapestDay(new Date()) ? 'late' : ''}>{fmtDate(d.due)}</span></Link></li>
            ))}
          </ul>
        )}
        {suggestions.length > 0 && (
          <ul className="stack" style={{ listStyle: 'none', padding: 0, margin: '10px 0 0' }} data-testid="due-suggestions">
            {suggestions.map((s) => (
              <li key={s.id}><Link href={`/projektek/${s.project_id}`} className="small" style={{ textDecoration: 'none' }}>
                <b>{s.project_name}:</b> levél alapján javasolt módosítás – jóváhagyásra vár →</Link></li>
            ))}
          </ul>
        )}
        {(due.overdueTodos > 0 || due.overdueDecisions > 0) && (
          <Link href="/projektek?f=lejart" className="small late" style={{ display: 'block', marginTop: 6 }} data-testid="overdue-link">
            {due.overdueDecisions} lejárt projektdöntés · {due.overdueTodos} lejárt projektteendő →</Link>
        )}
      </section>

      <nav className="chips" aria-label="Szűrők">
        {CHIPS.map(([k, label, countKey]) => (
          <Link key={k} className="chip" href={`/levelek?f=${k}`} aria-current={filter === k ? 'true' : undefined}>
            {label}{counts[countKey] !== undefined ? ` (${counts[countKey]})` : ''}
          </Link>
        ))}
      </nav>

      {withDraft.length > 1 && (
        <button className="btn" onClick={() => setBatch(true)} data-testid="ok-all">OK mindegyik ({withDraft.length} látható tervezet)</button>
      )}

      {cards.length === 0 && <p className="empty">Nincs levél ebben a nézetben.</p>}
      <ul className="stack" style={{ listStyle: 'none', margin: 0, padding: 0 }} data-testid="mail-list">
        {cards.map((c) => (
          <li key={c.id} className="card mailcard" data-testid="mail-card">
            <div className="row">
              <span className={`badge b-${c.priority}`} title={c.priority_reason}>{PRIO[c.priority]}</span>
              <span className="tiny muted">{c.snooze_overdue ? 'Lejárt (Későbbre)' : STATE[c.state]}</span>
              {c.category === 'tajekoztato' && <span className="tiny muted">· Tájékoztató</span>}
              <span className="spacer" />
              <span className="tiny muted">{fmtShort(c.last_inbound_at ?? c.last_message_at)}</span>
            </div>
            <div className="small ellipsis"><b>{c.from_name || c.from_addr}</b> <span className="muted">{c.from_name ? `<${c.from_addr}>` : ''}</span></div>
            <Link href={`/levelek/${c.id}`} className="subj" style={{ textDecoration: 'none' }}>{c.subject}</Link>
            {c.no_reply_suggested && c.state === 'valaszra_var' && (
              <div className="alert info small" data-testid="noreply-suggestion"><b>Javaslat: nem válaszolunk.</b> {c.no_reply_reason}</div>
            )}
            {c.draft_summary && <div className="sugg"><span className="tiny muted">{c.no_reply_suggested ? 'Ha mégis válaszolnánk:' : 'Válaszjavaslat:'}</span> {c.draft_summary}</div>}
            {!c.draft_summary && c.priority_reason && <div className="tiny muted">{c.priority_reason}</div>}
            <div className="row tiny">
              {c.draft_source === 'utankovetes' && <span className="badge b-info" data-testid="followup-badge">Utánkövetés</span>}
              {(c.draft_risk_flags ?? []).map((f) => <span key={f} className="badge b-warn">{RISK[f] ?? f}</span>)}
              {c.project_name && <span className="muted">Projekt: {c.project_name}</span>}
              {!c.project_name && c.suggestion_name && <span className="muted">Javasolt projekt: {c.suggestion_name}</span>}
              {c.draft_decision_deadline && <span className="badge b-bad">Határidő: {fmtDate(c.draft_decision_deadline)}</span>}
            </div>
            <div className="row">
              {c.state === 'valaszra_var' && c.no_reply_suggested && (
                <button className="btn primary small" disabled={busyId === c.id} onClick={() => noReply(c)} data-testid="no-reply">Nincs válasz</button>
              )}
              {c.draft_id && c.state === 'valaszra_var' && (
                <button className={`btn small ${c.no_reply_suggested ? '' : 'primary'}`} onClick={() => setSendFor(c.draft_id!)} data-testid="ok-send">{c.no_reply_suggested ? 'Udvarias elutasítás küldése' : 'OK és küldés'}</button>
              )}
              {c.state === 'valaszra_var' && !c.no_reply_suggested && (
                <button className="btn small ghost" disabled={busyId === c.id} onClick={() => noReply(c)} data-testid="no-reply">Nincs válasz</button>
              )}
              <Link className="btn small" href={`/levelek/${c.id}`}>Részletek</Link>
            </div>
          </li>
        ))}
      </ul>

      {closed && (
        <div className="sheet-bg" onClick={() => setClosed(null)}>
          <div className="sheet" role="dialog" aria-label="Nincs válasz" onClick={(e) => e.stopPropagation()}>
            <h2>Lezárva – nem válaszolunk</h2>
            <p className="small" style={{ margin: 0 }}>„{closed.subject}” átkerült a Lezártba. Ha ez a feladó újra ír ebbe a szálba, nem kerül vissza a Döntésre vár közé (csak ha Magas prioritású).</p>
            {closed.from && <>
              <p className="small muted" style={{ margin: 0 }}>Szeretnéd, hogy ettől a feladótól minden levél automatikusan Tájékoztató legyen (nem kerül a teendők közé, és nem megy AI-hoz)?</p>
              <div className="row">
                <button className="btn" onClick={() => alwaysFrom(closed.from)} data-testid="always-address">Mindig ettől a címtől</button>
                {!/@(gmail|googlemail|outlook|hotmail|yahoo|icloud|freemail|citromail)\./.test(closed.from) &&
                  <button className="btn" onClick={() => alwaysFrom('@' + closed.from.split('@')[1])}>Mindig ettől a cégtől (@{closed.from.split('@')[1]})</button>}
              </div>
            </>}
            <button className="btn ghost" onClick={() => setClosed(null)}>Csak ezt a levelet</button>
          </div>
        </div>
      )}
      {sendFor && <SendSheet draftId={sendFor} mode="lista" onClose={() => setSendFor(null)} onDone={() => router.refresh()} />}
      {batch && <BatchSheet draftIds={withDraft.map((c) => c.draft_id!)} onClose={() => setBatch(false)} onDone={() => router.refresh()} />}
    </div>
  );
}
