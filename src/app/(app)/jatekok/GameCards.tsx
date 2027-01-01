'use client';
import Link from 'next/link';
import { GameWhenLine } from '@/components/PublisherInfo';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Media } from '@/components/FeaturedGames';
import { LeadSwipe } from '@/components/LeadSwipe';
import { BriefMore } from '@/components/StatusLine';
import { OutreachSteps } from '@/components/OutreachSteps';
import { SwipeDecide, useSwipeDecide } from '@/components/SwipeDecide';
import { api } from '@/components/api';
import { screenName, stageText } from '@/lib/ps-subs';
import type { GameCard, ScoutCard } from '@/lib/game-cards';

/**
 * Játékok fül (Dani 2026-12-17): minden játék kártya, mint a Ma kiemelt lehetőségeinél – a videó hang nélkül indul, amikor a kártya látszik;
 * alatta „Mit tudunk róla”; rákattintva lenyílik a teljes levelezés (csak Admin / Csapattag).
 */
const PRE = { atment: { t: 'átment', cls: 'b-ok' }, adat_kell: { t: 'adat kell', cls: 'b-warn' }, nem_ment_at: { t: 'nem ment át', cls: 'b-bad' } } as const;
const TONE = { ok: 'b-ok', warn: 'b-warn', bad: 'b-bad', muted: 'b-muted' } as const;

/** A már kiment megkeresésnél a döntés nem módosítható (a szerver is ezt nézi). */
const SENT = ['elkuldve', 'visszapattant'];
const DEC = { erdekel: 'Érdekel', nem_erdekel: 'Nem érdekel' } as const;
const host = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return 'forrás'; } };
const fmtN = (n: number) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
const Src = ({ f }: { f: { url: string; quote: string } }) => <> (<a className="lnk" href={f.url} target="_blank" rel="noopener noreferrer" title={f.quote}>{host(f.url)}</a>)</>;

/**
 * Projektkereső (Dani 2026-12-17): Projekt-pont (100; külön pontozás, a hiányzó adat 0), alatta a Publisher Score első szűrése („szerzett / 60”), potenciál-mondat, fejlesztő és kiadó külön,
 * forrás-linkek; Érdekel / Nem érdekel – módosítható, adminnál az „Érdekel” a megkereső levelet is kéri a Claude-tól. Minden állítás forrással (az app szó szerint ellenőrizte).
 */
