'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/components/api';
import type { GameListItem } from '@/lib/games';
import { STAGE_LABEL, STAGES } from '@/lib/games/util';
import { GameCards } from './GameCards';
import type { GameCard } from '@/lib/game-cards';
import { PROJ_KEYS, PROJ_LABEL, BANDS, type ProjSettings } from '@/lib/project-score';

type SP = Record<string, string | undefined>;
type Merge = { id: string; a_id: string; a_name: string; b_id: string; b_name: string; reason: string; ai_verdict: string | null; ai_reason: string };
/** A Játékok fülön elöl látszó kártyák száma (Dani 2026-12-17: „a 10 legjobb játék legyen megjelenítve, utána legördülő megnyomásával jöjjön a többi”). */
export const TOP_N = 10;
const PLATFORM = [['', 'Mind'], ['pc', 'PC'], ['vr', 'VR / Quest'], ['mobil', 'Mobil'], ['egyeb', 'Egyéb']] as const;
type Counts = { nyitott: number; erdekel: number; nem_erdekel: number; kizart: number };
type Source = { key: string; label: string; active: boolean; last_run_at: string | null; last_result: string; permission_note: string; enabled_at: string | null; blocked_at: string | null };
type Excl = { source: string; ext_id: string; name: string; url: string; reason: string; detail: string; seen_at: string };
const SCOUT_F: [string, string][] = [['nyitott', 'Nyitott'], ['erdekel', 'Érdekel'], ['nem_erdekel', 'Nem érdekel'], ['osszes', 'Összes'], ['kizart', 'Kizárva']];
/** állapot-szűrő (Dani 2026-12-20): hamarosan / megjelent 90 napon belül / Early Access / valószínűleg kiadó nélkül */
const WATCH_F: [string, string][] = [['', 'Mind'], ['hamarosan', 'Hamarosan'], ['megjelent', 'Megjelent (90 nap)'], ['early_access', 'Early Access'], ['nincs_kiado', 'Valószínűleg nincs kiadója']];
const REASON: Record<string, string> = { csak_pc: 'csak PC-s VR', nem_jatek: '2D app / eszköz', mod: 'mod / port', nincs_quest: 'nincs Quest-változat' };
const fmt = (d: string) => new Date(d).toLocaleString('hu-HU', { timeZone: 'Europe/Budapest', dateStyle: 'short', timeStyle: 'short' });

