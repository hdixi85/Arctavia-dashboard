'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { api } from '@/components/api';
import { SendSheet, statusBadge, type Outcome } from '@/components/SendSheet';
import { goBack } from '@/components/BackButton';
import { ProjectForm, emptyProject } from '@/components/ProjectForm';
import type { Card, MessageRow, ThreadSummary } from '@/lib/inbox';
import { MeetingPanel, StoreCard, SummaryCard } from './ThreadExtras';
import { GameFacts } from '@/components/GameFacts';
import { EvaluationPanel } from '@/components/EvaluationPanel';
import { NextStepBox } from '@/components/NextStepBox';
import { PublisherScorePanel, type PublisherScoreView } from '@/components/PublisherScorePanel';
import { TAG_LABEL, type DraftTag } from '@/lib/draft-tags';
import { fmtDate, fmtDateTime } from '@/lib/time';
import { placeholders } from '@/lib/placeholders';
import { isFreeMailDomain } from '@/lib/email';
import type { GameCard } from '@/lib/game-cards';
import { GameHero, LetterVideos } from './GameHero';
import { Fold, openFold } from '@/components/Fold';
import { splitQuoted } from '@/lib/quoted';
import type { ThreadMedia } from '@/lib/thread-media';

type Data = {
  card: Card; messages: MessageRow[]; projects: { id: string; name: string }[];
  evaluation?: import('@/lib/evaluation').Evaluation | null;
  publisherScore?: PublisherScoreView | null;
  keys?: import('@/lib/keys').GameKey[]; decks?: { message_id: string; name: string; status: string; pages: number | null; error: string | null }[];
  meetings: { id: string; title: string; start_at: string; time_zone: string; attendees: string[]; html_link: string | null; meet_link: string | null; brief: ThreadSummary | null }[];
  jobs: { id: string; status: string; last_error: string | null; approved_at: string; to_addrs: string[]; cc_addrs?: string[]; bcc_addrs: string[]; draft_version: number }[];
};
const PRIO: Record<string, string> = { surgos: 'Magas', fontos: 'Közepes', alacsony: 'Alacsony' };
const STATE: Record<string, string> = { uj: 'Új', valaszra_var: 'Válaszra vár', kesobbre: 'Későbbre', nem_igenyel: 'Nem igényel választ', megvalaszolva: 'Megválaszolva' };
const RISK: Record<string, string> = { jogi: 'Jogi', penzugyi: 'Pénzügyi', szerzodes: 'Szerződéses', vallalas: 'Vállalás', tisztazatlan: 'Tisztázatlan' };

function presets() {
  const d = (days: number, h: number) => { const x = new Date(); x.setDate(x.getDate() + days); x.setHours(h, 0, 0, 0); return x; };
  return [['Holnap 9:00', d(1, 9)], ['3 nap múlva', d(3, 9)], ['Jövő héten', d(7, 9)]] as [string, Date][];
}
const toLocalInput = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);

let lastMsg: { id: string; msg: { t: string; k: string }; at: number } | null = null;

