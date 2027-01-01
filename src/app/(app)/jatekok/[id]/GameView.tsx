'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/components/api';
import { Fold } from '@/components/Fold';
import { FinanceEditor, type FinanceProps } from '@/components/FinanceEditor';
import { MarketingBudgetCard } from '@/components/MarketingBudgetCard';
import type { BudgetView } from '@/lib/marketing-budget';
import type { gameDetail } from '@/lib/games';
import type { CompetitorView } from '@/lib/games/competitors';
import type { SuggestView } from '@/lib/games/competitor-suggest';
import { Competitors } from './Competitors';
import { SimilarGames } from '@/components/SimilarGames';
import type { SimilarView } from '@/lib/similar-view';
import { PlayerVoice } from './PlayerVoice';
import type { VoiceView } from '@/lib/games/review-analysis';
import { OwnSales } from './OwnSales';
import { QaSummary } from './QaSummary';
import type { GameQa } from '@/lib/qa';
import type { MonthRow } from '@/lib/own-data';
import { PLATFORM_LABEL, type PostRow } from '@/lib/content/shared';
import { BALL_LABEL, FIELD_LABEL, STAGE_LABEL, STAGES, type Stage } from '@/lib/games/util';
import { screenName, shownScore } from '@/lib/ps-subs';
import { PsBadge, prescreenLabel } from '@/components/PsBadge';
import { ReleaseTracking } from '@/components/ReleaseTracking';
import type { ReleaseRow } from '@/lib/release-tracking';

import { DeskStepsCard } from '@/components/DeskStepsCard';
import { AdviceCard, IntelHistory, IntelImages, mailFile } from '@/components/GameIntel';
import type { DeskSteps } from '@/lib/desk-steps';
import type { GameIntelView } from '@/lib/game-intel';

type D = NonNullable<Awaited<ReturnType<typeof gameDetail>>>;
const KIND: Record<string, string> = { teny: 'TÉNY', allitas: 'ÁLLÍTÁS', becsles: 'BECSLÉS', belso: 'BELSŐ' };
const SRC: Record<string, string> = { store: 'bolt', email: 'levél', deck: 'pitch deck', kezi: 'kézi', csv: 'CSV', ai: 'AI', belso: 'belső', scout: 'felderítés', kep: 'képről leolvasva' };
const LINK: Record<string, string> = { steam: 'Steam', quest: 'Meta Quest', store: 'Bolt', demo: 'Demó / build', trailer: 'Videó', deck: 'Pitch deck', web: 'Weboldal', egyeb: 'Egyéb' };
const day = (s: string | null) => (s ? new Intl.DateTimeFormat('hu-HU', { timeZone: 'Europe/Budapest', year: 'numeric', month: 'short', day: 'numeric' }).format(new Date(s)) : '—');

