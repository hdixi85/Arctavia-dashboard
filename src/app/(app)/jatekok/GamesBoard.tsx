'use client';
import Link from 'next/link';
import { SourcesSummary, type Source } from '@/components/settings/ScoutSettings';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/components/api';
import { LEAD_HINT } from '@/components/LeadSwipe';
import { Icon } from '@/components/Icon';
import type { GameListItem } from '@/lib/games';
import { STAGE_LABEL, STAGES } from '@/lib/games/util';
import { GameCards } from './GameCards';
import type { GameCard } from '@/lib/game-cards';
import type { ProjSettings } from '@/lib/project-score';

type SP = Record<string, string | undefined>;
type Merge = { id: string; a_id: string; a_name: string; b_id: string; b_name: string; reason: string; ai_verdict: string | null; ai_reason: string };
/** A Játékok fülön elöl látszó kártyák száma (Dani 2026-12-17: „a 10 legjobb játék legyen megjelenítve, utána legördülő megnyomásával jöjjön a többi”). */
export const TOP_N = 10;
/** Elutasított játékok csoportjai: elöl, ahol a levél még nem ment ki (Dani 2026-12-29) */
const REJ = [['nem', 'A levél még nem ment ki – visszavonható'], ['nem_tudni', 'Nézd meg a levelezésben, kiment-e a levél'], ['igen', 'A levél kiment'], ['talalt', 'Mi kerestük, nem érdekelt']] as const;
const PLATFORM = [['', 'Mind'], ['pc', 'PC'], ['vr', 'VR / Quest'], ['mobil', 'Mobil'], ['egyeb', 'Egyéb']] as const;
type Counts = { atment: number; elemzes: number; erdekel: number; nem_erdekel: number; nagy: number; kizart: number };
type Excl = { source: string; ext_id: string; name: string; url: string; reason: string; detail: string; seen_at: string };
const SCOUT_F: [string, string][] = [['atment', 'Átment a szűrőn'], ['elemzes', 'Még elemzés alatt'], ['erdekel', 'Érdekel → Játékok'], ['nem_erdekel', 'Nem érdekel → Elutasított'], ['nagy', 'Túl nagy stúdió'], ['osszes', 'Összes'], ['kizart', 'Kizárva']];
/** állapot-szűrő (Dani 2026-12-20): hamarosan / megjelent 90 napon belül / Early Access / valószínűleg kiadó nélkül */
const WATCH_F: [string, string][] = [['', 'Mind'], ['hamarosan', 'Hamarosan'], ['megjelent', 'Megjelent (90 nap)'], ['early_access', 'Early Access'], ['nincs_kiado', 'Valószínűleg nincs kiadója']];
const REASON: Record<string, string> = { csak_pc: 'csak PC-s VR', nem_jatek: '2D app / eszköz', mod: 'mod / port', nincs_quest: 'nincs Quest-változat' };

