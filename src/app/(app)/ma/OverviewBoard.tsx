'use client';
import Link from 'next/link';
import { Icon } from '@/components/Icon';
import { BriefingCard } from '@/components/BriefingCard';
import { useRouter } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import { api } from '@/components/api';
import { BatchSheet } from '@/components/BatchSheet';
import { GameFacts } from '@/components/GameFacts';
import { SendSheet } from '@/components/SendSheet';
import { DecisionLines } from '@/components/DecisionCard';
import { EvaluationPanel } from '@/components/EvaluationPanel';
import { PsBadge } from '@/components/PsBadge';
import { NoVideo, ThreadVideo } from '@/components/ThreadVideo';
import { FeaturedGames } from '@/components/FeaturedGames';
import type { Overview, OverviewItem } from '@/lib/overview';
import { fmtShort } from '@/lib/time';
import { TestDecisions } from './TestDecisions';
import { setMaView, type Todo, TodoLink, TodoQueue } from './TodoQueue';
import type { TestDecision } from '@/lib/test-decisions';
import { SyncStatusLine } from '@/components/SyncStatusLine';
import { RecapLine } from '@/components/RecapLine';
import type { SyncStatus } from '@/lib/inbox';
import { ITEMS_EXPLAIN, KPI_INFO, KPI_KINDS, type KpiKind, NEWS_KINDS, NOT_READY_LABEL, OK_ALL_EXPLAIN, WEEK_INFO, WEEK_KINDS } from '@/lib/kpi-info';

const RISK: Record<string, string> = { jogi: 'Jogi', penzugyi: 'Pénzügyi', szerzodes: 'Szerződéses', vallalas: 'Vállalás', tisztazatlan: 'Tisztázatlan' };
const tomorrow9 = () => { const d = new Date(); d.setDate(d.getDate() + 1); d.setHours(9, 0, 0, 0); return d.toISOString(); };

/** Ennyi rád váró levél látszik a Ma oldalon; a többi a csempe listájában. */
const TOP = 5;
type WaitingItem = import('@/lib/waiting').WaitingItem;
/** A belépett felhasználó feladatai; suggestions: null, ha nem dönthet a javaslatokról (csak Admin / Csapattag). */
export type TaskTiles = { mine: number; overdue: number; suggestions: number | null; /** divízióra / emberre kiosztásra váró feladat (Dani 2026-12-22) */ assign: number };

/** Döntési javaslat a végső kapunál (csak admin). */
export type MaProposal = { id: string; threadId: string; title: string; label: string; due: string | null };