function Scout({ gameId, s, canDecide, canOutreach }: { gameId: string; s: ScoutCard; canDecide: boolean; canOutreach: boolean }) {
  const router = useRouter();
  const swipe = useSwipeDecide();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const decide = async (decision: 'erdekel' | 'nem_erdekel' | null) => {
    if (decision && swipe) return swipe(decision);   // ugyanaz, mint a húzás: adminnál az „Érdekel” levelet is kér, és visszavonható
    setBusy(true); setMsg('');
    const r = await api(`/api/games/${gameId}/scout`, 'POST', { decision });
    setBusy(false);
    if (!r.ok) { setMsg((r.data as { error?: string })?.error ?? 'Nem sikerült.'); return; }
    setMsg(decision ? `Mentve: ${DEC[decision]}. Levelet nem ír és nem küld; bármikor módosítható.` : 'Döntés visszavonva – újra a nyitottak között.');
    router.refresh();
  };
  // proaktív fejlesztő-megkeresés (Dani 2026-12-20: „Egyelore csak admin”): a Claude megírja az első levelet – piszkozat lesz, semmi nem megy ki
  const requestOutreach = async () => {
    setBusy(true); setMsg('');
    const r = await api(`/api/games/${gameId}/dev-outreach`, 'POST', {});
    setBusy(false);
    if (!r.ok) { setMsg((r.data as { error?: string })?.error ?? 'Nem sikerült.'); return; }
    const run = (r.data as { run?: string | null })?.run;
    setMsg(run ? `Kérve (${run}).` : 'Kérve.');
    router.refresh();
  };
  const pr = s.project;
  // egy kártyán egy fő pontszám (Dani 2026-12-28): a szűrőn átment játéknál a Publisher Score, a Projekt-pont a részletek között
  const proj = (
    <div className="tiny" data-testid="proj-score">
      <b>Projekt-pont:</b>{' '}
      <span className={`badge ${pr.recommend ? 'b-ok' : 'b-muted'}`} data-testid="proj-points">{pr.total}/{pr.of}</span>
      {pr.missing > 0 && <span className="muted"> · nincs adat: {pr.missing} pontnyi szempont</span>}
    </div>
  );
  const details = s.website || s.prevGames.length || s.publishers.length || s.facts.length || s.contact || s.history.length;
  return (
    <div className="stack" style={{ gap: 4 }} data-testid="scout-info">
      {s.rank ? (
        <div className="tiny" data-testid="scout-rank">
          <b>Publisher Score (várható):</b>{' '}<span className="badge b-ok">{s.rank.shown}/100</span>
          <span className="muted"> · az adatok {s.rank.known}%-a ismert</span>
        </div>
      ) : proj}
      <details className="tiny" data-testid="proj-breakdown"><summary>Pontok részletei</summary>
        {s.rank && proj}
        <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
          {pr.criteria.map((c) => <li key={c.key} data-testid={`proj-c-${c.key}`}><b>{c.label}</b>: {c.points}/{c.weight}{c.rating !== null ? <span className="muted"> ({c.rating}/10 – {c.note})</span> : <span className="muted"> – {c.note}</span>}</li>)}
        </ul>
        {s.screen.score && <div style={{ marginTop: 4 }} data-testid="scout-screen-score"><b>Publisher Score</b> – {s.screen.score}</div>}
      </details>
      {s.leads.length > 0 && (
        <div className="tiny" data-testid="proj-leads"><b>Ahol feltűnt:</b>{' '}
          {s.leads.map((l, i) => <span key={l.url}>{i ? ' · ' : ''}<a className="lnk" href={l.url} target="_blank" rel="noopener noreferrer" title={l.title}>{l.label}{l.channel ? `: ${l.channel}` : ''}</a>
            {l.views !== null ? <span className="muted"> ({fmtN(l.views)} megtekintés)</span> : null}{l.unverified ? <span className="muted"> – keresőből, nem ellenőrzött</span> : null}</span>)}
        </div>
      )}
      <div className="tiny" data-testid="scout-score">
        <b>Első szűrés:</b>{' '}
        <span className={`badge ${s.screen.state === 'atment' ? 'b-ok' : s.screen.state === 'nem_ment_at' ? 'b-bad' : 'b-muted'}`} data-testid="scout-screen">{s.screen.state === 'atment' ? 'Átment' : s.screen.state === 'nem_ment_at' ? 'Nem ment át' : 'Még elemzés alatt'}</span>
        {s.screen.text && <>{' '}{s.screen.text}</>}
      </div>
      <div className="small" data-testid="scout-potential">{s.potentialText || <span className="muted tiny">Potenciál: még nincs – a chat a következő feldolgozáskor írja meg (forrás alapján).</span>}</div>
      <div className="tiny" data-testid="scout-dev">
        <b>Fejlesztő:</b> {s.devLine}{s.devType !== 'studio' && s.devName ? ` – ${s.devName}` : ''}{s.typeEvidence && <Src f={s.typeEvidence} />}
      </div>
      {s.studio && <div className={`tiny ${s.studio.big ? 'b-warn' : ''}`} data-testid="scout-studio" data-big={s.studio.big}><b>Stúdió mérete:</b> {s.studio.text}
        {s.studio.sources.map((x) => <span key={x.url}> · <a className="lnk" href={x.url} target="_blank" rel="noopener noreferrer">{x.label}</a></span>)}
        {s.studio.big && <div>Levél magától nem megy nekik.</div>}
        {s.studio.companyWaiting && <div className="muted" data-testid="scout-company-waiting">Hivatalos cégadatok: a Claude a következő feldolgozások egyikében utánanéz.</div>}
        {s.studio.company && !s.studio.company.some((c) => c.url) && <div className="muted" data-testid="scout-company-none">Hivatalos cégadatok: a Claude utánanézett, ellenőrizhető adatot nem talált.</div>}
        {s.studio.company?.some((c) => c.url) && <details data-testid="scout-company" open={s.decision === 'erdekel'}><summary>Hivatalos cégadatok</summary>
          {s.studio.company.map((c) => <div key={c.label} style={{ overflowWrap: 'anywhere' }}><b>{c.label}:</b> {c.url ? <>{c.text} <a className="lnk" href={c.url} target="_blank" rel="noopener noreferrer" title={c.quote}>({host(c.url)})</a></> : <span className="muted">{c.text}</span>}</div>)}</details>}
        {s.studio.details.length > 0 && <details data-testid="scout-studio-details"><summary>Miből számoltuk?</summary><ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>{s.studio.details.map((d) => <li key={d}>{d}</li>)}</ul>
          <div className="muted">Nyilvános értékelésszám × eladás/értékelés szorzó × ár. Nagyságrend, nem tényadat: az akciók, a bolti jutalék és az adó nincs benne.</div></details>}</div>}
      <div className="tiny" data-testid="scout-publisher"><b>Kiadó:</b> {s.publisher || <span className="muted">nincs adat</span>}{s.publisher ? <span className="muted"> (bolti adat)</span> : null}</div>
      {s.pubCheck && <div className={`tiny ${s.pubCheck.warn ? 'b-warn' : ''}`} data-testid="scout-pubcheck">{s.pubCheck.text}
        {s.pubCheck.url && <> <a className="lnk" href={s.pubCheck.url} target="_blank" rel="noopener noreferrer">(Steam-keresés)</a></>}</div>}
      {s.pubClaude && <div className="tiny" data-testid="scout-pubclaude"><b>Claude (forrással):</b> {s.pubClaude.text} <a className="lnk" href={s.pubClaude.url} target="_blank" rel="noopener noreferrer" title={s.pubClaude.quote}>({host(s.pubClaude.url)})</a></div>}
      <div className="tiny" data-testid="scout-sources">
        <b>Itt találtuk:</b> {s.sources.length ? s.sources.map((x, i) => <span key={x.label}>{i ? ' · ' : ''}<a className="lnk" href={x.url} target="_blank" rel="noopener noreferrer" data-testid="scout-source">{x.label}</a></span>) : <span className="muted">nincs bolti link</span>}
        {s.dataCredit && <span className="muted"> ({<a className="lnk" href={s.dataCredit.url} target="_blank" rel="noopener noreferrer">{s.dataCredit.label}</a>})</span>}
        {s.release && <span className="muted" data-testid="scout-release"> · {s.release}</span>}
      </div>
      {s.noQuest && <div className="tiny b-warn" data-testid="scout-noquest"><b>Platform:</b> {s.noQuest} – {s.watch ? 'Quest-változat nem ismert (a Steam nem mondja meg)' : 'Quest-változat nem említve'}</div>}
      {s.metaLine && <div className="tiny" data-testid="scout-meta"><b>Meta-oldal:</b> {s.metaLine}</div>}
      {s.noVideo && <div className="tiny b-warn" data-testid="scout-novideo">Nincs nyilvános videó.</div>}
      {details ? (
        <details className="small" data-testid="scout-details"><summary>Részletek – stúdió, korábbi játékok, kiadók (forrással)</summary>
          <div className="stack" style={{ gap: 4, marginTop: 6 }}>
            {s.website && <div className="tiny" data-testid="scout-website"><b>Hivatalos oldal:</b> {s.website.text}<Src f={s.website} /></div>}
            {s.prevGames.length > 0 && <div className="tiny"><b>Korábbi VR-játékok:</b><ul style={{ margin: 0, paddingLeft: 18 }} data-testid="scout-prev">{s.prevGames.map((f, i) => <li key={i}>{f.text}<Src f={f} /></li>)}</ul></div>}
            {s.publishers.length > 0 && <div className="tiny"><b>Kiadói kapcsolatok:</b><ul style={{ margin: 0, paddingLeft: 18 }} data-testid="scout-pubs">{s.publishers.map((f, i) => <li key={i}>{f.text}<Src f={f} /></li>)}</ul></div>}
            {s.facts.length > 0 && <ul className="tiny" style={{ margin: 0, paddingLeft: 18 }} data-testid="scout-facts">{s.facts.map((f, i) => <li key={i}>{f.text}<Src f={f} /></li>)}</ul>}
            {s.contact && <div className="tiny" data-testid="scout-contact"><b>Üzleti kapcsolat:</b> {s.contact.email ?? ''}{s.contact.email ? ' · ' : ''}<a className="lnk" href={s.contact.url} target="_blank" rel="noopener noreferrer">{host(s.contact.url)}</a></div>}
            {s.history.length > 0 && <div className="tiny muted" data-testid="scout-history"><b>Döntések:</b> {s.history.map((h) => `${h.decision ? DEC[h.decision] : 'visszavonva'} – ${h.by}, ${new Date(h.at).toLocaleString('hu-HU', { timeZone: 'Europe/Budapest', dateStyle: 'short', timeStyle: 'short' })}`).join(' · ')}</div>}
          </div>
        </details>
      ) : !s.researched && !s.studio?.company && !s.studio?.companyWaiting ? <div className="tiny muted">A stúdiónak a Claude a pontozáskor néz utána.</div> : null}
      <div className="tiny" data-testid="scout-decision"><b>Döntés:</b> {s.decision ? <span className={`badge ${s.decision === 'erdekel' ? 'b-ok' : 'b-muted'}`}>{DEC[s.decision]}</span> : <span className="muted">még nincs</span>}{s.decidedAt ? <span className="muted"> ({s.decidedAt})</span> : null}</div>
      {((canDecide && !SENT.includes(s.outreach?.status ?? '')) || (canOutreach && s.decision === 'erdekel' && !s.outreach)) && (
        <div className="p-actions" style={{ flexWrap: 'wrap', rowGap: 0 }}>
          {canDecide && s.decision !== 'erdekel' && <button type="button" className="cta" disabled={busy} onClick={() => decide('erdekel')} aria-pressed={false} data-testid="scout-yes">Érdekel</button>}
          {canOutreach && s.decision === 'erdekel' && !s.outreach && (
            <button type="button" className="cta" disabled={busy} onClick={requestOutreach} data-testid="dev-outreach-request">✉ Megkeresés</button>
          )}
          {canDecide && s.decision !== 'nem_erdekel' && <button type="button" className="pbtn" disabled={busy} onClick={() => decide('nem_erdekel')} aria-pressed={false} data-testid="scout-no">Nem érdekel</button>}
          {canDecide && s.decision && <button type="button" className="pbtn" disabled={busy} onClick={() => decide(null)} data-testid="scout-reset">Visszavonás</button>}
        </div>
      )}
      {canDecide && s.outreach && (
        <div data-testid="dev-outreach-state"><OutreachSteps gameId={gameId} status={s.outreach.status} autoAt={s.outreach.autoAt} link={canOutreach} /></div>
      )}
      {msg && <div className="tiny" role="status" data-testid="scout-msg">{msg}</div>}
    </div>
  );
}