type Run = (fn: () => Promise<{ ok: boolean; data: { error?: string } & Record<string, unknown> }>, ok: (d: Record<string, unknown>) => string) => Promise<void>;
/** Duplikált adatlapok: a Claude dönt; ide csak az kerül elöl, amit a Claude sem tudott eldönteni. A még át nem nézett javaslat összecsukva (kézzel is eldönthető). */
function MergeSection({ merges, busy, run }: { merges: Merge[]; busy: boolean; run: Run }) {
  const human = merges.filter((m) => m.ai_verdict === 'bizonytalan');
  const waiting = merges.filter((m) => !m.ai_verdict);
  const row = (m: Merge) => (
    <div key={m.id} className="card small stack" style={{ gap: 6 }} data-testid="merge-suggestion">
      <div><Link href={`/jatekok/${m.a_id}`}><b>{m.a_name}</b></Link> ↔ <Link href={`/jatekok/${m.b_id}`}><b>{m.b_name}</b></Link></div>
      <div className="tiny muted">{m.reason}</div>
      {m.ai_reason && <div className="tiny" data-testid="merge-ai-reason">Claude: {m.ai_reason}</div>}
      <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
        <button className="btn small" disabled={busy} onClick={() => confirm(`Összevonod? A(z) „${m.b_name}” adatai átkerülnek ide: „${m.a_name}”.`) && run(() => api('/api/games/merge', 'POST', { action: 'merge', keep: m.a_id, drop: m.b_id }), () => 'Összevonva.')} data-testid="merge-yes">Összevonás</button>
        <button className="btn ghost small" disabled={busy} onClick={() => run(() => api('/api/games/merge', 'POST', { action: 'reject', id: m.id }), () => 'Külön maradnak.')}>Nem ugyanaz</button>
      </div>
    </div>
  );
  return (
    <section className="stack" style={{ gap: 6 }} data-testid="merge-suggestions">
      {human.length > 0 && <>
        <div className="sec">Ugyanaz a játék? – a Claude nem tudta eldönteni, te döntesz ({human.length})</div>
        {human.map(row)}
      </>}
      {waiting.length > 0 && (
        <details className="card small" data-testid="merge-waiting">
          <summary>Lehet, hogy ugyanaz a játék: {waiting.length} – a Claude a következő feldolgozáskor eldönti</summary>
          <div className="stack" style={{ gap: 6, marginTop: 6 }}>{waiting.map(row)}</div>
        </details>
      )}
    </section>
  );
}