export function OverviewBoard({ single = false, proposals = [], testCards = { items: [], total: 0 }, waitingItems = [], doneTests = [], data, briefing, syncState, evening, finance, tasks, canChoose = false, openRest = false }: { /** egyszerre egy teendő (alap) – különben a teljes, részletes nézet */ single?: boolean; proposals?: MaProposal[]; testCards?: { items: TestDecision[]; total: number }; waitingItems?: WaitingItem[]; doneTests?: import('@/lib/waiting').DoneTest[]; openRest?: boolean; data: Overview; tasks?: TaskTiles | null; canChoose?: boolean; briefing?: Parameters<typeof BriefingCard>[0]['b'] | null; syncState?: SyncStatus; evening?: ReactNode; finance?: ReactNode }) {
  const router = useRouter();
  const [syncing, setSyncing] = useState(false);
  const [msg, setMsg] = useState(''), [note, setNote] = useState('');
  const [sendFor, setSendFor] = useState<string | null>(null);
  const [batch, setBatch] = useState(false);
  // „További infók”: alapból becsukva; a „Frissítés most” után (API-mód) kinyílik, hogy a friss összefoglaló-táblázat látszódjon
  const [moreOpen, setMoreOpen] = useState(false);
  const [rest, setRest] = useState(openRest);   // „Minden más” – az esti / heti jelentés értesítéséből nyitva
  const k = data.kpis;
  // „OK mindegyik”: minden válaszra váró levelezés kész, kockázat nélküli tervezete (a szerver számolja, nem csak a látható 20 kártyából)
  const ready = data.ready ?? { ids: [], total: 0 };
  const ub = data.unread;

  // „Frissítés most”: szinkron + a Claude indítása (külső mód) vagy összefoglaló az új levelekről (API-mód) – az oldal egyetlen frissítés-gombja
  const sync = async () => {
    setSyncing(true); setMsg('Átnézem az új leveleket…');
    const r = await api<{ error?: string; newMessages?: number; busy?: boolean; skipped?: number; aiPaused?: string; syncError?: string; external?: boolean; chat?: { text: string } }>('/api/briefing', 'POST', {});
    setSyncing(false);
    if (r.ok && !r.data.external) { setMoreOpen(true); setRest(true); }
    setMsg(!r.ok ? (r.data?.error ?? 'Nem sikerült a frissítés.')
      : [r.data.syncError ? `A postafiók lekérése nem sikerült: ${r.data.syncError}` : r.data.busy ? 'Épp fut egy szinkron – pár másodperc múlva frissül.' : `Kész${r.data.newMessages ? `: ${r.data.newMessages} új levél` : ', nincs új levél'}.`,
         r.data.chat?.text ?? '',
         r.data.aiPaused ? `AI-összefoglaló most nem készült: ${r.data.aiPaused}` : '',
         r.data.skipped ? `${r.data.skipped} további levél a Levelekben.` : ''].filter(Boolean).join(' '));
    router.refresh();
  };

  const KN: Record<KpiKind, [number, string]> = { valaszra: [k.newEmails, ''], claude: [k.claude, ''], jatek: [k.newPitches, k.newPitches ? 'g' : ''], projekt: [k.projectUpdates, ''],
    lehetoseg: [k.opportunities, k.opportunities ? 'g' : ''], negativ: [k.negatives, k.negatives ? 'r' : ''], dontes: [k.decisions, k.decisions ? 'o' : ''] };
  // az appban látható, de a csempén nem szereplő olvasatlan levelezések (a Gmail számával összevetéshez)
  const notOnTile = ub ? [[ub.tajekoztato, 'tájékoztató / hírlevél'], [ub.nemIgenyel, '„Nem kell válasz”'], [ub.kesobbre, '„Később”'], [ub.torolt, 'törölve az appból'], [ub.egyeb, 'egyéb (pl. megválaszolt)']]
    .filter(([n]) => (n as number) > 0).map(([n, l]) => `${n} ${l}`) : [];

  const tile = (kind: KpiKind, extra?: ReactNode) => (
    <Link href={`/ma/lista/${kind}`} className={`kpi ${KN[kind][1]}`} data-testid={`kpi-${kind}`}><b>{KN[kind][0]}</b><span>{KPI_INFO[kind].label}{KPI_INFO[kind].period && <em className="kpi-per">{KPI_INFO[kind].period}</em>}{extra}</span></Link>
  );
  const letters = k.decisions - k.projectDecisions;
  const waiting = [letters ? `${letters} levél` : '', k.projectDecisions ? `${k.projectDecisions} döntés` : ''].filter(Boolean);

  // amelyik levelezés játékáról fent, a kész tesztnél lehet dönteni, az itt nem jelenik meg még egyszer
  const atTop = new Set(testCards.items.map((t) => t.threadId)), atTests = data.items.filter((c) => c.decision && atTop.has(c.id)).length;
  const mine = data.items.filter((c) => c.decision && !atTop.has(c.id)), claudes = data.items.filter((c) => !c.decision);
  const nr = data.notReady ?? [];
  const nrTotal = nr.reduce((x, r) => x + r.n, 0);
  const more = [data.negatives.length ? `${data.negatives.length} negatív fejlemény` : '', (data.competitorAlerts?.length ?? 0) ? `${data.competitorAlerts!.length} versenytárs-változás` : ''].filter(Boolean);

  // Dani 2026-12-26: teendő-csempék → rád vár (a legfontosabb TOP) → kiemelt → mai hírek (csak ami nem nulla) → minden más becsukva
  const newsTile = (kind: string, n: number, label: string, period?: string, cls = '') => ({ n, el: (
    <Link key={kind} href={`/ma/lista/${kind}`} className={`kpi ${cls}`} data-testid={`kpi-${kind}`}><b>{n}</b><span>{label}{period && <em className="kpi-per">{period}</em>}</span></Link>) });
  const news = [
    ...NEWS_KINDS.map((kind) => newsTile(kind, Number(KN[kind][0]), KPI_INFO[kind].label, KPI_INFO[kind].period, KN[kind][1])),
    ...(data.week ? WEEK_KINDS.filter((kind) => !(tasks && kind === 'tartalom')).map((kind) => newsTile(kind, data.week![kind], WEEK_INFO[kind].label, WEEK_INFO[kind].period)) : []),
    ...(tasks ? [newsTile('projekt', Number(KN.projekt[0]), KPI_INFO.projekt.label, KPI_INFO.projekt.period, KN.projekt[1])] : []),
  ].filter((x) => x.n > 0);
  const sheets = <>
    {sendFor && <SendSheet draftId={sendFor} mode="lista" onClose={() => setSendFor(null)} onDone={() => router.refresh()} />}
    {batch && <BatchSheet draftIds={ready.ids} onClose={() => setBatch(false)} onDone={() => router.refresh()} />}</>;
  const status = <>{syncState && <SyncStatusLine s={syncState} busy={syncing} onRefresh={sync} />}
    {msg && <div className="tiny muted" role="status" data-testid="ov-msg">{msg}</div>}</>;

  // Dani 2026-12-30: egyszerre egy teendő. Sorrend: kész teszt → döntési javaslat → levél → projekt-döntés → a többi, ami rád vár → feladatok
  if (single) {
    const todos: Todo[] = [
      ...testCards.items.map((t) => ({ key: `teszt-${t.assignmentId}`, el: <TestDecisions items={[t]} total={1} admin={canChoose} onDecided={setNote} /> })),
      ...proposals.map((p) => ({ key: `javaslat-${p.id}`, el: <TodoLink testid="todo-proposal" text={`${p.title}: a javaslatom „${p.label}”.${p.due ? ` Ha nem döntesz, ${fmtShort(p.due)} után magától így lesz.` : ' Ezt csak te döntheted el.'}`} href={`/levelek/${p.threadId}`} button="Megnézem és döntök" /> })),
      ...mine.map((c) => ({ key: `level-${c.id}`, el: <ItemCard c={c} onSend={() => setSendFor(c.draft_id!)} /> })),
      ...(k.projectDecisions ? [{ key: 'projekt', el: <TodoLink testid="todo-projects" n={k.projectDecisions} text="projekt-döntés vár rád" href="/ma/lista/dontes" /> }] : []),
      ...waitingItems.map((w) => ({ key: `var-${w.key}`, el: <TodoLink testid={`todo-${w.key}`} n={w.key === 'asztal' && w.n === 1 ? undefined : w.n} text={w.text} href={w.href} /> })),
      ...(tasks?.mine ? [{ key: 'feladat', el: <TodoLink testid="todo-tasks" n={tasks.mine} text={`saját feladat${tasks.overdue ? `, ebből ${tasks.overdue} lejárt` : ''}`} href="/feladatok?n=ember" /> }] : []),
      ...(tasks && (tasks.suggestions || tasks.assign) ? [{ key: 'kiosztas', el: <TodoLink testid="todo-assign" text={[tasks.suggestions ? `${tasks.suggestions} feladat-javaslat vár elfogadásra` : '', tasks.assign ? `${tasks.assign} feladat vár kiosztásra` : ''].filter(Boolean).join(', ')} href="/feladatok?n=kiosztas" /> }] : []),
    ];
    const hidden = Math.max(0, letters - atTests - mine.length) + Math.max(0, testCards.total - testCards.items.length);
    return (
      <div className="stack" data-testid="overview" data-view="egyesevel">
        <TodoQueue items={todos} more={hidden} note={note} done={<div className="card stack small" style={{ gap: 0 }} data-testid="todo-done">
          <Link className="donerow" href="/levelek/onallosag"><span>Magától kiment levél tegnap óta</span><b>{data.exec?.autoSent.length ?? 0}</b></Link>
          <Link className="donerow" href="/ma/lista/claude"><span>Levél, amin a Claude dolgozik</span><b>{k.claude}</b></Link>
          <Link className="donerow" href="/ma/lista/dontes?masnal=1"><span>Másnál vár</span><b>{k.others}</b></Link>
          <div className="tiny muted" style={{ paddingTop: 10 }}>Ha új teendő jön, itt jelenik meg.</div></div>} />
        {ready.ids.length > 1 && <button className="btn" onClick={() => setBatch(true)} data-testid="ov-ok-all">Minden kész válasz jóváhagyása egyszerre ({ready.ids.length})</button>}
        {status}
        <details className="card small" data-testid="todo-news"><summary><b>Hírek és számok</b> <span className="muted">– tájékoztató, nem teendő</span></summary>
          <div className="stack" style={{ gap: 10, marginTop: 8 }}><ExecBox data={data} />
            {news.length > 0 && <div className="kpis kpis-week">{news.map((x) => x.el)}</div>}
            {data.featured.length > 0 && <Link className="lnk" href="/ma/lehetosegek">Kiemelt lehetőségek ({data.featuredTotal}) ›</Link>}</div></details>
        <button type="button" className="btn ghost small" onClick={() => setMaView('egyben')} data-testid="todo-all">Minden egyben (részletes nézet)</button>
        {sheets}
      </div>
    );
  }
  return (
    <div className="stack" data-testid="overview" data-view="egyben">
      <div className="kpis" data-testid="kpis">
        {/* Dani 2026-12-23: a „rád vár” kiírja, miből áll; mellette a javaslatok és a saját feladatok (a fejléc 📋 gombja helyett) */}
        {tile('dontes', <em className="kpi-per" data-testid="kpi-dontes-parts">{waiting.length ? waiting.map((w) => <span key={w} className="kpi-line">{w}</span>) : 'nincs semmi'}</em>)}
        {tasks && tasks.suggestions !== null
          ? <Link href="/feladatok?n=kiosztas" className={`kpi ${tasks.suggestions || tasks.assign ? 'o' : ''}`} data-testid="ma-task-suggestions"><b>{tasks.suggestions}</b><span>javaslat<em className="kpi-per">{tasks.assign > 0 ? <><span className="kpi-line" data-testid="ma-tasks-assign">+ {tasks.assign} feladat</span><span className="kpi-line">kiosztásra vár</span></> : 'elfogadásra vár'}</em></span></Link>
          : tile('claude')}
        {tasks
          ? <Link href="/feladatok?n=ember" className={`kpi ${tasks.overdue ? 'r' : tasks.mine ? 'o' : ''}`} data-testid="ma-tasks"><b>{tasks.mine}</b><span>saját feladat{tasks.overdue > 0 && <em className="kpi-per b-bad" data-testid="ma-tasks-overdue">{tasks.overdue} lejárt</em>}</span></Link>
          : tile('projekt')}
      </div>
      {status}
      <button type="button" className="btn ghost small" style={{ alignSelf: 'flex-start' }} onClick={() => setMaView('egyesevel')} data-testid="todo-single">‹ Egyesével (egyszerű nézet)</button>
      {data.aiPending && <div className="tiny muted" role="status" data-testid="ai-pending-status">⏳ {data.aiPending.n} levél AI-feldolgozásra vár – {data.aiPending.note}</div>}

      {doneTests.length > 0 && <div className="card small waitline" data-testid="ma-tests">
        <Link href="/teszteles#atnezes" data-testid="waiting-teszt_atnezes"><b>{doneTests.length}</b><b>kész teszt – döntsd el</b><span className="spacer" /><span aria-hidden>›</span></Link>
      </div>}
      <TestDecisions items={testCards.items} total={testCards.total} admin={canChoose} />

      <div className="sec" data-testid="ov-decisions-title">Rád vár ({k.decisions})</div>
      {k.projectDecisions > 0 && <Link href="/ma/lista/dontes" className="card small row dlink" data-testid="ov-project-decisions"><span><b>{k.projectDecisions} projekt-döntés</b> <span className="muted">– a többi {k.decisions - k.projectDecisions} levél itt lent</span></span><span className="spacer" /><span aria-hidden>›</span></Link>}
      {(ready.ids.length > 0 || nrTotal > 0) && (
        <div className="card small stack" style={{ gap: 6 }} data-testid="ov-okall-box">
          {ready.ids.length > 0
            ? <button className="btn primary" onClick={() => setBatch(true)} data-testid="ov-ok-all">Minden OK – {ready.total > ready.ids.length ? `${ready.ids.length} / ${ready.total}` : ready.ids.length} kész válasz jóváhagyása</button>
            : <div className="small muted">Nincs egyben jóváhagyható kész válasz.</div>}
          {ready.total > ready.ids.length && <div className="tiny muted">Egyszerre legfeljebb {ready.ids.length}; a többi a következő nyomásra jön.</div>}
          {nrTotal > 0 && <div className="tiny muted" data-testid="ov-not-ready">Nem megy vele ({nrTotal}): {nr.map((r) => `${r.n} – ${NOT_READY_LABEL[r.reason]}`).join('; ')}.</div>}
        </div>
      )}
      {atTests > 0 && <div className="tiny muted" data-testid="ov-at-tests">Ebből {atTests} levelet fent, a kész tesztnél intézhetsz el.</div>}
      {mine.length === 0 && atTests === 0 && <p className="empty">{k.decisions > k.projectDecisions ? 'A levelek a Levelekben vannak.' : 'Most egy levél sem vár rád.'}</p>}
      {mine.slice(0, TOP).map((c) => <ItemCard key={c.id} c={c} onSend={() => setSendFor(c.draft_id!)} />)}
      {mine.length > TOP && <Link href="/ma/lista/dontes" className="lnk small" data-testid="ov-more-items">További {mine.length - TOP} levél, ami rád vár ›</Link>}
      {mine.length <= TOP && letters - atTests > mine.length && <Link href="/ma/lista/dontes" className="lnk small" data-testid="ov-more-items">Mind a {letters} levél, ami rád vár ›</Link>}

      {k.others > 0 && <Link href="/ma/lista/dontes?masnal=1" className="card small row dlink" data-testid="ov-others"><span><b>Másnál vár: {k.others}</b> <span className="muted">– nem a te teendőd</span></span><span className="spacer" /><span aria-hidden>›</span></Link>}

      {waitingItems.length > 0 && <div className="card small waitline" data-testid="ma-waiting">
        <b>Még rád vár</b>
        {waitingItems.map((w) => <Link key={w.key} href={w.href} data-testid={`waiting-${w.key}`}><b>{w.n}</b><span>{w.text}</span><span className="spacer" /><span aria-hidden>›</span></Link>)}
      </div>}

      {data.featured.length > 0 && <>
        <div className="sec" data-testid="ov-featured-title">Kiemelt lehetőségek</div>
        <FeaturedGames items={data.featured} total={data.featuredTotal} canChoose={canChoose} />
      </>}

      <div className="sec" data-testid="kpis-news-title">Mai hírek <span className="tiny muted">– tájékoztató, nem külön teendők</span></div>
      <ExecBox data={data} />
      {news.length > 0 && <div className="kpis kpis-week" data-testid="kpis-week">{news.map((x) => x.el)}</div>}

      {/* Dani 2026-12-26: „a Ma fülön csak a napi legfontosabb feladatok / hírek legyenek” – minden más egy lenyitható részben */}
      <details className="card small" data-testid="ov-rest" open={rest} onToggle={(e) => { if (e.target === e.currentTarget) setRest(e.currentTarget.open); }}>
        <summary><b>Minden más</b> <span className="muted">– {[k.claude ? `a Claude intézi: ${k.claude}` : '', evening ? 'esti és heti jelentés' : '', finance ? 'saját eladások' : '', 'további infók'].filter(Boolean).join(', ')}</span></summary>
        <div className="stack" style={{ gap: 10, marginTop: 8 }}>
      {k.claude > 0 && <div className="sec" data-testid="ov-claude-title"><Link href="/ma/lista/claude" style={{ color: 'inherit' }}>A Claude intézi ({k.claude}) ›</Link> <span className="tiny muted">– nincs vele teendőd</span></div>}
      {claudes.map((c) => <ItemCard key={c.id} c={c} onSend={() => setSendFor(c.draft_id!)} />)}
      {evening}
      {finance}
      <details className="card small" data-testid="ov-more-info" open={moreOpen} onToggle={(e) => setMoreOpen((e.currentTarget as HTMLDetailsElement).open)}>
        <summary><b>További infók</b>{more.length ? <span className="muted"> – {more.join(', ')}</span> : <span className="muted"> (összefoglaló-kártya, csapat-összefoglaló, olvasatlanok, a számok magyarázata)</span>}</summary>
        <div className="stack" style={{ gap: 10, marginTop: 8 }}>
          {data.negatives.length > 0 && (
            <section className="stack" style={{ gap: 6 }}>
              <div className="sec">Negatív fejlemények</div>
              {data.negatives.map((n, i) => (
                <Link key={i} href={`/${n.kind === 'asztalon' ? 'asztalon' : 'projektek'}/${n.project_id}`} className="card small neg" data-testid="negative">
                  <div className="row" style={{ gap: 6 }}><b>{n.name}</b><span className="badge b-bad" data-testid="negative-label">{n.label}</span>{n.checked && <span className="tiny muted" title="A Claude a reggeli futáskor ellenőrizte">✓ ellenőrizve</span>}</div>
                  <div className="small">{n.issue}</div>
                  {n.quote && <div className="tiny muted" data-testid="negative-quote">„{n.quote}”</div>}
                  <div className="tiny muted">{fmtShort(n.at)}</div></Link>
              ))}
            </section>
          )}
          {(data.competitorAlerts?.length ?? 0) > 0 && (
            <section className="stack" style={{ gap: 6 }} data-testid="ov-competitor-alerts">
              <div className="sec">Versenytársak – fontos változás (7 nap)</div>
              {data.competitorAlerts!.map((a, i) => (
                <Link key={i} href={`/jatekok/${a.gameId}#versenytarsak`} className="card small dlink" data-testid="ov-competitor-alert">
                  <b>{a.game}</b> · {a.title.replace(/^Versenytárs: /, '')}<div className="tiny muted">{a.body}</div></Link>
              ))}
            </section>
          )}
          {briefing && <BriefingCard b={briefing} />}
          <Link href="/ma/osszefoglalo" className="card small row dlink" data-testid="digest-link">
            <span>📨 <b>Csapat-összefoglaló</b> Márknak és az info@-ra{data.digestPending ? ' – jóváhagyásra vár' : ''}</span><span className="spacer" /><span aria-hidden>›</span></Link>
          {ub && ub.total > 0 && (
            <div className="tiny muted" data-testid="unread-breakdown">Olvasatlan az appban: {ub.total} levelezés ({[ub.valaszra ? `${ub.valaszra} válaszra vár` : '', ...notOnTile].filter(Boolean).join(', ')}).{' '}
              {data.autoRead === 'minden'
                ? 'Feldolgozás után maguktól olvasottak lesznek – itt és a Gmailben: a hírlevél, a „Nem kell válasz”, a „Később” és a törölt levelezés a következő percben, a válaszra váró akkor, amikor elkészül hozzá az összefoglaló és a választerv.'
                : data.autoRead === 'nem_kell'
                  ? 'Ami nem igényel választ (hírlevél, „Nem kell válasz”, „Később”, törölt), a következő percben magától olvasott lesz – itt és a Gmailben. A válaszra váró olvasatlan marad, amíg a válasz el nem megy.'
                  : 'Az automatikus olvasottság ki van kapcsolva (Beállítások → Gmail-kapcsolat).'}{' '}A Gmail a saját szabálya szerint számol, ezért kis eltérés lehet.</div>
          )}
          {ub && ub.total === 0 && data.autoRead && data.autoRead !== 'ki' && <div className="tiny muted" data-testid="unread-none">✓ Nincs olvasatlan levél az appban.</div>}
          <div className="small kpi-help" data-testid="kpi-help">
            <b>ℹ️ Mit jelentenek a számok?</b> <span className="muted">(koppints egy csempére a listához)</span>
            <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>
              {KPI_KINDS.map((kind) => <li key={kind}><b>{KPI_INFO[kind].label}{KPI_INFO[kind].period ? ` (${KPI_INFO[kind].period})` : ''}</b> – {KPI_INFO[kind].explain}</li>)}
              {tasks && <li><b>saját feladat</b> – a nyitott feladatok, amelyeknek te vagy a felelőse. Mindenki a sajátját látja.</li>}
              {tasks && tasks.suggestions !== null && <li><b>javaslat</b> – a Claude által a levelekből javasolt feladatok; a még megválaszolatlan levélből jövő javaslat magától feladat lesz, a többi elfogadás után. Alatta, hány kész feladat vár arra, hogy kioszd (divíziónak vagy embernek). Ez közös lista (Admin és Csapattag).</li>}
              <li><b>rád vár: levél + döntés</b> – a levél válaszra vagy jóváhagyásra vár tőled, a döntés egy projekt nyitott kérdése, amelyben nálunk kell dönteni.</li>
              <li><b>Levelek a Ma oldalon</b> – {ITEMS_EXPLAIN}</li>
              <li><b>Minden OK</b> – {OK_ALL_EXPLAIN}</li>
              <li><b>Negatív fejlemény címkéje</b> – 1–3 szó arról, mi a gond (pl. alacsonyabb díj, kizárólagosság), alatta a levélből idézett mondat. A következő futásakor a Claude átnézi, és a téves jelzést elveti.</li>
              <li><b>🧵 Eddig</b> – 4 vagy több levélből álló levelezésnél rövid összefoglaló arról, miről beszéltünk eddig. A Claude írja; szám csak akkor lehet benne, ha a levelekben is szerepel.</li>
            </ul>
          </div>
        </div>
      </details>
        </div>
      </details>

      {sheets}
    </div>
  );
}