type Msg = { threadId: string; subject: string; id: string; direction: 'in' | 'out'; from: string; at: string; body: string };

function Mail({ gameId, count }: { gameId: string; count: number }) {
  const [open, setOpen] = useState(false);
  const [msgs, setMsgs] = useState<Msg[] | null>(null);
  const [err, setErr] = useState('');
  const toggle = async () => {
    const next = !open;
    setOpen(next);
    if (next && !msgs) {
      const r = await api(`/api/games/${gameId}/mail`, 'GET');
      if (r.ok) setMsgs((r.data as { messages: Msg[] }).messages); else setErr((r.data as { error?: string })?.error ?? 'Nem sikerült betölteni.');
    }
  };
  return (
    <div className="stack" style={{ gap: 6 }}>
      <div className="p-actions">
        <button type="button" className="pbtn" onClick={toggle} aria-expanded={open} data-testid="game-mail-toggle">
          {open ? '▾' : '▸'} Teljes levelezés ({count} levél)
        </button>
        <span className="spacer" />
        <Link className="pbtn accent" href={`/jatekok/${gameId}`}>Adatlap ›</Link>
      </div>
      {open && (
        <div className="stack" style={{ gap: 6 }} data-testid="game-mail">
          {err && <div className="tiny bad">{err}</div>}
          {!msgs && !err && <div className="tiny muted">Betöltés…</div>}
          {msgs?.map((m, i) => (
            <div key={m.id} className={`card small stack gmsg ${m.direction === 'out' ? 'gmsg-out' : ''}`} style={{ gap: 4 }} data-testid="game-mail-msg">
              {(i === 0 || msgs[i - 1].threadId !== m.threadId) && <div className="tiny"><b>{m.subject}</b></div>}
              <div className="tiny muted">{m.direction === 'out' ? '↗ Mi' : `↘ ${m.from}`} · {m.at}</div>
              <div className="small" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{m.body.trim()}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function GameCards({ cards, canDecide = false, canOutreach = false }: { cards: GameCard[]; canDecide?: boolean; canOutreach?: boolean }) {
  return (
    <div className="gfeat" data-testid="game-cards">
      {cards.map((g) => (
        // levélből jött játék: ugyanaz a húzás, mint a Kiemelt lehetőségeknél (csak admin); talált játék: Érdekel / Nem érdekel
        <LeadSwipe key={g.id} threadId={g.lead?.threadId ?? ''} name={g.name} choice={g.lead?.choice ?? null} keepCard enabled={!!g.lead && canOutreach}>
        <SwipeDecide gameId={g.id} name={g.name} decision={g.scout?.decision ?? null} enabled={!!g.scout && canDecide && !g.scout.outreach} letter={canOutreach}>
        <article className="fcard gfcard gcard" data-testid="game-card">
          <div className="rbox"><Media g={g} />{g.scout && <span className={`rstate ${g.scout.state.kind}`} data-testid="release-state">{g.scout.state.label}</span>}</div>
          <div className="gbody">
            <Link href={`/jatekok/${g.id}`} className="p-title"><b>{g.name}</b></Link>
            {g.meta && <div className="p-meta">{g.meta}</div>}
            <div className="p-tags">
              {!g.scout && g.prescreen && <span className={`ptag ${PRE[g.prescreen].cls.replace('b-', '')}`}>{screenName(g.stage)}: {PRE[g.prescreen].t}</span>}
              {g.hasDemo && <span className="ptag">demó</span>}
              {g.qaSuggested && <Link href="/teszteles#javasolt" className="ptag info" style={{ textDecoration: 'none' }} title="Build / kulcs érkezett levélben – egy kattintással kiosztható" data-testid="game-card-qa-sugg">🧪 Tesztelésre javasolt</Link>}
              {g.steam && <span className="ptag" title="Az értékelés nem eladás">Steam: {g.steam}</span>}
              {g.scout && <span className="ptag" data-testid="scout-vr">{g.scout.noQuest ? (g.scout.watch ? 'VR (Steam)' : 'VR (Quest nélkül)') : 'Quest VR'}</span>}
              {g.scout?.watch && <span className="ptag" data-testid="scout-watch">{g.scout.watch.label}{g.scout.watch.earlyAccess && g.scout.watch.label !== 'Early Access' ? ' · Early Access' : ''}</span>}
              {g.scout?.pubCheck?.warn && <span className="ptag warn" data-testid="scout-nopub">valószínűleg nincs kiadója</span>}
              <span className="ptag" data-testid="game-came">{g.came}</span>
            </div>
            <div className="stack ginfo" data-testid="game-card-info">
              {g.info && <div className="whenline"><GameWhenLine i={g.info} /></div>}
              {g.mail?.summary && <p className="p-sum" data-testid="game-card-summary">{g.mail.summary}</p>}
              {g.mail && <BriefMore s={g.mail} />}
              {g.scout && <Scout gameId={g.id} s={g.scout} canDecide={canDecide} canOutreach={canOutreach} />}
              {g.mail && (
                <div className="p-line" data-testid="game-card-mailcount">
                  <b>Levélváltás:</b> {g.mail.messages} levél (tőlük {g.mail.inbound}, tőlünk {g.mail.outbound}){g.mail.threads > 1 ? `, ${g.mail.threads} levelezésben` : ''}{g.mail.lastAt ? ` · utolsó: ${g.mail.lastAt}` : ''}
                </div>
              )}
              {/* a megkeresésnél a lépéssor mondja meg, hol tartunk (a „még nem kerestük” ott már nem igaz) */}
              {!(canDecide && g.scout?.outreach) && <div className="p-line" data-testid="game-card-where">
                <b>Hol tartunk:</b> {g.stageLabel}{g.ballLabel && g.ballLabel !== '—' ? ` · ${g.ballLabel}` : ''}
                {g.nextStep ? ` · Következő lépés: ${g.nextStep}` : g.mail?.waitingFor ? ` · Mire várunk: ${g.mail.waitingFor}` : ''}
              </div>}
              {!g.scout && canDecide && <Link className="lnk small" href={`/teszteles?game=${g.id}`} data-testid="game-card-test">🧪 Kiadom tesztelésre ›</Link>}
              {!g.scout && g.stage && g.stage.stage < 3 && <details className="tiny" data-testid="game-card-points"><summary>Pontok részletei</summary><span data-testid="game-card-stage">{stageText(g.stage)}</span></details>}
              {!g.scout && <div className="p-line" data-testid="game-card-verdict"><b>Menjünk tovább?</b> <span className={`gverdict ${TONE[g.verdict.tone]}`}>{g.verdict.text}</span></div>}
            </div>
            {g.mail && g.mail.messages > 0 ? <Mail gameId={g.id} count={g.mail.messages} />
              : <div className="p-actions"><Link className="pbtn accent" href={`/jatekok/${g.id}`}>Adatlap ›</Link></div>}
          </div>
        </article>
        </SwipeDecide>
        </LeadSwipe>
      ))}
    </div>
  );
}