export function GamesBoard({ sp, incoming, scoutView, scoutFilter, scoutCounts, excluded, isAdmin, canDecide, games, cards, merges, sources, leadCounts }: { sp: SP; /** Kereső → Minket kerestek */ incoming: boolean; leadCounts: { aktiv: number; bejovo: number; tovabbvitt: number; elutasitott: number }; scoutView: boolean; scoutFilter: string; scoutCounts: Counts;
  excluded: Excl[]; isAdmin: boolean; canDecide: boolean; games: GameListItem[]; cards: GameCard[]; merges: Merge[];
  sources: Source[]; projSettings?: ProjSettings | null }) {
  const router = useRouter();
  const rejectedView = !scoutView && !incoming && sp.s === 'elutasitott';
  // „Top 10” csak ott, ahol tényleg a legjobbak vannak elöl: a szűrőn átment, még el nem döntött játékok alap sorrendjében (a túl nagy stúdió külön listában van)
  const top = scoutView && scoutFilter === 'atment' && !sp.sort && !sp.q && cards.length > TOP_N;
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [url, setUrl] = useState('');
  const [name, setName] = useState('');
  const [dev, setDev] = useState('');
  const href = (patch: SP) => { const x = { ...sp, ...patch }; const qs = Object.entries(x).filter(([, v]) => v).map(([k, v]) => `${k}=${encodeURIComponent(v!)}`).join('&'); return `/jatekok${qs ? '?' + qs : ''}`; };
  const run = async (fn: () => Promise<{ ok: boolean; data: { error?: string } & Record<string, unknown> }>, ok: (d: Record<string, unknown>) => string) => {
    setBusy(true); setMsg(''); const r = await fn(); setBusy(false); setMsg(r.ok ? ok(r.data) : r.data?.error ?? 'Nem sikerült.'); router.refresh();
  };
  // hány szűrő aktív (a „Szűrők” gomb jelzése; aktív szűrőnél a panel nyitva marad)
  const activeFilters = (scoutView ? [sp.sort, sp.q] : [sp.p, sp.s && sp.s !== 'aktiv' ? sp.s : '', sp.sort, sp.demo, sp.q]).filter(Boolean).length;
  const csv = async (file: File) => run(async () => api('/api/games/csv', 'POST', { text: await file.text() }),
    (d) => `CSV: ${d.created} új, ${d.existing} már megvolt${(d.errors as unknown[]).length ? `, ${(d.errors as unknown[]).length} hibás sor` : ''}.`);
  return (
    <div className="stack" data-testid="games">
      {msg && <div className="card small" role="status" data-testid="games-msg">{msg}</div>}
      {scoutView && <>
        <details className="infobox" data-testid="scout-intro"><summary>Mi ez a lista?</summary><div className="tiny muted" style={{ marginTop: 6 }}>
          Források: Meta Quest (hamarosan megjelenők), SideQuest (minden), Steam (hamarosan megjelenők, ha Questen is megvannak),
          az elmúlt 90 napban megjelent és az Early Access VR-játékok (Steamen vagy Questen – ehhez nem kell Quest-változat; a kiadójukat az app megnézi),
          YouTube (új trailerek, devlogok), Reddit és TikTok (webkereséssel). A YouTube / Reddit / TikTok Quest nélküli (pl. csak PC-s) VR-játéka is megjelenik, „Quest-változat nem említve” jelöléssel;
          a boltokból (Meta / SideQuest / Steam) a Quest nélküli játék, valamint a 2D app, eszköz és mod nem kerül be (lásd „Kizárva”).
          <b>Sorrend:</b> a legígéretesebbek elöl, a várható <b>Publisher Score</b> szerint (a hiányzó adat átlagosnak számít, így kevés adatból nem lehet az élre kerülni; azonos pontnál az jön előbb, amelyikről többet tudunk).
          Amíg egy játék nem ment át a szűrőn, a kártyáján a <b>Projekt-pont</b> látszik (csak mért és nyilvános adatból, a hiányzó adat 0 pont).
          <b>Alapból csak az látszik, ami átment az első szűrésen</b> (ugyanaz a szabály, mint a levélben kapott játékoknál); a többi a „Még elemzés alatt” részben van, onnan is lehet dönteni. A keresés mindenben keres.
          Ez csak ajánlás: a döntés a tiétek. <b>Érdekel:</b> {isAdmin ? 'a Claude megírja a megkereső levelet; te átnézed és elküldöd (ha be van kapcsolva az automatikus küldés, 12 óra után magától kimegy).' : 'elmentjük; a megkereső levelet az admin indítja.'} <b>Nem érdekel:</b> lekerül a listáról, levél nem készül. Amíg a levél nem ment ki, mindkettő módosítható.
          <b>Túl nagy stúdió:</b> becslés alapján túl nagy nekünk (a határ a Beállításokban állítható); levél magától nem megy nekik, de megkeresheted őket.
        </div></details>
        <div className="chips2" role="group" aria-label="Döntés" data-testid="scout-filter">
          {SCOUT_F.map(([k, l]) => <Link key={k} href={k === 'erdekel' ? '/jatekok?honnan=mi' : k === 'nem_erdekel' ? '/jatekok?s=elutasitott&honnan=mi' : href({ dontes: k === 'atment' && !sp.q ? undefined : k })} className={`chip2 ${scoutFilter === k ? 'on' : ''}`} data-testid={`scout-f-${k}`}>
            {l}{k !== 'osszes' ? ` (${scoutCounts[k as keyof Counts]})` : ''}</Link>)}
        </div>
      </>}
      {scoutView && scoutFilter !== 'kizart' && (
        <div className="chips2 chiprow" role="group" aria-label="Állapot" data-testid="scout-watch-filter">
          {WATCH_F.map(([k, l]) => <Link key={k || 'mind'} href={href({ allapot: k || undefined })} className={`chip2 ${(sp.allapot ?? '') === k ? 'on' : ''}`} data-testid={`scout-w-${k || 'mind'}`}>{l}</Link>)}
        </div>
      )}
      {!scoutView && !incoming && (
        <div className="chips2" role="group" aria-label="Honnan jött" data-testid="who-filter">
          {([[undefined, 'Mind'], ['ok', 'Minket kerestek'], ['mi', 'Mi kerestük']] as const).map(([k, l]) => (
            <Link key={l} href={href({ honnan: k })} className={`chip2 ${(sp.honnan ?? '') === (k ?? '') ? 'on' : ''}`} data-testid={`who-${k ?? 'mind'}`}>{l}</Link>))}
        </div>
      )}
      {!scoutView && !incoming && !rejectedView && canDecide && (
        <div className="chips2" role="group" aria-label="Döntés" data-testid="lead-filter">
          {([[undefined, `Folyamatban (${leadCounts.aktiv})`], ['tovabbvitt', `Projektek között (${leadCounts.tovabbvitt})`]] as const).map(([k, l]) => (
            <Link key={l} href={href({ s: k })} className={`chip2 ${(sp.s ?? 'aktiv') === (k ?? 'aktiv') ? 'on' : ''}`} data-testid={`lead-f-${k ?? 'aktiv'}`}>{l}</Link>))}
        </div>
      )}
      {!scoutView && isAdmin && cards.some((c) => c.lead && !c.lead.choice) && <div className="tiny muted" data-testid="lead-hint">{LEAD_HINT}</div>}
      <details className="filters" open={activeFilters > 0} data-testid="g-filters">
        <summary className="filters-sum"><Icon name="filter" size={18} /> Szűrők és keresés{activeFilters ? <span className="ibadge">{activeFilters}</span> : null}</summary>
        <div className="stack filters-body" style={{ gap: 8 }}>
      {!scoutView && <>
      <div className="chips2" role="group" aria-label="Platform">
        {PLATFORM.map(([k, l]) => <Link key={k} href={href({ p: k || undefined })} className={`chip2 ${((sp.p ?? '') === k) ? 'on' : ''}`} data-testid={`gp-${k || 'mind'}`}>{l}</Link>)}
      </div>
      <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
        {!incoming && <select aria-label="Állapot" value={sp.s ?? 'aktiv'} onChange={(e) => router.push(href({ s: e.target.value }))} style={{ width: 'auto', minHeight: 36 }} data-testid="g-stage">
          <option value="aktiv">Folyamatban</option><option value="tovabbvitt">Projektek között</option><option value="minden">Minden állapot</option>
          {STAGES.map((s) => <option key={s} value={s}>{STAGE_LABEL[s]}</option>)}
        </select>}
        <select aria-label="Rendezés" value={sp.sort ?? ''} onChange={(e) => router.push(href({ sort: e.target.value || undefined }))} style={{ width: 'auto', minHeight: 36 }}>
          <option value="">Publisher Score szerint</option><option value="utolso">Utolsó kapcsolat</option><option value="ertekeles">Steam-értékelések száma</option><option value="uj">Legújabb</option>
        </select>
        <Link className={`chip2 ${sp.demo === '1' ? 'on' : ''}`} href={href({ demo: sp.demo === '1' ? undefined : '1' })}>Van demó</Link>
      </div>
      </>}
      {scoutView && (
        <select aria-label="Rendezés" value={sp.sort ?? ''} onChange={(e) => router.push(href({ sort: e.target.value || undefined }))} style={{ width: 'auto', minHeight: 36 }} data-testid="scout-sort">
          <option value="">Legígéretesebbek elöl</option><option value="projekt">Projekt-pont szerint</option><option value="uj">Legújabb</option><option value="ertekeles">Steam-értékelések száma</option>
        </select>
      )}
      <form className="row" style={{ gap: 6 }} onSubmit={(e) => { e.preventDefault(); router.push(href({ q: (new FormData(e.currentTarget).get('q') as string) || undefined })); }}>
        {(scoutView || incoming) && <input type="hidden" name="nezet" value={incoming ? 'bejovo' : 'uj'} />}
        {scoutView && sp.dontes && <input type="hidden" name="dontes" value={sp.dontes} />}
        {scoutView && sp.allapot && <input type="hidden" name="allapot" value={sp.allapot} />}
        <input type="text" name="q" defaultValue={sp.q ?? ''} placeholder="Keresés: játék vagy fejlesztő" aria-label="Keresés" style={{ flex: 1 }} />
        <button className="btn ghost">Keresés</button>
      </form>

        </div>
      </details>
      {!scoutView && !incoming && merges.length > 0 && <MergeSection merges={merges} busy={busy} run={run} />}

      {scoutView && scoutFilter === 'kizart' ? (
        <section className="stack" style={{ gap: 6 }} data-testid="scout-excluded">
          <div className="sec">Kizárva ({scoutCounts.kizart}) – Quest-változat nélkül, 2D app / eszköz vagy mod</div>
          {excluded.length === 0 && <p className="empty">Még nincs kizárt tétel.</p>}
          {excluded.map((x) => (
            <div key={`${x.source}-${x.ext_id}`} className="tiny" data-testid="scout-excluded-row">
              <a className="lnk" href={x.url} target="_blank" rel="noopener noreferrer">{x.name || x.ext_id}</a> – <b>{REASON[x.reason] ?? x.reason}</b>{x.detail ? <span className="muted"> · {x.detail}</span> : null}
            </div>
          ))}
        </section>
      ) : <>
        <div className="section-title">{incoming ? 'Minket kerestek' : scoutView ? 'Mi kerestük' : rejectedView ? 'Elutasított játékok' : 'Játékok'} ({games.length}{games.length >= 300 ? '+' : ''})</div>
        {games.length === 0 && <p className="empty">{scoutView ? (scoutFilter === 'atment' && scoutCounts.elemzes > 0 ? <>Most nincs olyan játék, amely átment a szűrőn. <Link className="lnk" href={href({ dontes: 'elemzes' })} data-testid="scout-to-elemzes">Még elemzés alatt: {scoutCounts.elemzes} ›</Link></> : 'Ebben a szűrésben most nincs játék.') : incoming ? 'Most nincs eldöntendő játék: mindegyik átment a szűrőn, vagy már döntöttél róla.' : 'Nincs a szűrésnek megfelelő játék.'}</p>}
        {top && <div className="sec" data-testid="scout-top">Top {TOP_N} – a legígéretesebbek</div>}
        {rejectedView ? REJ.map(([k, title]) => { const l = cards.filter((c) => (c.letter ?? 'talalt') === k); return l.length > 0 && (
          <details key={k} open={k === 'nem' || cards.length <= TOP_N} data-testid={`rej-${k}`}><summary><b>{title} ({l.length})</b></summary><div style={{ marginTop: 8 }}><GameCards cards={l} canDecide={canDecide} canOutreach={isAdmin} /></div></details>); }) : <>
        <GameCards cards={cards.slice(0, TOP_N)} canDecide={canDecide} canOutreach={isAdmin} />
        {cards.length > TOP_N && (
          <details className="card small" data-testid="games-more">
            <summary>A többi játék ({cards.length - TOP_N})</summary>
            <div style={{ marginTop: 8 }}><GameCards cards={cards.slice(TOP_N)} canDecide={canDecide} canOutreach={isAdmin} /></div>
          </details>
        )}
        </>}
      </>}

      <details className="addbox" data-testid="add-game-box">
      <summary className="pbtn accent"><Icon name="plus" size={18} /> Játék felvétele</summary>
      <form className="card stack" style={{ gap: 6, marginTop: 6 }} onSubmit={(e) => { e.preventDefault(); run(() => api('/api/games', 'POST', { url, name, developer: dev }), (d) => (d.existed ? 'Ez a játék már megvan – megnyitottam.' : 'Felvéve.') + (d.note ? ` ${d.note}` : '')).then(() => { setUrl(''); setName(''); setDev(''); }); }}>
        <input type="text" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="Store-link (Steam, Meta Quest, SideQuest, itch.io…)" aria-label="Store-link" required data-testid="add-url" />
        <input type="text" value={name} onChange={(e) => setName(e.target.value)} placeholder="Játék neve (Steam- és Meta-linknél nem kell)" aria-label="Játék neve" />
        <input type="text" value={dev} onChange={(e) => setDev(e.target.value)} placeholder="Fejlesztő (nem kötelező)" aria-label="Fejlesztő" data-testid="add-dev" />
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <button className="btn" disabled={busy} data-testid="add-game">Felvétel</button>
          <label className="btn ghost" style={{ cursor: 'pointer' }}>CSV-import<input type="file" accept=".csv,text/csv" hidden onChange={(e) => e.target.files?.[0] && csv(e.target.files[0])} data-testid="csv-file" /></label>
        </div>
        <div className="tiny muted">CSV-oszlopok: name, store_url, developer, platform, genre. Ami már megvan (store-azonosító vagy link alapján), nem duplikálódik.</div>
      </form>
      </details>

      <SourcesSummary sources={sources} />
    </div>
  );
}