/** Lenyitható kártya: összecsukva a lényeg, lenyitva a teljes levél, mellékletek, értékelés és a szerkeszthető válasz. */
function ItemCard({ c, onSend }: { c: OverviewItem; onSend: () => void }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [body, setBody] = useState(c.draft_body ?? '');
  const [bccOn, setBccOn] = useState(c.draft_bcc_on !== false);
  const [version, setVersion] = useState(c.draft_version ?? 1);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [more, setMore] = useState(false);
  const [fwd, setFwd] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const risky = (c.draft_risk_flags ?? []).length > 0;
  // ezt a listából úgysem lehet elküldeni (külön jóváhagyás a levélnél) – a gomb rögtön a levélhez visz (Dani 2026-12-27)
  const atLetter = risky || c.draft_source === 'kezi';
  const color = risky ? 'r' : c.priority === 'surgos' ? 'h' : c.priority === 'fontos' ? 'm' : 'l';

  const act = async (a: Record<string, unknown>, done: string) => {
    setBusy(true); setNote('');
    const r = await api<{ error?: string }>(`/api/threads/${c.id}/action`, 'POST', a);
    setBusy(false); setMore(false);
    if (!r.ok) alert(r.data?.error ?? 'Nem sikerült.'); else { setFwd(done); router.refresh(); }
  };
  const save = async (): Promise<boolean> => {
    if (!c.draft_id || !dirty) return true;
    setBusy(true);
    const r = await api<{ version?: number; error?: string }>(`/api/drafts/${c.draft_id}`, 'PUT', { version, body, to: (c.draft_to ?? []).join(', '), cc: (c.draft_cc ?? []).join(', '), replyAll: false, bccOn });
    setBusy(false);
    if (!r.ok) { alert(r.data?.error ?? 'Mentési hiba'); return false; }
    setVersion(r.data.version!); setDirty(false); router.refresh();
    return true;
  };
  const forward = async () => {
    setBusy(true);
    const r = await api<{ error?: string; to?: string[] }>(`/api/threads/${c.id}/forward`, 'POST', { note });
    setBusy(false); setMore(false);
    setFwd(r.ok ? `Továbbítva: ${(r.data.to ?? []).join(', ')}` : r.data?.error ?? 'Nem sikerült.');
  };

  return (
    <article className="card stack ovcard" style={{ gap: 6 }} data-testid="ov-item">
      <div className="row" style={{ gap: 8, flexWrap: 'nowrap' }} onClick={() => setOpen(!open)}>
        <span className={`odot ${color}`} aria-hidden />
        <b className="ellipsis ov-title">{c.topic && c.topic.toLowerCase() !== c.subject.toLowerCase() ? c.topic : c.subject}</b>
        {(c.ps || c.is_pitch) && <PsBadge ps={c.ps} />}
        <span className="tiny muted" style={{ whiteSpace: 'nowrap' }}>{fmtShort(c.last_inbound_at ?? c.last_message_at)}</span>
        <span aria-hidden className="muted ov-chev"><Icon name="down" size={16} stroke={2} className={open ? 'flip' : undefined} /></span>
      </div>
      <div className="tiny muted ellipsis">{c.from_name || c.from_addr} · {c.subject}</div>
      {c.media ? <ThreadVideo m={c.media} href={`/levelek/${c.id}`} label={c.topic || c.subject} /> : c.noVideo && <NoVideo />}
      <RecapLine c={c} />
      {/* Dani 2026-12-20: minden kártya egyforma – „Miért te?” (magától kimenőnél „Miért látod?”) + „AI javaslat” röviden; a részletek lenyitva */}
      <DecisionLines d={c.decision} summary={c.draft_summary} auto={c.auto ?? (c.ai_pending ? { why: 'Még nem kell döntened – a Claude még dolgozik rajta.' } : !c.draft_id ? { why: 'Még nincs kész válasz – írd meg, vagy jelöld: nincs válasz.' } : null)} />
      {(c.ai_pending || c.draft_ai_fallback) && <div className="row tiny">
        {c.ai_pending && <span className="badge b-muted" data-testid="ai-pending-badge">AI-feldolgozásra vár</span>}
        {c.draft_ai_fallback && <span className="badge b-muted" data-testid="fallback-badge">Tartalék válasz</span>}</div>}
      {risky && <div className="row tiny">{(c.draft_risk_flags ?? []).map((f) => <span key={f} className="badge b-bad">{RISK[f] ?? f}</span>)}<span className="muted">– külön jóváhagyás</span></div>}
      {fwd && <div className="tiny muted" role="status">{fwd}</div>}

      {open && (
        <div className="stack" style={{ gap: 8, borderTop: '1px dashed var(--line)', paddingTop: 8 }} data-testid="ov-expanded">
          <GameFacts c={c} compact />
          {(c.key_points ?? []).length > 0 && <ul className="kp">{c.key_points.slice(0, 2).map((p, i) => <li key={i}>{p}</li>)}</ul>}
          {c.evaluation ? <EvaluationPanel e={c.evaluation} threadId={c.id} /> : c.store_check && <div className="small"><b>Értékelés:</b> {c.store_check.reason}</div>}
          {c.summary && c.summary.points.length > 0 && <ul className="small" style={{ margin: 0, paddingLeft: 18 }}>{c.summary.points.map((p, i) => <li key={i}>{p}</li>)}</ul>}
          <div className="small"><b>Levél ({c.from_name || c.from_addr}):</b></div>
          <div className="mailbody">{c.last_in_body ?? ''}{(c.last_in_body?.length ?? 0) >= 2500 ? ' … (folytatás a teljes levelezésben)' : ''}</div>
          {c.last_in_attachments.length > 0 && <div className="tiny">📎 {c.last_in_attachments.map((a) => a.name).join(', ')}</div>}
          <Link className="lnk small" href={`/levelek/${c.id}`}>Teljes levelezés és előzmények ›</Link>
          {c.draft_id && <>
            <label className="small" htmlFor={`b-${c.id}`}><b>Válasz (szerkeszthető)</b></label>
            <textarea id={`b-${c.id}`} value={body} onChange={(e) => { setBody(e.target.value); setDirty(true); }} data-testid="ov-draft" style={{ minHeight: 160 }} />
            <label className="row small"><input type="checkbox" checked={bccOn} onChange={(e) => { setBccOn(e.target.checked); setDirty(true); }} style={{ width: 20, height: 20 }} /> Márk másolatban</label>
            {dirty && <button className="tbtn sub" disabled={busy} onClick={save}>Mentés</button>}
          </>}
        </div>
      )}

      <div className="row" style={{ gap: 6 }}>
        {/* Dani 2026-12-20: Elküldöm · Átírom · Nincs válasz minden kártyán; a ritkábbak (Később, Továbbítás, Törlés) a ⋯ alatt */}
        {c.draft_id && atLetter && <button className="tbtn" disabled={busy} onClick={async () => { if (await save()) router.push(`/levelek/${c.id}`); }} data-testid="ov-view">Megnézem</button>}
        {c.draft_id && !atLetter && <button className="tbtn" disabled={busy} onClick={async () => { if (await save()) onSend(); }} data-testid="ov-ok">{c.auto && !c.decision ? 'Elküldöm most' : 'Elküldöm'}</button>}
        <Link className="tbtn sub" href={`/levelek/${c.id}#valasz`} data-testid="ov-rewrite">Átírom</Link>
        <button className="tbtn sub" disabled={busy} onClick={() => confirm('Lezárod válasz nélkül? Eltűnik a listából (a Gmailben semmi nem törlődik).') && act({ type: 'nem_igenyel' }, 'Lezárva – nem válaszolunk.')} data-testid="ov-noreply">Nincs válasz</button>
        <button className="tbtn sub" aria-label="További műveletek" onClick={() => setMore(true)} data-testid="ov-more"><Icon name="more" size={22} /></button>
      </div>

      {more && (
        <div className="sheet-bg" onClick={() => setMore(false)}>
          <div className="sheet" role="dialog" aria-label="Műveletek" onClick={(e) => e.stopPropagation()}>
            <h2 style={{ margin: 0 }}>{c.topic || c.subject}</h2>
            <button className="tbtn sub" disabled={busy} onClick={() => act({ type: 'kesobbre', until: tomorrow9() }, 'Holnap 9:00-kor visszakerül.')} data-testid="ov-later">Később (holnap 9:00)</button>
            <div className="stack" style={{ gap: 6 }}>
              <textarea placeholder="Megjegyzés Márknak (nem kötelező), pl. „Nézd meg a demót”" value={note} onChange={(e) => setNote(e.target.value)} style={{ minHeight: 70 }} />
              <button className="tbtn sub" disabled={busy} onClick={() => confirm('Továbbítod ezt a levelet Márknak (e-mailben, az info@ címről)?') && forward()} data-testid="ov-forward">Továbbítás Márknak</button>
            </div>
            <button className="tbtn sub danger" disabled={busy} onClick={() => confirm('Törlöd innen ezt a levelezést? A Gmailben megmarad, és ha új levél jön bele, újra megjelenik.') && act({ type: 'torles' }, 'Törölve az appból (a Gmailben megmaradt).')} data-testid="ov-delete">Törlés innen (a Gmailben marad)</button>
            <button className="tbtn sub" onClick={() => setMore(false)}>Mégse</button>
          </div>
        </div>
      )}
    </article>
  );
}