/** Felderítési források (admin kapcsolja). A Meta Quest- és a SideQuest-forráshoz engedély-megjegyzés kell (kitől, mikor). */
function ScoutSources({ sources, isAdmin, busy, run }: { sources: Source[]; isAdmin: boolean; busy: boolean;
  run: (fn: () => Promise<{ ok: boolean; data: { error?: string } & Record<string, unknown> }>, ok: (d: Record<string, unknown>) => string) => Promise<void> }) {
  const [note, setNote] = useState('');
  const mine = sources.filter((s) => ORDER.includes(s.key)).sort((a, b) => ORDER.indexOf(a.key) - ORDER.indexOf(b.key));
  const toggle = (s: Source) => {
    if (!s.active && NEEDS_NOTE.includes(s.key) && note.trim().length < 5) { alert('Előbb írd be, kitől és mikor kaptad az engedélyt (pl. „SideQuest, szóban, 2026-12-17, Dani”).'); return; }
    run(() => api('/api/games/scout/sources', 'POST', { key: s.key, active: !s.active, note: note.trim() }), () => (s.active ? `Kikapcsolva: ${s.label}` : `Bekapcsolva: ${s.label}`));
  };
  return (
    <div className="card small stack" style={{ gap: 6 }} data-testid="scout-sources-panel">
      <div className="tiny"><b>Források</b> – a Meta Quest- és a SideQuest-adat a SideQuest adatszolgáltatásából jön; a Meta-oldalak ellenőrzése a játékok Meta-bolti oldalát nézi meg naponta egyszer (állapot, ár, kiadó).
        Mindkettő engedéllyel: az app nyíltan, lassan kérdez, és ha elutasítják, megáll. A megjelent / Early Access figyelés: Steam – a nyilvános bolti kereső (az elmúlt 90 napban megjelent és az Early Access VR-játékok, Quest-változat nélkül is; naponta legfeljebb 20 új adatlap), Meta Quest – a SideQuest adatszolgáltatásából (engedéllyel); a kiadót az app a Steam kiadó-keresőjével nézi meg (legfeljebb 3 játék = nagyon kicsi, az első játéka legfeljebb 90 napos = nagyon friss). YouTube: a hivatalos YouTube API-val, naponta egyszer (YouTube-kulcs kell a Renderben).
        Reddit és TikTok: az ütemezett Claude webkeresővel keres; az app ezeket az oldalakat nem nyitja meg (a szabályaik tiltják), csak a kereső találatát menti – ezért „keresőből, nem ellenőrzött”.</div>
      {mine.map((s) => (
        <div key={s.key} className="row" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'center' }} data-testid={`scout-src-${s.key}`}>
          <span className={`badge ${s.active ? 'b-ok' : s.blocked_at ? 'b-bad' : 'b-muted'}`}>{s.active ? 'BE' : s.blocked_at ? 'LETILTVA' : 'KI'}</span>
          <span className="tiny">{s.label}</span>
          {isAdmin && <button type="button" className="btn ghost small" disabled={busy} onClick={() => toggle(s)} data-testid={`scout-toggle-${s.key}`}>{s.active ? 'Kikapcsolás' : 'Bekapcsolás'}</button>}
          {s.permission_note && <span className="tiny muted">Engedély: {s.permission_note}{s.enabled_at ? ` (bekapcsolva: ${fmt(s.enabled_at)})` : ''}</span>}
          {s.last_run_at && <span className="tiny muted" style={{ flexBasis: '100%' }}>Utoljára: {fmt(s.last_run_at)} – {s.last_result}</span>}
        </div>
      ))}
      {isAdmin && mine.some((s) => !s.active && NEEDS_NOTE.includes(s.key)) && (
        <input type="text" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Engedély: kitől, mikor (pl. SideQuest, szóban, 2026-12-17, Dani)" aria-label="Engedély megjegyzés" data-testid="scout-permission" />
      )}
      <button className="btn ghost small" disabled={busy} onClick={() => run(() => api('/api/games/scout', 'POST', {}), (d) => `${d.sidequest} ${d.steam} ${d.released ?? ''} ${d.publishers ?? ''} ${d.youtube ?? ''}`.replace(/\s+/g, ' ').trim())} data-testid="scout-now">Átnézés most</button>
    </div>
  );
}

const ORDER = ['sq_meta', 'sq_native', 'quest_released', 'meta_pages', 'steam_vr', 'steam_released', 'yt_projects', 'web_projects'];
/** engedély-megjegyzés csak a Meta / SideQuest adatát lekérő forrásokhoz kell (a YouTube hivatalos API, a webkeresésnél az app semmit nem kér le) */
const NEEDS_NOTE = ['sq_meta', 'sq_native', 'meta_pages', 'quest_released'];
const fmtN = (n: number) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');