export function GameView({ intel = null, steps = null, d, finance, competitors, sales, voice, qa, posts, release, admin, marketing, suggest, similar, top, publisher, qaExtra }: { /** lenyíló rész a kiadóról */ publisher?: React.ReactNode; /** a játék útja és a következő lépés (GamePath) */ top?: React.ReactNode; qaExtra?: React.ReactNode; /** csak Admin / Csapattag */ intel?: GameIntelView | null; steps?: DeskSteps | null; similar?: SimilarView | null; d: D; finance: FinanceProps | null; marketing: BudgetView | null; competitors: CompetitorView | null; suggest?: SuggestView | null; sales: MonthRow[] | null; voice: VoiceView; qa: GameQa | null; posts: PostRow[]; release: ReleaseRow | null; admin: boolean }) {
  const router = useRouter();
  const g = d.game;
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [newName, setNewName] = useState(g.name);
  const [nameMsg, setNameMsg] = useState('');
  const rename = async () => {
    setBusy(true); setNameMsg('');
    const r = await api<{ error?: string }>(`/api/games/${g.id}/name`, 'POST', { name: newName.trim() });
    setBusy(false); setNameMsg(r.ok ? 'Átnevezve.' : r.data?.error ?? 'Nem sikerült – próbáld újra.');
    if (r.ok) router.refresh();
  };
  const [stage, setStage] = useState<Stage>(g.stage);
  const [ball, setBall] = useState(g.ball);
  const [next, setNext] = useState(g.next_step);
  const act = async (url: string, b: unknown, ok: string) => { setBusy(true); const r = await api<{ error?: string; warning?: string | null }>(url, 'POST', b); setBusy(false); setMsg(r.ok ? [ok, r.data?.warning].filter(Boolean).join(' ') : r.data?.error ?? 'Nem sikerült.'); router.refresh(); };
  const fields = [...new Set(d.facts.map((f) => f.field))];
  // „Új”: a fejlesztő legutóbbi leveléből való, és van korábbi levélből származó adat is
  const mailed = d.facts.filter((f) => ['email', 'kep'].includes(f.source_type) && f.source_at && f.source_ref).sort((a, b) => new Date(b.source_at!).getTime() - new Date(a.source_at!).getTime());
  const newest = mailed.some((f) => f.source_ref !== mailed[0].source_ref) ? mailed[0].source_ref : null;
  const internal = d.events.filter((e) => e.kind === 'belso');
  return (
    <div className="stack" data-testid="game">
      {msg && <div className="card small" role="status">{msg}</div>}
      {d.merges.length > 0 && d.merges.map((m) => (
        <div key={m.id} className="alert warn small" data-testid="game-merge">Lehet, hogy ugyanaz, mint <Link href={`/jatekok/${m.other_id}`}><b>{m.other_name}</b></Link>: {m.reason}
          <div className="row" style={{ gap: 6, marginTop: 6 }}>
            <button className="btn small" disabled={busy} onClick={() => confirm(`Összevonod? „${m.other_name}” adatai ide kerülnek.`) && act('/api/games/merge', { action: 'merge', keep: g.id, drop: m.other_id }, 'Összevonva.')}>Összevonás ide</button>
            <button className="btn ghost small" disabled={busy} onClick={() => act('/api/games/merge', { action: 'reject', id: m.id }, 'Külön maradnak.')}>Nem ugyanaz</button>
          </div></div>
      ))}
      {top}
      {steps && intel?.onDesk && <DeskStepsCard s={steps} admin={admin} />}
      <div className="folds" data-testid="game-folds">
        {publisher}
        {intel && (intel.advice || intel.onDesk) && <Fold id="g-elemzes" title="Átfogó elemzés" note={intel.advice ? 'kész' : 'készül'}>
<AdviceCard a={intel.advice} at={intel.adviceAt} waiting={intel.onDesk} />
        </Fold>}
        <Fold id="g-level" title="Levelezés és projektek" note={d.threads.length ? `${d.threads.length} levelezés` : 'még nincs'}>
      <div className="sec">Levelezés és projektek</div>
      <div className="card stack" style={{ gap: 4 }}>
        {d.threads.length === 0 && d.projects.length === 0 && <div className="tiny muted">Még nincs kapcsolódó levél vagy projekt.</div>}
        {d.threads.map((t) => <Link key={t.id} href={`/levelek/${t.id}`} className="lnk small">{t.internal ? 'Belső: ' : ''}{t.subject} <span className="tiny muted">{day(t.last_message_at)}</span></Link>)}
        {d.projects.map((p) => <Link key={p.id} href={`/${p.kind === 'asztalon' ? 'asztalon' : 'projektek'}/${p.id}`} className="lnk small">Projekt: {p.name}</Link>)}
      </div>
      {d.contacts.length > 0 && <>
        <div className="sec">Kapcsolattartók</div>
        <div className="card stack" style={{ gap: 4 }}>{d.contacts.map((c) => <div key={c.email} className="small">{c.name || c.email} <span className="tiny muted">{c.name ? c.email : ''} · utoljára {day(c.last_at)}</span></div>)}</div>
      </>}
      {internal.length > 0 && <>
        <div className="sec">Márk és a csapat visszajelzései</div>
        <div className="card stack" style={{ gap: 6 }} data-testid="game-internal">{internal.map((e) => <div key={e.id} className="small"><span className="tiny muted">{day(e.at)}</span> {e.text}</div>)}</div>
      </>}
        </Fold>
        <Fold id="g-megtudtuk" title="Amit eddig megtudtunk" note={fields.length ? `${fields.length} adat` : 'még nincs adat'}>
      <div className="sec" id="megtudtuk">Amit eddig megtudtunk</div>
      {intel && intel.siblings.length > 0 && <div className="tiny" data-testid="game-siblings">Ugyanabban a levelezésben: {intel.siblings.map((s, i) => <span key={s.id}>{i > 0 && ', '}<Link href={`/jatekok/${s.id}`}>{s.name}</Link></span>)}</div>}
      {intel?.pending && <div className="tiny muted" data-testid="game-intel-pending">Van olyan levél, amit a Claude még nem olvasott ki. A következő futáskor kerül ide.</div>}
      <div className="card" data-testid="game-facts">
        {fields.length === 0 && <div className="tiny muted">Még nincs adat.</div>}
        {fields.map((f) => {
          const all = d.facts.filter((x) => x.field === f);
          const cur = all.filter((x) => !x.superseded_at), old = all.filter((x) => x.superseded_at);
          return (
            <div key={f} className="fact">
              <div className="tiny muted">{FIELD_LABEL[f] ?? f}</div>
              {cur.map((x) => <div key={x.id}><b>{x.value}</b> {newest && x.source_ref === newest && ['email', 'kep'].includes(x.source_type) && <span className="badge b-info" data-testid="fact-new">Új</span>} <span className="ktag">{KIND[x.kind]}</span> <span className="tiny muted">{SRC[x.source_type]} · {day(x.source_at)}</span>{x.quote ? <div className="tiny muted">„{x.quote}”{x.source_type === 'kep' && x.source_ref && x.source_idx !== null && <> <a href={mailFile(x.source_ref, x.source_idx)} target="_blank" rel="noreferrer" data-testid="fact-image">Kép megnyitása ›</a></>}</div> : null}</div>)}
              {old.map((x) => <div key={x.id} className="tiny" data-testid="fact-old"><span className="old">{x.value}</span> <span className="muted">korábban ({SRC[x.source_type]}, {day(x.source_at)})</span></div>)}
            </div>
          );
        })}
      </div>

      {intel && <IntelImages v={intel} />}
      {intel && <IntelHistory v={intel} />}
        </Fold>
        {(qa || qaExtra) && <Fold id="g-teszt" title="Teszt" note={qa?.reports.length ? `${qa.scoreMedian} / 100` : 'még nincs értékelés'}>
      {qa && <QaSummary gameId={g.id} qa={qa} />}
{qaExtra}
        </Fold>}
        <Fold id="g-pont" title="Pontszám" note={d.ps ? `${shownScore(d.ps.scoreMin, d.ps.scoreMax)} pont` : 'még nincs'}>
      <div className="sec">Publisher Score</div>
      {/* Dani 2026-12-16: a régi, szabályalapú pontszám helyett a Publisher Score látszik (a játék levelezései közül a legjobb legutóbbi) */}
      <div className="card row" style={{ gap: 8 }} data-testid="game-score">
        <PsBadge ps={d.ps ?? null} />
        {d.ps ? <span className="small">{screenName(d.ps.stage)}: {prescreenLabel(d.ps.prescreen)} · adatbizalom {d.ps.trust}/100 {d.ps.threadId ? <> · <Link className="lnk" href={`/levelek/${d.ps.threadId}`}>részletek és döntés a levelezésnél</Link></> : ' · levelezés nélkül, bolti adatból (felderített játék)'}</span>
          : <span className="small muted">{d.threads.length ? 'Még nincs – a Claude a következő futáskor pontozza (ha a levelezés játékbeküldés).' : 'Nincs levelezés ehhez a játékhoz, ezért Publisher Score sincs.'}</span>}
      </div>

      {similar && <div className="card" style={{ marginTop: 8 }} data-testid="game-similar"><SimilarGames v={similar} target={{ gameId: g.id }} canEdit /></div>}
        </Fold>
        <Fold id="g-piac" title="Piac és versenytársak">
      {competitors && <Competitors gameId={g.id} v={competitors} sug={suggest} top={(voice.latest?.actions ?? []).map((a, i) => ({ title: a.title, kind: a.kind, decision: voice.latest?.decisions[i] ?? null })).filter((a) => a.decision !== 'elutasitva').slice(0, 3)} />}
      {release && <ReleaseTracking r={release} admin={admin} />}
      {competitors && <PlayerVoice gameId={g.id} v={voice} hasCompetitors={competitors.active.length > 0} />}
      {d.metrics.length > 0 && <>
        <div className="sec">Nyilvános bolti mutatók időben</div>
        <div className="card small" data-testid="game-metrics">
          {d.metrics.map((m) => <div key={m.store + m.day} className="row" style={{ gap: 8 }}><span className="tiny muted" style={{ minWidth: 86 }}>{m.day}</span><span>{m.store === 'steam'
            ? `Steam: ${m.reviews_total ?? '–'} értékelés${m.positive_pct ? `, ${Number(m.positive_pct)}% pozitív` : ''}${m.ccu_avg ? ` · átl. ${Number(m.ccu_avg)} egyidejű játékos` : ''}`
            : `Quest: ${m.rating ?? '–'} ★ (${m.rating_count ?? '–'} értékelés)`}</span></div>)}
          <div className="tiny muted">Az értékelések száma nem eladás, a letöltés nem egyedi játékos.</div>
        </div>
      </>}
        </Fold>
        {(finance || marketing || sales) && <Fold id="g-penz" title="Pénzügy">
      {finance && <div id="penzugy" data-testid="game-finance"><FinanceEditor {...finance} /></div>}
      {marketing && <MarketingBudgetCard gameId={g.id} admin={admin} initial={marketing} />}
      <div className="tiny muted">Minden szám a megadott bemenetből számolódik; amit nem adsz meg, azzal nem számol (nem talál ki sávot). A játék összbevétele és az Arctavia eredménye külön sorban.</div>
      {sales && <OwnSales rows={sales} />}
        </Fold>}
        <Fold id="g-tartalom" title="Tartalmak és linkek" note={posts.length ? `${posts.length} poszt` : undefined}>
      <div className="sec">Kiment tartalmak</div>
      <div className="card stack" style={{ gap: 4 }} data-testid="game-content">
        {posts.length === 0 && <div className="tiny muted">Még nincs ehhez a játékhoz felvett tartalom.</div>}
        {posts.map((p) => (
          <div key={p.id} className="small" style={{ overflowWrap: 'anywhere' }}>
            <span className="badge b-info">{PLATFORM_LABEL[p.platform]}</span> <a className="lnk" href={p.url} target="_blank" rel="noopener noreferrer">{p.title ?? p.url}</a>
            <span className="tiny muted"> · {day(p.published_at)} · nézés: {p.latest?.views === null || p.latest?.views === undefined ? '—' : new Intl.NumberFormat('hu-HU').format(p.latest.views)}</span>
          </div>
        ))}
        <Link className="lnk tiny" href={`/tartalmak?game=${g.id}`} data-testid="game-content-link">Összes tartalom és új felvétele →</Link>
      </div>
      {d.links.length > 0 && <>
        <div className="sec">Linkek</div>
        <div className="card stack" style={{ gap: 4 }}>
          {d.links.map((l) => <div key={l.id} className="small"><a className="lnk" href={l.url} target="_blank" rel="noopener noreferrer">{LINK[l.kind] ?? l.kind}</a> <span className="tiny muted">{SRC[l.source_type] ?? l.source_type}{l.checked_at ? ` · ellenőrizve ${day(l.checked_at)}` : l.source_at ? ` · ${day(l.source_at)}` : ''}</span></div>)}
        </div>
      </>}
        </Fold>
        <Fold id="g-adatlap" title="Adatlap, előzmények, kezelés">
      <div className="card stack" style={{ gap: 6 }}>
        <div className="tiny muted">{[g.platforms.join(', ') || g.platform_group, g.genre, g.developer && `Fejlesztő: ${g.developer}`, g.release_state].filter(Boolean).join(' · ')}</div>
        {g.aliases.length > 0 && <div className="tiny muted">Más néven: {g.aliases.join(', ')}</div>}
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <span className="badge b-info" data-testid="game-stage">{STAGE_LABEL[g.stage]}</span>
          {g.ball && <span className={`badge ${g.ball === 'nalunk' ? 'b-warn' : 'b-muted'}`} data-testid="game-ball">{BALL_LABEL[g.ball as keyof typeof BALL_LABEL]}</span>}
          {g.has_demo && <span className="badge">van demó</span>}
          <span className="tiny muted">{g.stage_by === 'kezi' ? 'kézzel beállítva' : 'a levelezésből'}</span>
        </div>
        {g.next_step && <div className="small"><b>Következő lépés:</b> {g.next_step}</div>}
        {g.stage_reason && <div className="tiny muted">{g.stage_reason}{g.stage_quote ? <> – „<i>{g.stage_quote}</i>”</> : null}</div>}
        <div className="tiny muted">Első kapcsolat: {day(g.first_contact_at)} · Utolsó: {day(g.last_contact_at)}</div>
      </div>
      {/* Dani 2026-12-28: a rossz (levéltárgyból lett) játéknév itt javítható; amit ember ír, azt a Claude nem írja felül */}
      {qa && <details className="card small" style={{ marginTop: 8 }} data-testid="game-rename"><summary>Név javítása</summary>
        <div className="row" style={{ gap: 6, marginTop: 8 }}>
          <input type="text" style={{ flex: 1, minWidth: 0 }} aria-label="A játék neve" maxLength={80} value={newName} onChange={(e) => setNewName(e.target.value)} data-testid="game-rename-input" />
          <button className="btn small" disabled={busy || newName.trim().length < 2 || newName.trim() === g.name} data-testid="game-rename-save"
            onClick={rename}>Mentés</button>
        </div>
        {nameMsg && <div className="muted" role="status" style={{ marginTop: 6 }}>{nameMsg}</div>}</details>}
      <div className="sec">Idővonal</div>
      <div className="tl" data-testid="game-timeline">
        {d.events.length === 0 && <div className="tiny muted">Még nincs esemény.</div>}
        {d.events.map((e) => <div key={e.id} className="small"><div className="tiny muted">{day(e.at)}</div>{e.text}</div>)}
      </div>
      <details className="card small" data-testid="game-manage"><summary>Állapot kézzel</summary>
        <div className="stack" style={{ gap: 6, marginTop: 8 }}>
          <select value={stage} onChange={(e) => setStage(e.target.value as Stage)} aria-label="Állapot">{STAGES.map((s) => <option key={s} value={s}>{STAGE_LABEL[s]}</option>)}</select>
          <select value={ball} onChange={(e) => setBall(e.target.value)} aria-label="Kinél a labda">{Object.entries(BALL_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
          <input type="text" value={next} onChange={(e) => setNext(e.target.value)} placeholder="Következő lépés" aria-label="Következő lépés" />
          <div className="row" style={{ gap: 6 }}>
            <button className="btn" disabled={busy} onClick={() => act(`/api/games/${g.id}/stage`, { stage, ball, nextStep: next }, 'Mentve. Amíg nem jön új levél, az AI nem írja felül.')} data-testid="stage-save">Mentés</button>
            <button className="btn ghost" disabled={busy} onClick={() => act(`/api/games/${g.id}/rebuild`, {}, 'Adatlap frissítve.')}>↻ Frissítés a levelekből</button>
          </div>
        </div>
      </details>
        </Fold>
      </div>
    </div>
  );
}