export function ThreadView({ data, ourAddress, demo, saved = null, pendingNote = '', canRetry = false, copyMode = 'cc', coach, game = null, letterMedia = null }: { game?: GameCard | null; letterMedia?: ThreadMedia | null; /** mi került az adatlapra */ saved?: React.ReactNode; data: Data; ourAddress: string; demo: boolean; pendingNote?: string; canRetry?: boolean; copyMode?: 'cc' | 'bcc'; coach?: React.ReactNode }) {
  const router = useRouter();
  const { card: c, messages } = data;
  const replyMsg = messages.find((m) => m.id === c.draft_reply_to_message_id) ?? [...messages].reverse().find((m) => m.direction === 'in');
  const [newProj, setNewProj] = useState<'futo' | 'asztalon' | null>(null);
  const [body, setBody] = useState(c.draft_body ?? '');
  const [to, setTo] = useState((c.draft_to ?? []).join(', '));
  const [cc, setCc] = useState((c.draft_cc ?? []).join(', '));
  const [replyAll, setReplyAll] = useState(false);
  const [bccOn, setBccOn] = useState(c.draft_bcc_on !== false);
  const [version, setVersion] = useState(c.draft_version ?? 1);
  const [dirty, setDirty] = useState(false);
  // állapotváltás után a nézet újraépül (más kulccsal) – az utolsó üzenet pár másodpercig ezt is túléli
  const [msg, setMsgState] = useState<{ t: string; k: string } | null>(() => (lastMsg && lastMsg.id === c.id && Date.now() - lastMsg.at < 6000 ? lastMsg.msg : null));
  const setMsg = (m: { t: string; k: string } | null) => { lastMsg = m ? { id: c.id, msg: m, at: Date.now() } : null; setMsgState(m); };
  const [sending, setSending] = useState(false);
  const [snooze, setSnooze] = useState('');
  useEffect(() => { setSnooze(toLocalInput(presets()[0][1])); }, []);
  // a Ma kártya „Átírom” gombja rögtön a levél szövegéhez hozzon (Dani 2026-12-27); a horgonyt levesszük, hogy mentés után ne ugorjon újra
  useEffect(() => {
    if (window.location.hash !== '#valasz') return;
    const go = () => { openFold('valasz'); document.getElementById('body')?.scrollIntoView({ block: 'center' }); };
    const t = setTimeout(() => { go(); window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search); }, 150);
    return () => clearTimeout(t);
  }, []);
  const [busy, setBusy] = useState(false);
  const [meetingOpen, setMeetingOpen] = useState(false);
  const ph = useMemo(() => placeholders(body), [body]);
  // olvasottság: a megnyitás NEM változtat rajta (mint a kérés: csak kézzel vagy jóváhagyott, elküldött válasz után)
  const toggleRead = async () => { setBusy(true); await api(`/api/threads/${c.id}/read`, 'POST', { unread: !c.unread }); setBusy(false); router.refresh(); };

  function toggleReplyAll(on: boolean) {
    setReplyAll(on); setDirty(true);
    if (!replyMsg) return;
    const primary = (replyMsg.reply_to || replyMsg.from_addr).toLowerCase();
    if (on) {
      const extra = [...replyMsg.to_addrs, ...replyMsg.cc_addrs].map((x) => x.toLowerCase()).filter((x) => x !== ourAddress.toLowerCase() && x !== primary);
      setCc([...new Set([...cc.split(/[,\s]+/).filter(Boolean), ...extra])].join(', '));
    } else setCc('');
  }
  async function save(): Promise<boolean> {
    if (!c.draft_id) return false;
    setBusy(true);
    const r = await api<{ version?: number; error?: string }>(`/api/drafts/${c.draft_id}`, 'PUT', { version, body, to, cc, replyAll, bccOn });
    setBusy(false);
    if (!r.ok) { setMsg({ t: r.data?.error ?? 'Mentési hiba', k: 'bad' }); return false; }
    setVersion(r.data.version!); setDirty(false); setMsg({ t: 'Tervezet mentve.', k: 'ok' });
    return true;
  }
  async function act(a: Record<string, unknown>, done: string) {
    setBusy(true);
    const r = await api<{ error?: string; closedProject?: string | null }>(`/api/threads/${c.id}/action`, 'POST', a);
    setBusy(false);
    setMsg(r.ok ? { t: done + (r.data?.closedProject ? ' A kapcsolt projekt is lezárult, mert nincs más nyitott levélszála (a projektnél újranyitható).' : ''), k: 'ok' } : { t: r.data?.error ?? 'Hiba', k: 'bad' });
    router.refresh();
  }
  async function job(id: string, op: 'reconcile' | 'retry') {
    setBusy(true);
    const r = await api<Outcome>(`/api/jobs/${id}/${op}`, 'POST', {});
    setBusy(false); setMsg({ t: r.data.message, k: r.data.ok ? 'ok' : 'warn' }); router.refresh();
  }

  const canReply = !!c.draft_id && c.state !== 'megvalaszolva';
  // egyetlen rövid összefoglaló legfelül (Dani 2026-12-30: „nagyon átláthatatlan”); a részletek lent, összecsukva
  const short = c.recap?.text || (c.summary ? c.summary.points.slice(0, 2).join(' ') : '') || c.gist || '';
  const recapOld = !!c.recap?.text && !!c.last_message_id && c.recap.messageId !== c.last_message_id;
  const media = game ?? letterMedia, hasVideo = !!media?.videos.length, v0 = media?.videos[0];
  const thumb = media?.image ?? (v0 && 'poster' in v0 ? v0.poster : null) ?? null;
  // mobilon a hosszú szál áttekinthetőbb: a két legutóbbi levél nyitva, a korábbiak összecsukva
  const renderMsg = (m: MessageRow) => (
          <article key={m.id} className={`card msg ${m.direction}`}>
            <div className="row small"><b>{m.direction === 'out' ? 'Mi (' + m.from_addr + ')' : (m.from_name || m.from_addr)}</b><span className="spacer" /><span className="muted tiny">{fmtDateTime(m.sent_at)}</span></div>
            <details className="tiny muted rcpt" data-testid="msg-addr"><summary>Címek</summary>
              Feladó: {m.from_addr}{m.reply_to ? ` · Válaszcím: ${m.reply_to}` : ''}<br />
              Címzett: {m.to_addrs.join(', ') || '—'}{m.cc_addrs.length ? ` · Másolat: ${m.cc_addrs.join(', ')}` : ''}{m.bcc_addrs.length ? ` · Titkos másolat: ${m.bcc_addrs.join(', ')}` : ''}
            </details>
            <pre>{splitQuoted(m.body_text).fresh}</pre>
            {splitQuoted(m.body_text).quoted && <details className="tiny" data-testid="quoted"><summary className="muted">Idézett korábbi levél</summary><pre>{splitQuoted(m.body_text).quoted}</pre></details>}
            {m.attachments.length > 0 && <div className="row tiny" style={{ marginTop: 6 }}>{m.attachments.map((a) => { const dk = (data.decks ?? []).find((d) => d.message_id === m.id && d.name === a.name); return <span key={a.name} className="badge b-info" data-testid={dk?.status === 'kesz' ? 'deck-read' : undefined} title={dk?.error ?? undefined}>📎 {a.name} ({Math.max(1, Math.round(a.size / 1024))} kB){dk?.status === 'kesz' ? ` · deck beolvasva${dk.pages ? `, ${dk.pages} oldal` : ''}` : dk ? ' · nem olvasható' : ''}</span>; })}</div>}
          </article>
  );
  // Dani 2026-12-18 (A-vázlat): „Mit válaszolnánk” a játékkártya és az összefoglaló után, gyors Elküldöm / Átírom gombbal
  const quickReply = c.draft_summary && (
    <div className="card" data-testid="draft-summary"><div className="lbl">{c.draft_source === 'utankovetes' ? 'Utánkövetés – mit írnánk' : 'Mit válaszolnánk'}</div><div style={{ marginTop: 4 }}>{c.draft_summary}</div>
      {c.draft_risk_note && <div className="alert warn small" style={{ marginTop: 8 }}>{c.draft_risk_note}</div>}
      <div className="row" style={{ marginTop: 6 }}>{c.draft_ai_fallback && <span className="badge b-muted" data-testid="fallback-badge" title="Az AI nem volt elérhető; ez egy előre megírt, teljes válasz">Tartalék válasz</span>}{(c.draft_tags ?? []).map((t) => <span key={t} className="badge b-info" title="A válaszunkban ilyen tartalom van – érdemes ránézni">{TAG_LABEL[t as DraftTag] ?? t}</span>)}{(c.draft_risk_flags ?? []).map((f) => <span key={f} className="badge b-warn">{RISK[f] ?? f}</span>)}
        {c.draft_decision_deadline && <span className="badge b-bad">Döntési határidő: {fmtDate(c.draft_decision_deadline)}</span>}</div>
      {canReply && <div className="row" style={{ gap: 8, marginTop: 10 }}>
        <button className="btn primary" style={{ flex: 1 }} disabled={busy || ph.length > 0 || !body.trim()} data-testid="quick-send"
          onClick={async () => { if (dirty && !(await save())) return; setSending(true); }}>Elküldöm</button>
        <a className="btn" style={{ flex: 1, textAlign: 'center' }} href="#valasz" onClick={(e) => { e.preventDefault(); openFold('valasz'); }} data-testid="quick-edit">Átírom</a>
      </div>}
    </div>
  );
  return (
    <div className="stack thread">
      <div className="card stack" style={{ gap: 8 }} data-testid="thread-head">
        <h2 style={{ margin: 0, fontSize: 18, overflowWrap: 'anywhere' }}>{c.subject}</h2>
        <div className="tiny muted">{c.snooze_overdue ? 'Lejárt (Későbbre)' : STATE[c.state]}{c.state === 'kesobbre' && c.snooze_until ? ` – ${fmtDateTime(c.snooze_until)}` : ''}{c.category === 'tajekoztato' ? ' · Tájékoztató' : ''}{c.project_name ? ` · Projekt: ${c.project_name}` : ''}{c.priority_reason ? ` · ${c.priority_reason}` : ''}</div>
        <GameFacts c={c} />
        {short && <div className="small" data-testid="thread-short"><b>Röviden:</b> {short}{recapOld && <span className="tiny muted"> (a legutóbbi levél még nincs benne)</span>}</div>}
        {(game || letterMedia) && <button type="button" className="gamerow" onClick={() => openFold('jatek')} data-testid="thread-game-row">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {thumb ? <img src={thumb} alt="" loading="lazy" /> : <span className="gamerow-no" aria-hidden>🎮</span>}
          <span style={{ flex: 1, minWidth: 0 }}><b>{game?.name ?? 'Videók a levélből'}</b>{game && <small>{game.stageLabel}{hasVideo ? ' · videóval' : ''}</small>}</span><span aria-hidden>›</span></button>}
      </div>

      {msg && <div className={`alert ${msg.k}`} role="status">{msg.t}</div>}

      {quickReply}
      {c.no_reply_suggested && c.state === 'valaszra_var' && <div className="alert info small" data-testid="noreply-suggestion"><b>Javaslat: nem válaszolunk.</b> {c.no_reply_reason} A „Nincs válasz” gombbal lezárhatod.</div>}
      {c.no_reply_suggested && c.state === 'nem_igenyel' && !c.state_overridden && <div className="alert info small">Az AI nem igénylőnek sorolta: {c.no_reply_reason || 'nincs mire válaszolni'}. Ha mégis válaszolnál, a „Visszasorolás” gombbal tervezet készül.</div>}

      {c.ai_pending && (
        <div className="card small stack" data-testid="ai-pending">
          <div><span className="badge b-muted">AI-feldolgozásra vár</span> <span className="muted">Még nincs teljes választerv – {pendingNote} Nem kell kitöltened semmit.</span></div>
          <div className="row" style={{ gap: 8 }}>
            {canRetry && <button className="btn small" disabled={busy} data-testid="retry-draft" onClick={async () => {
              setBusy(true); const r = await api<{ error?: string }>(`/api/threads/${c.id}/draft`, 'POST', {}); setBusy(false);
              setMsg(r.ok ? { t: 'A választervezet elkészült.', k: 'ok' } : { t: r.data?.error ?? 'Nem sikerült.', k: 'info' }); router.refresh();
            }}>Újrapróbálás most</button>}
            <button className="btn small ghost" disabled={busy} data-testid="manual-reply" onClick={() => act({ type: 'kezi_valasz' }, 'Kézi válasz – írd meg a szöveget lent.')}>Kézi válasz írása</button>
          </div>
        </div>
      )}
      {!c.draft_id && !c.ai_pending && c.category === 'normal' && c.state !== 'megvalaszolva' && messages[messages.length - 1]?.direction === 'in' && (
        <div className="card small stack" data-testid="no-draft">
          <div className="muted">{c.no_reply_reason?.startsWith('Előzmény') || c.state === 'valaszra_var' ? 'Ehhez a korábbi levélhez nem készült automatikus választervezet („tiszta lap”).' : 'Ehhez a levélhez nincs választervezet.'}</div>
          <button className="btn" disabled={busy} data-testid="request-draft" onClick={async () => {
            setBusy(true); const r = await api<{ error?: string }>(`/api/threads/${c.id}/draft`, 'POST', {}); setBusy(false);
            setMsg(r.ok ? { t: 'A választervezet elkészült.', k: 'ok' } : { t: r.data?.error ?? 'Nem sikerült.', k: 'warn' }); router.refresh();
          }}>✍️ Választervezet kérése</button>
        </div>
      )}

      {data.publisherScore && <NextStepBox s={data.publisherScore.next} threadId={data.card.id} />}

      <div className="section-title">Levelek ({messages.length})</div>
      <div className="stack" data-testid="messages">
        {messages.length > 1 && (
          <details className="card small" data-testid="older-messages"><summary className="muted">Korábbi levelek ({messages.length - 1})</summary>
            <div className="stack" style={{ marginTop: 8 }}>{messages.slice(0, -1).map((m) => renderMsg(m))}</div>
          </details>
        )}
        {messages.slice(-1).map((m) => renderMsg(m))}
      </div>

      {canReply && (
        <Fold id="valasz" title="A válasz szövege" note="itt átírhatod" open={!c.draft_summary}>
          <div className="stack">
            <details className="small" data-testid="recipients" style={{ minWidth: 0 }}><summary className="muted ellipsis">Címzett: <b>{to || '—'}</b>{cc ? ` · CC: ${cc}` : ''} · {bccOn ? `Márk másolatban (${copyMode.toUpperCase()})` : 'Márk nélkül'}</summary>
              <div className="stack" style={{ marginTop: 8 }}>
                <div className="field"><label htmlFor="to">Címzett</label><input id="to" type="text" value={to} onChange={(e) => { setTo(e.target.value); setDirty(true); }} /></div>
                <div className="field"><label htmlFor="cc">Másolat (CC)</label><input id="cc" type="text" value={cc} onChange={(e) => { setCc(e.target.value); setDirty(true); }} /></div>
                <label className="row small"><input type="checkbox" checked={replyAll} onChange={(e) => toggleReplyAll(e.target.checked)} style={{ width: 20, height: 20 }} /> Válasz mindenkinek</label>
                <label className="row small" data-testid="bcc-toggle"><input type="checkbox" checked={bccOn} onChange={(e) => { setBccOn(e.target.checked); setDirty(true); }} style={{ width: 20, height: 20 }} /> Márk másolatban ({copyMode === 'cc' ? 'CC' : 'BCC'})</label>
              </div>
            </details>
            <div className="field"><label htmlFor="body">Levél szövege ({c.draft_lang === 'hu' ? 'magyar' : 'angol'})</label>
              <textarea id="body" value={body} onChange={(e) => { setBody(e.target.value); setDirty(true); }} data-testid="draft-body" /></div>
            {ph.length > 0 && <div className="alert warn small" data-testid="incomplete-warning">A szövegben kitöltetlen rész maradt ({[...new Set(ph)].join(', ')}) – javítsd, különben nem küldhető.</div>}
            <div className="row">
              <button className="btn" disabled={!dirty || busy} onClick={save}>Mentés</button>
              <span className="spacer" />
              <button className="btn primary" disabled={busy || ph.length > 0 || !body.trim()} data-testid="detail-send"
                onClick={async () => { if (dirty && !(await save())) return; setSending(true); }}>OK és küldés</button>
            </div>
          </div>
        </Fold>
      )}
      {coach && <Fold id="valtoztass" title="Mit változtassak?" note="a Claude átírja">{coach}</Fold>}
      <MeetingPanel c={c} meetings={data.meetings ?? []} open={meetingOpen} setOpen={setMeetingOpen} />

      <div className="section-title">Részletek</div>
      <div className="folds">
        {(game || letterMedia || c.store_check || data.evaluation || (data.keys ?? []).length > 0 || (c.links ?? []).length > 0) && <Fold id="jatek" title={`Játék és linkek${(data.keys ?? []).length ? ' · 🔑 kulcs' : ''}`} note={game?.name}>
          {game && <GameHero g={game} />}
          {!game && letterMedia && <LetterVideos m={letterMedia} />}
        {!game && (c as typeof c & { game_id?: string | null }).game_id && <Link className="lnk small" href={`/jatekok/${(c as typeof c & { game_id?: string | null }).game_id}`} data-testid="thread-game-link">◈ Játék adatlap ›</Link>}
        {(data.keys ?? []).length > 0 && (
          <div className="keys small" data-testid="game-keys"><b>🔑 Kulcs a levélben</b> <span className="tiny muted">(csak belső – ne továbbítsd partnernek)</span>
            {(data.keys ?? []).map((k) => <div key={k.code} className="row" style={{ gap: 6 }}><span className="tiny muted">{k.platform}:</span><code>{k.code}</code>
              <button className="tbtn sub" onClick={() => navigator.clipboard?.writeText(k.code)} aria-label={`${k.code} másolása`}>Másolás</button></div>)}
          </div>
        )}
          {(c.links ?? []).length > 0 && <div className="row" style={{ gap: 14 }}>{(c.links ?? []).map((l) => <a key={l.url} className="lnk" href={l.url} target="_blank" rel="noopener noreferrer">{l.label}</a>)}</div>}
          {(c.project_id || c.topic) && <a className="tiny muted" href={`/levelek/tema/${encodeURIComponent(c.project_id ? 'p:' + c.project_id : 't:' + (c.topic ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim())}`}>A téma összes levele ›</a>}
          <StoreCard c={c} />
      {data.evaluation && (
        <details className="card" data-testid="thread-evaluation"><summary className="small"><b>Játék-adatok</b> <span className="tiny muted">(levelekből és a boltból, pont nélkül)</span></summary>
          <div style={{ marginTop: 8 }}><EvaluationPanel e={data.evaluation} threadId={c.id} /></div></details>
      )}
        </Fold>}
        {(data.publisherScore || c.is_pitch) && <Fold id="pont" title="Pontszám és döntés" note={data.publisherScore ? undefined : 'még nincs'}>
          {data.publisherScore ? <PublisherScorePanel s={data.publisherScore} threadId={data.card.id} />
            : <div className="small muted" data-testid="ps-pending"><b>Publisher Score:</b> még nincs – a Claude a következő futáskor pontozza.</div>}
        </Fold>}
        {(c.summary || messages.length >= 3) && <Fold id="osszefoglalo" title="Részletes összefoglaló" note={c.summary?.open.length ? `${c.summary.open.length} nyitott kérdés` : undefined}><SummaryCard c={c} messageCount={messages.length} /></Fold>}
        {saved}
        {data.jobs.length > 0 && <Fold id="kuldesek" title={`Küldések (${data.jobs.length})`} open={data.jobs.some((j) => j.status === 'sikertelen' || j.status === 'ellenorzes_alatt')}>
          <div className="stack">
            {data.jobs.map((j) => (
              <div key={j.id} className="card stack small">
                <div className="row">{statusBadge(j.status)}<span className="muted">{fmtDateTime(j.approved_at)} · {j.draft_version}. verzió</span></div>
                <div className="rcpt">Címzett: {j.to_addrs.join(', ')}{j.cc_addrs?.length ? ` · CC: ${j.cc_addrs.join(', ')}` : ''}{j.bcc_addrs.length ? ` · BCC: ${j.bcc_addrs.join(', ')}` : ''}</div>
                {j.last_error && <div className="muted">{j.last_error}</div>}
                <div className="row">
                  {j.status === 'ellenorzes_alatt' && <button className="btn small" disabled={busy} onClick={() => job(j.id, 'reconcile')}>Visszaellenőrzés</button>}
                  {j.status === 'sikertelen' && <button className="btn small" disabled={busy} onClick={() => job(j.id, 'retry')}>Újrapróbálás</button>}
                </div>
              </div>
            ))}
          </div>
        </Fold>}
        <Fold id="kezeles" title="Kezelés" note="olvasottság, prioritás, projekt">
        <div className="row" style={{ gap: 8 }}>
          <span className={`tiny ${c.unread ? '' : 'muted'}`} data-testid="read-state">{c.unread ? '● Olvasatlan' : 'Olvasott'}</span>
          <button className="tbtn sub" style={{ minHeight: 30, fontSize: 12 }} disabled={busy} onClick={toggleRead} data-testid="toggle-read">{c.unread ? 'Olvasottnak jelölöm' : 'Olvasatlannak jelölöm'}</button>
        </div>
        <details className="small" data-testid="thread-manage"><summary className="muted">Kezelés (prioritás, projekt, szabály)</summary>
        <div className="stack" style={{ marginTop: 8 }}>
        <div className="row">
          <label className="small muted" htmlFor="prio">Felülbírálat:</label>
          <select id="prio" value={c.priority} style={{ width: 'auto', minHeight: 36 }} disabled={busy}
            onChange={(e) => act({ type: 'priority', value: e.target.value }, 'Prioritás módosítva.')}>
            <option value="surgos">Magas</option><option value="fontos">Közepes</option><option value="alacsony">Alacsony</option>
          </select>
        </div>
        <div className="row small">
          <span className="muted">Projekt:</span>
          <select aria-label="Kapcsolás projekthez" value={c.project_id ?? ''} style={{ width: 'auto', minHeight: 36 }} disabled={busy}
            onChange={(e) => act({ type: 'link', projectId: e.target.value || null }, 'Projektkapcsolás mentve.')}>
            <option value="">– nincs –</option>
            {data.projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          {!c.project_id && c.project_suggestion && (
            <button className="btn small" disabled={busy} onClick={() => act({ type: 'link', projectId: c.project_suggestion }, 'Projekthez kapcsolva.')}>
              Javaslat: {c.suggestion_name} – kapcsolom
            </button>
          )}
        </div>
        {!c.project_id && (
          <div className="row small"><span className="muted">Új projekt ebből a levélből:</span>
            <button className="btn small" disabled={busy} onClick={() => setNewProj('futo')} data-testid="new-project-from-thread">Futó projekt</button>
            <button className="btn small" disabled={busy} onClick={() => setNewProj('asztalon')}>Asztalra</button>
          </div>
        )}
        {(() => {
          const lastIn = [...messages].reverse().find((m) => m.direction === 'in');
          if (!lastIn) return null;
          const addr = lastIn.from_addr.toLowerCase(); const dom = '@' + (addr.split('@')[1] ?? '');
          const rule = async (pattern: string) => {
            if (!confirm(`Mostantól minden levél innen: ${pattern} → Tájékoztató (nem kerül a Döntésre vár közé, és nem megy AI-hoz). Folytatod?`)) return;
            setBusy(true);
            const r = await api<{ error?: string }>('/api/sender-rules', 'POST', { pattern, category: 'tajekoztato', threadId: c.id });
            setBusy(false);
            setMsg(r.ok ? { k: 'ok', t: 'Szabály mentve, a levelezés Tájékoztató lett. A Beállításokban visszavonható.' } : { k: 'bad', t: r.data?.error ?? 'Nem sikerült.' });
            router.refresh();
          };
          return (
            <details className="small"><summary className="muted">Mindig Tájékoztató legyen…</summary>
              <div className="row" style={{ marginTop: 6 }}>
                <button className="btn small" disabled={busy} onClick={() => rule(addr)} data-testid="rule-address">Ettől a feladótól</button>
                {!isFreeMailDomain(dom) && <button className="btn small" disabled={busy} onClick={() => rule(dom)}>Ettől a domaintől ({dom})</button>}
              </div>
            </details>
          );
        })()}
        {newProj && (() => {
          const lastIn = [...messages].reverse().find((m) => m.direction === 'in');
          const dom = lastIn?.from_addr.split('@')[1]?.toLowerCase() ?? '';
          const free = isFreeMailDomain(dom);
          return <ProjectForm kind={newProj} fromThreadId={c.id} onClose={() => setNewProj(null)}
            initial={{ ...emptyProject, name: c.subject.replace(/^((re|fw|fwd|vá|tov)\s*:\s*)+/i, '').slice(0, 200), external_decider: lastIn?.from_name ?? '',
              partner_domains: dom && !free ? dom : '', ball: 'nalunk' }} />;
        })()}
        </div>
        </details>
        </Fold>
      </div>
      <details className="card" data-testid="more-actions" open={c.state === 'nem_igenyel' || c.state === 'kesobbre' || c.category === 'tajekoztato'}>
      <summary className="small muted">További műveletek (Későbbre, Továbbítás, Törlés…)</summary>
      <div className="stack" style={{ marginTop: 8 }}>
        <div className="row" style={{ gap: 8 }}>
          <button className="btn small" disabled={busy} data-testid="forward-mark" onClick={async () => {
            const note = prompt('Megjegyzés Márknak (nem kötelező):', '');
            if (note === null) return;
            setBusy(true);
            const r = await api<{ error?: string; to?: string[] }>(`/api/threads/${c.id}/forward`, 'POST', { note });
            setBusy(false);
            setMsg(r.ok ? { k: 'ok', t: `Továbbítva Márknak (${(r.data.to ?? []).join(', ')}).` } : { k: 'bad', t: r.data?.error ?? 'Nem sikerült.' });
          }}>Továbbítás Márknak</button>
          <button className="btn small danger" disabled={busy} data-testid="delete-thread" onClick={async () => {
            if (!confirm('Törlöd innen ezt a levelezést? A Gmailben megmarad; ha új levél jön bele, újra megjelenik.')) return;
            await act({ type: 'torles' }, 'Törölve az appból (a Gmailben megmaradt).');
            router.push('/levelek');
          }}>Törlés az appból</button>
        </div>
        {c.state !== 'nem_igenyel' && c.state !== 'megvalaszolva' && (
          <>
            <div className="lbl">Későbbre</div>
            <div className="row">{presets().map(([l, d]) => <button key={l} className="btn small" disabled={busy} onClick={() => act({ type: 'kesobbre', until: d.toISOString() }, `Későbbre téve: ${fmtDateTime(d)}`)}>{l}</button>)}</div>
            <div className="row">
              <input type="datetime-local" aria-label="Későbbre időpont" value={snooze} onChange={(e) => setSnooze(e.target.value)} style={{ flex: 1, minWidth: 180 }} />
              <button className="btn small" disabled={busy} onClick={() => act({ type: 'kesobbre', until: new Date(snooze).toISOString() }, 'Későbbre téve.')}>Beállítás</button>
            </div>
          </>
        )}
        {(c.state === 'nem_igenyel' || c.category === 'tajekoztato' || c.state === 'kesobbre') && (
          <button className="btn" disabled={busy} onClick={() => act({ type: 'visszasorol' }, 'Visszasorolva a válaszra váró levelek közé.')}>Visszasorolás: válaszra vár</button>
        )}
        {c.category === 'normal' && c.state !== 'megvalaszolva' && (
          <button className="btn ghost small" disabled={busy} onClick={() => act({ type: 'category', value: 'tajekoztato' }, 'Tájékoztatóba sorolva.')}>Tájékoztató (hírlevél, értesítés)</button>
        )}
        {demo && c.state === 'valaszra_var' && (
          <button className="btn ghost small" disabled={busy} onClick={async () => { setBusy(true); await api('/api/demo/incoming', 'POST', { threadId: c.id }); setBusy(false); setMsg({ t: 'Demó: új levél érkezett a szálba – a régi tervezet érvénytelen lett, új készült.', k: 'info' }); router.refresh(); }}>
            Demó: új bejövő levél szimulálása ebbe a szálba
          </button>
        )}
      </div>
      </details>

      {sending && c.draft_id && <SendSheet draftId={c.draft_id} mode="egyedi" onClose={() => setSending(false)} onDone={() => router.refresh()} onSent={() => goBack(router, '/levelek')} />}

      {/* mobilon mindig kéznél: a fő műveletek alul, a menüsor fölött */}
      <nav className="actionbar" aria-label="Műveletek" data-testid="actionbar">
        {canReply && <button className="tbtn" onClick={() => { openFold('valasz'); document.getElementById('body')?.scrollIntoView({ behavior: 'smooth', block: 'center' }); }}>Válasz</button>}
        <button className="tbtn sub" onClick={() => setMeetingOpen(true)} data-testid="meeting-open">📅 Meeting</button>
        {c.state !== 'nem_igenyel' && c.state !== 'megvalaszolva' && <button className="tbtn sub" disabled={busy} onClick={() => act({ type: 'nem_igenyel' }, 'Nem igényel választ – áthelyezve.')} data-testid="bar-no-reply">Nincs válasz</button>}
      </nav>
    </div>
  );
}
