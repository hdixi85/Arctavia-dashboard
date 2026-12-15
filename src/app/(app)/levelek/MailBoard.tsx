'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/components/api';
import { BatchSheet } from '@/components/BatchSheet';
import { SendSheet } from '@/components/SendSheet';
import type { Card } from '@/lib/inbox';
import { GameFacts } from '@/components/GameFacts';
import { TAG_LABEL, type DraftTag } from '@/lib/draft-tags';
import { budapestDay, fmtDate, fmtShort } from '@/lib/time';

const PRIO: Record<string, string> = { surgos: 'Magas', fontos: 'Közepes', alacsony: 'Alacsony' };
const STATE: Record<string, string> = { uj: 'Új', valaszra_var: 'Válaszra vár', kesobbre: 'Későbbre', nem_igenyel: 'Nem igényel választ', megvalaszolva: 'Megválaszolva' };
const RISK: Record<string, string> = { jogi: 'Jogi', penzugyi: 'Pénzügyi', szerzodes: 'Szerződéses', vallalas: 'Vállalás', tisztazatlan: 'Tisztázatlan' };
const CLOSED_CHIPS: [string, string][] = [['lezart', 'Lezárt'], ['kesobbre', 'Későbbre'], ['osszes', 'Összes'], ['spam', 'Spam-ellenőrzés'], ['tajekoztato', 'Elrejtett (hírlevél, kéretlen)'], ['torolt', 'Törölt']];
/** 1–2 fontos pont a kártyára: az AI által kiemelt pontok, különben az összefoglaló vagy a rövid tartalom első mondatai. */
function keyPoints(c: Card): string[] {
  if (c.key_points?.length) return c.key_points.slice(0, 2);
  if (c.summary?.points?.length) return c.summary.points.slice(-2);
  return (c.gist || '').split(/(?<=[.!?])\s+/).filter((x) => x.trim().length > 8).slice(0, 2);
}
const dayLabel = (iso: string | null) => {
  if (!iso) return 'Korábban';
  const d = budapestDay(new Date(iso)), t = budapestDay(new Date()), y = budapestDay(new Date(Date.now() - 864e5));
  return d === t ? 'Ma' : d === y ? 'Tegnap' : 'Korábban';
};