/** A Projekt-pont súlyai és ajánlott küszöbe – csak admin (Dani 2026-12-17: „a pontozást a legvégén állítom be”). */
function ProjSettingsPanel({ initial, busy, run }: { initial: ProjSettings; busy: boolean; run: Run }) {
  const [w, setW] = useState<Record<string, number>>({ ...initial.weights });
  const [rec, setRec] = useState(initial.recommend);
  const sum = PROJ_KEYS.reduce((a, k) => a + (Number(w[k]) || 0), 0);
  return (
    <details className="card small" data-testid="proj-settings">
      <summary>Projekt-pont beállítása (súlyok: {PROJ_KEYS.map((k) => initial.weights[k]).join(' / ')}, ajánlott: {initial.recommend}-tól)</summary>
      <div className="stack" style={{ gap: 6, marginTop: 6 }}>
        <div className="tiny muted">Minden szempont 0–10 értékelést kap, a pont = értékelés / 10 × súly. A hiányzó adat 0 pont. A súlyok összege pontosan 100 legyen. Ez induló javaslat – állítsd be, ahogy jónak látod.</div>
        {PROJ_KEYS.map((k) => (
          <label key={k} className="row tiny" style={{ gap: 6, alignItems: 'center' }}>
            <span style={{ flex: 1 }}>{PROJ_LABEL[k]}</span>
            <input type="number" min={0} max={100} value={w[k]} onChange={(e) => setW({ ...w, [k]: Number(e.target.value) })} style={{ width: 70 }} data-testid={`proj-w-${k}`} aria-label={`${PROJ_LABEL[k]} súlya`} />
          </label>
        ))}
        <div className={`tiny ${sum === 100 ? 'muted' : ''}`} data-testid="proj-sum">Összesen: {sum} {sum === 100 ? '✓' : '(100 kell)'}</div>
        <label className="row tiny" style={{ gap: 6, alignItems: 'center' }}>
          <span style={{ flex: 1 }}>Ajánlott ettől a ponttól</span>
          <input type="number" min={0} max={100} value={rec} onChange={(e) => setRec(Number(e.target.value))} style={{ width: 70 }} data-testid="proj-rec" aria-label="Ajánlott küszöb" />
        </label>
        <div className="tiny muted">Érdeklődés sávjai (a legjobb mért jel számít): YouTube-megtekintés {BANDS.youtubeViews.map(([n, r]) => `${fmtN(n)}+ → ${r}`).join(', ')};
          Meta / SideQuest-értékelés {BANDS.storeRatings.map(([n, r]) => `${fmtN(n)}+ → ${r}`).join(', ')}; Steam-értékelés {BANDS.steamReviews.map(([n, r]) => `${fmtN(n)}+ → ${r}`).join(', ')}.
          Ha nincs mért szám, a Publisher Score közönség-szempontja számít.</div>
        <button type="button" className="btn small" disabled={busy || sum !== 100} data-testid="proj-save"
          onClick={() => run(() => api('/api/settings/project-score', 'PUT', { weights: Object.fromEntries(PROJ_KEYS.map((k) => [k, Math.round(Number(w[k]) || 0)])), recommend: Math.round(rec) }), () => 'Projekt-pont beállítása mentve.')}>Mentés</button>
      </div>
    </details>
  );
}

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