/** Vezetői összefoglaló (Dani 2026-12-16): rövid szöveg az adatbázisból, lenyitva a részletek – mi ment ki magától, mi vár rád és miért. */
function ExecBox({ data }: { data: Overview }) {
  const e = data.exec;
  if (!e) return <div className="exec" data-testid="exec-summary"><b>Vezetői összefoglaló:</b> nincs adat</div>;
  const human = e.waiting.lines.filter((l) => (l.kind ? l.kind === 'human' : l.note !== 'hamarosan magától kimegy'));
  const at = new Intl.DateTimeFormat('hu-HU', { timeZone: 'Europe/Budapest', hour: '2-digit', minute: '2-digit' }).format(new Date(e.at));
  return (
    <div className="exec" data-testid="exec-summary">
      <b>Vezetői összefoglaló:</b> <span data-testid="exec-text">{e.text}</span> <span className="tiny muted">(frissítve {at})</span>
      <details className="small" style={{ marginTop: 6 }} data-testid="exec-more">
        <summary className="lnk">Bővebben</summary>
        <table className="tiny" style={{ marginTop: 6, borderCollapse: 'collapse' }} data-testid="exec-table">
          <thead><tr><th style={{ textAlign: 'left', paddingRight: 10 }}></th><th style={{ paddingRight: 10 }}>Tegnap</th><th>Ma eddig</th></tr></thead>
          <tbody>
            <tr><td style={{ paddingRight: 10 }}>Beérkezett levél</td><td style={{ textAlign: 'center' }}>{e.yesterday.inbound}</td><td style={{ textAlign: 'center' }}>{e.today.inbound}</td></tr>
            <tr><td style={{ paddingRight: 10 }}>Elküldött levél</td><td style={{ textAlign: 'center' }}>{e.yesterday.sent}</td><td style={{ textAlign: 'center' }}>{e.today.sent}</td></tr>
            <tr><td style={{ paddingRight: 10 }}>– ebből magától</td><td style={{ textAlign: 'center' }}>{e.yesterday.auto}</td><td style={{ textAlign: 'center' }}>{e.today.auto}</td></tr>
          </tbody>
        </table>
        <div className="tiny muted" style={{ marginTop: 4 }}>Tegnap {e.yesterday.pitches} új játékbeküldés és {e.yesterday.informational} hírlevél / értesítés is jött. Az „elküldött” minden kimenő levelet számol (a Gmailből küldöttet is).</div>

        <div style={{ marginTop: 8 }}><b>Rád vár ({human.length})</b>{e.waiting.writing ? <span className="tiny muted"> · {e.waiting.writing} levélre a Claude még ír választ</span> : null}{e.waiting.soon ? <span className="tiny muted"> · {e.waiting.soon} hamarosan magától kimegy</span> : null}</div>
        {e.waiting.byReason.length > 0 && <div className="tiny muted" data-testid="exec-reasons">{e.waiting.byReason.map((r) => `${r.n} – ${r.label}`).join(' · ')}</div>}
        <ul style={{ margin: '4px 0 0', paddingLeft: 18 }} data-testid="exec-waiting">
          {human.slice(0, 30).map((l) => <li key={l.threadId}><Link className="lnk" href={`/levelek/${l.threadId}`}>{l.title}</Link> <span className="tiny muted">– {l.note}</span></li>)}
        </ul>
        {human.length > 30 && <Link href="/levelek?f=dontes" className="lnk tiny">További {human.length - 30} a Levelekben ›</Link>}

        <div style={{ marginTop: 8 }}><b>Magától kiment tegnap óta ({e.autoSent.length})</b></div>
        {e.autoSent.length === 0 ? <div className="tiny muted">Egy sem. (Az Önállóság oldalon látod, melyik téma van bekapcsolva.)</div>
          : <ul style={{ margin: '4px 0 0', paddingLeft: 18 }} data-testid="exec-auto">{e.autoSent.map((l, i) => <li key={l.threadId + i}><Link className="lnk" href={`/levelek/${l.threadId}`}>{l.title}</Link> <span className="tiny muted">– {l.note}</span></li>)}</ul>}

        {e.topGames.length > 0 && <>
          <div style={{ marginTop: 8 }}><b>Legjobb játékok (Publisher Score)</b></div>
          <ul style={{ margin: '4px 0 0', paddingLeft: 18 }} data-testid="exec-games">{e.topGames.map((g) => <li key={g.threadId}><Link className="lnk" href={`/levelek/${g.threadId}`}>{g.name}</Link> <span className="tiny muted">– {g.score} pont{g.prescreen === 'adat_kell' ? ' (még bizonytalan, adat kell)' : ''}</span></li>)}</ul>
        </>}
        {(e.spam.folder > 0 || e.spam.inbox > 0) && <div style={{ marginTop: 8 }} data-testid="exec-spam"><b>Spam:</b> {e.spam.folder > 0 && <Link className="lnk" href="/levelek?f=spam">{e.spam.folder} levél lehet valódi a Gmail Spam mappájában</Link>}{e.spam.folder > 0 && e.spam.inbox > 0 ? ' · ' : ''}{e.spam.inbox > 0 && <Link className="lnk" href="/levelek?f=spam">{e.spam.inbox} beérkezett levél spam-gyanús</Link>}</div>}
      </details>
    </div>
  );
}