type Due = { decisions: { id: string; title: string; decider: string; due: string; side: string; project_id: string; project_name: string }[]; overdueTodos: number; overdueDecisions: number };
export function MailBoard({ filter, cards, counts, configProblems, due, suggestions, spamCount = 0, inboxSpamCount = 0, more = null, pendingNote = '' }: {
  filter: string; spamCount?: number; inboxSpamCount?: number; more?: string | null; pendingNote?: string; cards: Card[]; counts: Record<string, number>; configProblems: { code: string; message: string }[]; due: Due;
  suggestions: { id: string; project_id: string; project_name: string }[];
}) {
  const router = useRouter();
  const [sendFor, setSendFor] = useState<string | null>(null);
  const [batch, setBatch] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [syncMsg, setSyncMsg] = useState('');
  // az „OK mindegyik” nem küld udvarias elutasítást kéretlen ajánlatokra – azokat egyenként döntjük el
  // a kockázatos és a kézi tervezet külön jóváhagyást kér – az „OK mindegyik” darabszáma csak a kötegben küldhetőket mutatja
  const withDraft = cards.filter((c) => c.draft_id && c.state === 'valaszra_var' && !c.no_reply_suggested && !(c.draft_risk_flags ?? []).length && c.draft_source !== 'kezi');
  const [closed, setClosed] = useState<{ id: string; from: string; subject: string; project: string | null } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const noReply = async (c: Card) => {
    setBusyId(c.id);
    const r = await api<{ error?: string; closedProject?: string | null }>(`/api/threads/${c.id}/action`, 'POST', { type: 'nem_igenyel' });
    setBusyId(null);
    if (r.ok) { setClosed({ id: c.id, from: (c.from_addr ?? '').toLowerCase(), subject: c.subject, project: r.data?.closedProject ?? null }); router.refresh(); }
  };
  const alwaysFrom = async (pattern: string) => {
    const r = await api<{ error?: string }>('/api/sender-rules', 'POST', { pattern, category: 'tajekoztato' });
    setClosed(null);
    if (!r.ok) alert(r.data?.error ?? 'Nem sikerült.');
    router.refresh();
  };

  // „Új”: felül az olvasatlanok (mint a postafiókban), alatta összecsukva az elolvasott, még megválaszolatlan megkeresések
  const readOld = filter === 'uj' ? cards.filter((c) => !c.unread) : [];
  const main = filter === 'uj' ? cards.filter((c) => c.unread) : cards;
  const groups: [string, Card[]][] = [];
  for (const c of main) {
    const k = dayLabel(c.last_inbound_at ?? c.last_message_at);
    const g = groups.find((x) => x[0] === k);
    if (g) g[1].push(c); else groups.push([k, [c]]);
  }
  const closedView = ['lezart', 'tajekoztato', 'kesobbre', 'osszes', 'torolt'].includes(filter);
  const sync = async () => {
    setSyncing(true); setSyncMsg('');
    const r = await api<{ error?: string; busy?: boolean; limited?: boolean; newMessages?: number }>('/api/sync', 'POST', {});
    setSyncing(false);
    setSyncMsg(!r.ok ? (r.data?.error ?? 'A frissítés nem sikerült.') : r.data.busy ? 'Épp fut egy frissítés a háttérben – pár másodperc múlva nézd újra.'
      : r.data.limited ? 'A Google átmenetileg lassításra kért; a többi levél pár percen belül magától bejön.' : `Kész – ${r.data.newMessages ?? 0} új levél.`);
    router.refresh();
  };

  const cardItem = (c: Card) => (
    <li key={c.id} className="lrow mailcard" data-testid="mail-card">
      <div className="row small" style={{ alignItems: 'baseline', gap: 6, flexWrap: 'nowrap' }}>
        <b className="ellipsis">{c.from_name || c.from_addr}</b>
        <span className="muted ellipsis tiny">{c.from_addr ? c.from_addr.split('@')[1] : ''}</span>
        <span className="spacer" /><span className="tiny muted" style={{ whiteSpace: 'nowrap' }}>{fmtShort(c.last_inbound_at ?? c.last_message_at)}</span>
      </div>
      <Link href={`/levelek/${c.id}`} className="subj stretch" style={{ textDecoration: 'none', fontSize: 15, fontWeight: c.unread ? 700 : 500 }}>{c.unread && <span className="unread-dot" aria-label="olvasatlan" />}{c.subject}</Link>
      <GameFacts c={c} compact />
      {keyPoints(c).length > 0 && <ul className="kp" data-testid="key-points">{keyPoints(c).map((p, i) => <li key={i}>{p}</li>)}</ul>}
      {(c.state !== 'valaszra_var' || c.ai_pending || c.draft_ai_fallback || c.draft_source === 'utankovetes' || (c.draft_risk_flags ?? []).length > 0 || c.draft_decision_deadline || (c.draft_tags ?? []).length > 0) && (
        <div className="row tiny" style={{ gap: 8 }}>
          {c.ai_pending && <span className="badge b-muted" data-testid="ai-pending-badge" title="Még nincs teljes választerv – nem kell kitöltened semmit">AI-feldolgozásra vár</span>}
          {c.draft_ai_fallback && <span className="badge b-muted" data-testid="fallback-badge" title="Az AI nem volt elérhető; ez egy előre megírt, teljes válasz">Tartalék válasz</span>}
          {(c.draft_tags ?? []).map((t) => <span key={t} className="badge b-info" data-testid="draft-tag" title="A válaszunkban ilyen tartalom van – érdemes ránézni">{TAG_LABEL[t as DraftTag] ?? t}</span>)}
          {c.state !== 'valaszra_var' && <span className="muted">{c.snooze_overdue ? 'Lejárt (Későbbre)' : STATE[c.state]}</span>}
          {c.draft_source === 'utankovetes' && <span className="badge b-info" data-testid="followup-badge">Utánkövetés</span>}
          {(c.draft_risk_flags ?? []).slice(0, 2).map((f) => <span key={f} className="badge b-warn">{RISK[f] ?? f}</span>)}
          {c.draft_decision_deadline && <span className="badge b-bad">Határidő: {fmtDate(c.draft_decision_deadline)}</span>}
        </div>
      )}
      {c.no_reply_suggested && c.state === 'valaszra_var' && (
        <div className="tiny muted" data-testid="noreply-suggestion">{c.no_reply_reason || 'Kéretlen ajánlat'} – általában nem válaszolunk rá.</div>
      )}
      {c.hidden_at && (
        <div className="row" style={{ gap: 8 }}><span className="tiny muted">Törölve innen (a Gmailben megvan).</span>
          <button className="tbtn sub" disabled={busyId === c.id} onClick={async () => { setBusyId(c.id); await api(`/api/threads/${c.id}/action`, 'POST', { type: 'visszaallit' }); setBusyId(null); router.refresh(); }} data-testid="restore-thread">Visszaállítás</button></div>
      )}
      {!c.hidden_at && <div className="row" style={{ gap: 8 }}>
        {c.state === 'valaszra_var' && c.no_reply_suggested && (
          <button className="tbtn" disabled={busyId === c.id} onClick={() => noReply(c)} data-testid="no-reply">Nincs válasz</button>
        )}
        {c.draft_id && c.state === 'valaszra_var' && (
          <button className={`tbtn ${c.no_reply_suggested ? 'sub' : ''}`} onClick={() => setSendFor(c.draft_id!)} data-testid="ok-send">{c.no_reply_suggested ? 'Udvarias elutasítás' : 'OK és küldés'}</button>
        )}
        {c.state === 'valaszra_var' && !c.no_reply_suggested && (
          <button className="tbtn sub" disabled={busyId === c.id} onClick={() => noReply(c)} data-testid="no-reply">Nincs válasz</button>
        )}
        <span className="spacer" />
        <button className="tbtn sub danger" disabled={busyId === c.id} aria-label={`Törlés az appból: ${c.subject}`} data-testid="list-delete"
          onClick={async () => { if (!confirm('Törlöd az appból ezt a levelezést? A Gmailben NEM törlődik; ha új levél jön bele, újra megjelenik.')) return;
            setBusyId(c.id); await api(`/api/threads/${c.id}/action`, 'POST', { type: 'torles' }); setBusyId(null); router.refresh(); }}>Törlés</button>
      </div>}
    </li>
  );

  return (
    <div className="stack">
      {configProblems.length > 0 && (
        <div className="alert bad" role="alert">
          <b>A küldés blokkolva.</b> {configProblems.map((p) => p.message).join(' ')} <Link href="/beallitasok">Beállítások ›</Link>
        </div>
      )}

      {!closedView && spamCount > 0 && (
        <Link href="/levelek?f=spam" className="alert warn small" style={{ textDecoration: 'none', display: 'block' }} data-testid="spam-alert">
          ⚠ {spamCount} levél a spamben valószínűleg nem spam – nézd át ›</Link>
      )}
      {!closedView && inboxSpamCount > 0 && (
        <Link href="/levelek?f=spam" className="alert warn small" style={{ textDecoration: 'none', display: 'block' }} data-testid="inbox-spam-alert">
          🚫 {inboxSpamCount} beérkezett levél spam-gyanús (a Claude szerint) – döntsd el, elrejtsük-e ›</Link>
      )}
      {!closedView && (
        <section aria-labelledby="dontes-h">
          <div className="row" style={{ gap: 6 }}>
            <h2 id="dontes-h" className="sec" style={{ margin: 0 }}>Döntésre vár</h2><span className="spacer" />
            <button className="tbtn sub" disabled={syncing} onClick={sync}>{syncing ? 'Frissítés…' : '↻ Frissítés'}</button>
          </div>
          {syncMsg && <div className="tiny muted" role="status">{syncMsg}</div>}
          <div className="small" style={{ lineHeight: 1.6 }}>
            <Link href="/levelek?f=dontes" style={{ textDecoration: 'none' }}><span data-testid="kpi-valasz">{counts.dontes ?? 0}</span> vár válaszra</Link>
            {(counts.magas ?? 0) > 0 && <> · <span className="ball-n">{counts.magas} magas</span></>}
            {' · '}<Link href="/levelek?f=kesobbre" style={{ textDecoration: 'none', color: (counts.lejart ?? 0) > 0 ? 'var(--bad)' : undefined }}><span data-testid="kpi-lejart">{counts.lejart ?? 0}</span> lejárt „Későbbre”</Link>
            {(counts.ellenorzes ?? 0) > 0 && <> · <Link href="/beallitasok#kuldesek" style={{ color: 'var(--warn)' }}>{counts.ellenorzes} ellenőrizendő küldés</Link></>}
          </div>
          {(counts.ai_pending ?? 0) > 0 && <div className="tiny muted" role="status" data-testid="ai-pending-status">⏳ {counts.ai_pending} levél AI-feldolgozásra vár – {pendingNote}</div>}
          {(due.decisions.length > 0 || suggestions.length > 0 || due.overdueTodos > 0 || due.overdueDecisions > 0) && (
            <details className="small" style={{ marginTop: 4 }}>
              <summary className={due.overdueDecisions + due.overdueTodos > 0 ? 'late' : 'muted'}>Projektek: {due.decisions.length} esedékes döntés{due.overdueDecisions + due.overdueTodos > 0 ? ` · ${due.overdueDecisions + due.overdueTodos} lejárt` : ''}</summary>
          {due.decisions.length > 0 && (
              <ul className="small" style={{ listStyle: 'none', padding: 0, margin: '6px 0 0', display: 'grid', gap: 4 }} data-testid="due-decisions">
                {due.decisions.map((d) => (
                  <li key={d.id}><Link href={`/projektek/${d.project_id}`} style={{ textDecoration: 'none' }}>
                    <b>{d.project_name}:</b> {d.title} – dönt: {d.decider || 'nincs megadva'} · <span className={d.due < budapestDay(new Date()) ? 'late' : ''}>{fmtDate(d.due)}</span></Link></li>
                ))}
              </ul>
            )}
            {suggestions.length > 0 && (
              <ul className="small" style={{ listStyle: 'none', padding: 0, margin: '6px 0 0', display: 'grid', gap: 4 }} data-testid="due-suggestions">
                {suggestions.map((s) => (
                  <li key={s.id}><Link href={`/projektek/${s.project_id}`} style={{ textDecoration: 'none' }}>
                    <b>{s.project_name}:</b> levél alapján javasolt módosítás – jóváhagyásra vár ›</Link></li>
                ))}
              </ul>
            )}
            {(due.overdueTodos > 0 || due.overdueDecisions > 0) && (
              <Link href="/projektek?f=lejart" className="small late" style={{ display: 'block', marginTop: 4 }} data-testid="overdue-link">
                {due.overdueDecisions} lejárt projektdöntés · {due.overdueTodos} lejárt projektteendő ›</Link>
            )}
            </details>
          )}
        </section>
      )}

      {closedView && (
        <nav className="chips" aria-label="Lezárt nézetek">
          {CLOSED_CHIPS.map(([k, label]) => (
            <Link key={k} className="chip" href={`/levelek?f=${k}`} aria-current={filter === k ? 'true' : undefined}>{label}{k === 'tajekoztato' && counts.tajekoztato ? ` · ${counts.tajekoztato}` : ''}{k === 'spam' && spamCount + inboxSpamCount ? ` · ${spamCount + inboxSpamCount}` : ''}</Link>
          ))}
        </nav>
      )}

      {withDraft.length > 1 && (
        <button className="tbtn sub" onClick={() => setBatch(true)} data-testid="ok-all">OK mindegyik ({withDraft.length} küldhető)</button>
      )}

      {main.length === 0 && <p className="empty">{filter === 'uj' ? 'Nincs olvasatlan levél.' : 'Nincs levél ebben a nézetben.'}</p>}
      {groups.map(([label, list]) => (
        <div key={label} className="stack" style={{ gap: 6 }}>
          <div className="sec">{label}</div>
          <ul className="list" style={{ listStyle: 'none', margin: 0, padding: 0 }} data-testid="mail-list">
            {list.map((c) => cardItem(c))}
          </ul>
        </div>
      ))}
      {readOld.length > 0 && (
        <details className="card" data-testid="read-old">
          <summary className="small">Elolvasva, még nincs válasz ({readOld.length})</summary>
          <ul className="list" style={{ listStyle: 'none', margin: '8px 0 0', padding: 0 }}>{readOld.map((c) => cardItem(c))}</ul>
        </details>
      )}

      {closed && (
        <div className="sheet-bg" onClick={() => setClosed(null)}>
          <div className="sheet" role="dialog" aria-label="Nincs válasz" onClick={(e) => e.stopPropagation()}>
            <h2>Lezárva – nem válaszolunk</h2>
            <p className="small" style={{ margin: 0 }}>„{closed.subject}” átkerült a Lezártba. Ha ez a feladó újra ír ebbe a szálba, nem kerül vissza a Döntésre vár közé (csak ha Magas prioritású).</p>
            {closed.project && <p className="small" style={{ margin: 0 }} data-testid="project-closed">A kapcsolt projekt is lezárult (Elvetett / Lezárt), mert nincs más nyitott levélszála. A projektnél az <b>Újranyitás</b> gombbal visszaállítható.</p>}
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
      {more && <Link href={more} scroll={false} className="btn ghost" style={{ alignSelf: 'center' }} data-testid="load-more">Továbbiak betöltése</Link>}
      {sendFor && <SendSheet draftId={sendFor} mode="lista" onClose={() => setSendFor(null)} onDone={() => router.refresh()} />}
      {batch && <BatchSheet draftIds={withDraft.map((c) => c.draft_id!)} onClose={() => setBatch(false)} onDone={() => router.refresh()} />}
    </div>
  );
}