export function GamesBoard({ sp, scoutView, scoutFilter, scoutCounts, excluded, isAdmin, canDecide, games, cards, merges, sources, projSettings = null, outreachWaiting = 0 }: { sp: SP; scoutView: boolean; scoutFilter: string; scoutCounts: Counts; outreachWaiting?: number;
  excluded: Excl[]; isAdmin: boolean; canDecide: boolean; games: GameListItem[]; cards: GameCard[]; merges: Merge[];
  sources: Source[]; projSettings?: ProjSettings | null }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [url, setUrl] = useState('');
  const [name, setName] = useState('');
  const href = (patch: SP) => { const x = { ...sp, ...patch }; const qs = Object.entries(x).filter(([, v]) => v).map(([k, v]) => `${k}=${encodeURIComponent(v!)}`).join('&'); return `/jatekok${qs ? '?' + qs : ''}`; };
  const run = async (fn: () => Promise<{ ok: boolean; data: { error?: string } & Record<string, unknown> }>, ok: (d: Record<string, unknown>) => string) => {
    setBusy(true); setMsg(''); const r = await fn(); setBusy(false); setMsg(r.ok ? ok(r.data) : r.data?.error ?? 'Nem sikerült.'); router.refresh();
  };
  const csv = async (file: File) => run(async () => api('/api/games/csv', 'POST', { text: await file.text() }),
    (d) => `CSV: ${d.created} új, ${d.existing} már megvolt${(d.errors as unknown[]).length ? `, ${(d.errors as unknown[]).length} hibás sor` : ''}.`);
  return (
    <div className="stack" data-testid="games">
      {msg && <div className="card small" role="status" data-testid="games-msg">{msg}</div>}
      <div className="chips2" role="tablist" aria-label="Nézet">
        <Link href="/jatekok" className={`chip2 ${scoutView ? '' : 'on'}`} role="tab" aria-selected={!scoutView} data-testid="gview-all">Játékok</Link>
        <Link href="/jatekok?nezet=uj" className={`chip2 ${scoutView ? 'on' : ''}`} role="tab" aria-selected={scoutView} data-testid="gview-new">Projektkereső ({scoutCounts.nyitott})</Link>
        <Link href="/jatekok/megjelenes" className="chip2" role="tab" aria-selected={false} data-testid="gview-release">Megjelenés után</Link>
        {isAdmin && <Link href="/jatekok/megkeresesek" className="chip2" role="tab" aria-selected={false} data-testid="gview-outreach">Megkeresések{outreachWaiting ? ` (${outreachWaiting})` : ''}</Link>}
      </div>
      {scoutView && <>
        <div className="card small tiny muted" data-testid="scout-intro">
          Potenciális VR-játékok, amelyekkel még nem levelezünk: Meta Quest (hamarosan megjelenők), SideQuest (minden), Steam (hamarosan megjelenők, ha Questen is megvannak),
          az elmúlt 90 napban megjelent és az Early Access VR-játékok (Steamen vagy Questen – ehhez nem kell Quest-változat; a kiadójukat az app megnézi),
          YouTube (új trailerek, devlogok), Reddit és TikTok (webkereséssel). A YouTube / Reddit / TikTok Quest nélküli (pl. csak PC-s) VR-játéka is megjelenik, „Quest-változat nem említve” jelöléssel;
          a boltokból (Meta / SideQuest / Steam) a Quest nélküli játék, valamint a 2D app, eszköz és mod nem kerül be (lásd „Kizárva”).
          A kártya pontja a <b>Projekt-pont</b> (100-ból, külön a Publisher Score-tól): csak mért és nyilvános adatból, a hiányzó adat 0 pont; a legjobb elöl.
          Ez csak ajánlás: a döntés a tiétek. Érdekel / Nem érdekel bármikor módosítható, és egyik sem ír vagy küld levelet.
        </div>
        <div className="chips2" role="group" aria-label="Döntés" data-testid="scout-filter">
          {SCOUT_F.map(([k, l]) => <Link key={k} href={href({ dontes: k === 'nyitott' ? undefined : k })} className={`chip2 ${scoutFilter === k ? 'on' : ''}`} data-testid={`scout-f-${k}`}>
            {l}{k !== 'osszes' ? ` (${scoutCounts[k as keyof Counts]})` : ''}</Link>)}
        </div>
        {scoutFilter !== 'kizart' && (
          <div className="chips2" role="group" aria-label="Állapot" data-testid="scout-watch-filter">
            {WATCH_F.map(([k, l]) => <Link key={k || 'mind'} href={href({ allapot: k || undefined })} className={`chip2 ${(sp.allapot ?? '') === k ? 'on' : ''}`} data-testid={`scout-w-${k || 'mind'}`}>{l}</Link>)}
          </div>
        )}
        <ScoutSources sources={sources} isAdmin={isAdmin} busy={busy} run={run} />
        {isAdmin && projSettings && <ProjSettingsPanel initial={projSettings} busy={busy} run={run} />}
      </>}
      {!scoutView && <>
      <div className="chips2" role="group" aria-label="Platform">
        {PLATFORM.map(([k, l]) => <Link key={k} href={href({ p: k || undefined })} className={`chip2 ${((sp.p ?? '') === k) ? 'on' : ''}`} data-testid={`gp-${k || 'mind'}`}>{l}</Link>)}
      </div>
      <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
        <select aria-label="Állapot" value={sp.s ?? 'aktiv'} onChange={(e) => router.push(href({ s: e.target.value }))} style={{ width: 'auto', minHeight: 36 }} data-testid="g-stage">
          <option value="aktiv">Aktív folyamatok</option><option value="minden">Minden állapot</option>
          {STAGES.map((s) => <option key={s} value={s}>{STAGE_LABEL[s]}</option>)}
        </select>
        <select aria-label="Rendezés" value={sp.sort ?? ''} onChange={(e) => router.push(href({ sort: e.target.value || undefined }))} style={{ width: 'auto', minHeight: 36 }}>
          <option value="">Publisher Score szerint</option><option value="utolso">Utolsó kapcsolat</option><option value="ertekeles">Steam-értékelések száma</option><option value="uj">Legújabb</option>
        </select>
        <Link className={`chip2 ${sp.demo === '1' ? 'on' : ''}`} href={href({ demo: sp.demo === '1' ? undefined : '1' })}>Van demó</Link>
      </div>
      </>}
      {scoutView && (
        <select aria-label="Rendezés" value={sp.sort ?? ''} onChange={(e) => router.push(href({ sort: e.target.value || undefined }))} style={{ width: 'auto', minHeight: 36 }} data-testid="scout-sort">
          <option value="">Projekt-pont szerint</option><option value="uj">Legújabb</option><option value="ertekeles">Steam-értékelések száma</option>
        </select>
      )}
      <form className="row" style={{ gap: 6 }} onSubmit={(e) => { e.preventDefault(); router.push(href({ q: (new FormData(e.currentTarget).get('q') as string) || undefined })); }}>
        {scoutView && <input type="hidden" name="nezet" value="uj" />}
        {scoutView && sp.dontes && <input type="hidden" name="dontes" value={sp.dontes} />}
        {scoutView && sp.allapot && <input type="hidden" name="allapot" value={sp.allapot} />}
        <input type="text" name="q" defaultValue={sp.q ?? ''} placeholder="Keresés: játék vagy fejlesztő" aria-label="Keresés" style={{ flex: 1 }} />
        <button className="btn ghost">Keresés</button>
      </form>

      {!scoutView && merges.length > 0 && <MergeSection merges={merges} busy={busy} run={run} />}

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
        <div className="sec">{scoutView ? 'Projektkereső' : 'Játékok'} ({games.length}{games.length >= (scoutView ? 300 : 60) ? '+' : ''})</div>
        {games.length === 0 && <p className="empty">{scoutView ? 'Ebben a szűrésben most nincs játék.' : 'Nincs a szűrésnek megfelelő játék.'}</p>}
        <GameCards cards={cards.slice(0, TOP_N)} canDecide={canDecide} canOutreach={isAdmin} />
        {cards.length > TOP_N && (
          <details className="card small" data-testid="games-more">
            <summary>A többi játék ({cards.length - TOP_N})</summary>
            <div style={{ marginTop: 8 }}><GameCards cards={cards.slice(TOP_N)} canDecide={canDecide} canOutreach={isAdmin} /></div>
          </details>
        )}
      </>}

      <div className="sec">Játék felvétele</div>
      <form className="card stack" style={{ gap: 6 }} onSubmit={(e) => { e.preventDefault(); run(() => api('/api/games', 'POST', { url, name }), (d) => (d.existed ? 'Ez a játék már megvan – megnyitottam.' : 'Felvéve.') + (d.note ? ` ${d.note}` : '')).then(() => { setUrl(''); setName(''); }); }}>
        <input type="text" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="Store-link (Steam, Meta Quest, SideQuest, itch.io…)" aria-label="Store-link" required data-testid="add-url" />
        <input type="text" value={name} onChange={(e) => setName(e.target.value)} placeholder="Játék neve (Steam-linknél nem kell)" aria-label="Játék neve" />
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <button className="btn" disabled={busy} data-testid="add-game">Felvétel</button>
          <label className="btn ghost" style={{ cursor: 'pointer' }}>CSV-import<input type="file" accept=".csv,text/csv" hidden onChange={(e) => e.target.files?.[0] && csv(e.target.files[0])} data-testid="csv-file" /></label>
        </div>
        <div className="tiny muted">CSV-oszlopok: name, store_url, developer, platform, genre. Ami már megvan (store-azonosító vagy link alapján), nem duplikálódik.</div>
      </form>

      <details className="card small"><summary>Források ({sources.filter((s) => s.active).length} aktív)</summary>
        <div className="stack" style={{ gap: 4, marginTop: 6 }}>
          {sources.map((s) => <div key={s.key} className="tiny"><b className={s.active ? '' : 'muted'}>{s.active ? '●' : '○'} {s.label}</b>{s.last_run_at ? ` – ${new Date(s.last_run_at).toLocaleString('hu-HU')}: ${s.last_result}` : ''}</div>)}
        </div>
      </details>
    </div>
  );
}
