'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api } from '@/components/api';
import { Status, Toggle } from '@/components/Toggle';
import { SCOUT_TOGGLE_KEYS } from './scout-keys';
import { PROJ_KEYS, PROJ_LABEL, BANDS, type ProjSettings } from '@/lib/project-score';

/**
 * Felderítési források és a Projekt-pont beállítása (Dani 2026-12-21: „bármilyen állítgatást … a beállítások fül alatt”).
 * A kód a Játékok oldalról (GamesBoard) költözött ide változatlan működéssel; a Beállítások → Projektek / Játékok fülön jelenik meg.
 * A Játékok oldalon csak a SourcesSummary (állapotsor + link) marad.
 */
export type Source = { key: string; label: string; active: boolean; last_run_at: string | null; last_result: string; permission_note: string; enabled_at: string | null; blocked_at: string | null };
type Run = (fn: () => Promise<{ ok: boolean; data: { error?: string } & Record<string, unknown> }>, ok: (d: Record<string, unknown>) => string) => Promise<void>;
const fmt = (d: string) => new Date(d).toLocaleString('hu-HU', { timeZone: 'Europe/Budapest', dateStyle: 'short', timeStyle: 'short' });

/** Felderítési források (admin kapcsolja). A Meta Quest- és a SideQuest-forráshoz engedély-megjegyzés kell (kitől, mikor). */
function ScoutSources({ sources, isAdmin, busy, run }: { sources: Source[]; isAdmin: boolean; busy: boolean;
  run: (fn: () => Promise<{ ok: boolean; data: { error?: string } & Record<string, unknown> }>, ok: (d: Record<string, unknown>) => string) => Promise<void> }) {
  const [note, setNote] = useState('');
  // a sikeres mentés után azonnal átvált; eddig csak az egész oldal újratöltése után látszott (2027-01-01)
  const [saved, setSaved] = useState<Record<string, boolean>>({});
  useEffect(() => setSaved({}), [sources]);
  const mine = sources.filter((s) => ORDER.includes(s.key)).map((s) => (s.key in saved ? { ...s, active: saved[s.key] } : s)).sort((a, b) => ORDER.indexOf(a.key) - ORDER.indexOf(b.key));
  const toggle = (s: Source) => {
    if (!s.active && NEEDS_NOTE.includes(s.key) && note.trim().length < 5) { alert('Előbb írd be, kitől és mikor kaptad az engedélyt (pl. „SideQuest, szóban, 2026-12-17, Dani”).'); return; }
    run(() => api('/api/games/scout/sources', 'POST', { key: s.key, active: !s.active, note: note.trim() }), () => { setSaved((x) => ({ ...x, [s.key]: !s.active })); return s.active ? `Kikapcsolva: ${s.label}` : `Bekapcsolva: ${s.label}`; });
  };
  return (
    <div className="card small stack" style={{ gap: 6 }} data-testid="scout-sources-panel">
      <div className="tiny"><b>Források</b> – a Meta Quest- és a SideQuest-adat a SideQuest adatszolgáltatásából jön, a friss Quest-megjelenések a vrdb.app listájából is (naponta legfeljebb 40 új adatlap, elöl a videós, sok értékelésű játékok); a Meta-oldalak ellenőrzése a játékok Meta-bolti oldalát nézi meg naponta egyszer (állapot, ár, kiadó).
        Mindkettő engedéllyel: az app nyíltan, lassan kérdez, és ha elutasítják, megáll. A megjelent / Early Access figyelés: Steam – a nyilvános bolti kereső (az elmúlt 90 napban megjelent és az Early Access VR-játékok, Quest-változat nélkül is; naponta legfeljebb 20 új adatlap), Meta Quest – a SideQuest adatszolgáltatásából (engedéllyel); a kiadót az app a Steam kiadó-keresőjével nézi meg (legfeljebb 3 játék = nagyon kicsi, az első játéka legfeljebb 90 napos = nagyon friss). YouTube: a hivatalos YouTube API-val, naponta egyszer (YouTube-kulcs kell a Renderben).
        Reddit és TikTok: az ütemezett Claude webkeresővel keres; az app ezeket az oldalakat nem nyitja meg (a szabályaik tiltják), csak a kereső találatát menti – ezért „keresőből, nem ellenőrzött”.</div>
      {mine.map((s) => (
        <div key={s.key} data-testid={`scout-src-${s.key}`}>
          {/* Dani 2026-12-21: egységes kapcsoló (zöld BE / piros KI; letiltott forrás: narancs jel) */}
          <Toggle on={s.active} disabled={!isAdmin} adminOnly busy={busy} onChange={() => toggle(s)} testid={`scout-toggle-${s.key}`}
            label={<>{s.label}{s.blocked_at && !s.active ? <> <Status kind="hiba">LETILTVA</Status></> : null}</>}
            note={[s.permission_note ? `Engedély: ${s.permission_note}${s.enabled_at ? ` (bekapcsolva: ${fmt(s.enabled_at)})` : ''}` : '', s.last_run_at ? `Utoljára: ${fmt(s.last_run_at)} – ${s.last_result}` : ''].filter(Boolean).join(' · ') || undefined} />
        </div>
      ))}
      {isAdmin && mine.some((s) => !s.active && NEEDS_NOTE.includes(s.key)) && (
        <input type="text" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Engedély: kitől, mikor (pl. SideQuest, szóban, 2026-12-17, Dani)" aria-label="Engedély megjegyzés" data-testid="scout-permission" />
      )}
      <button className="btn ghost small" disabled={busy} onClick={() => run(() => api('/api/games/scout', 'POST', {}), (d) => `${d.sidequest} ${d.questNew ?? ''} ${d.steam} ${d.released ?? ''} ${d.publishers ?? ''} ${d.youtube ?? ''}`.replace(/\s+/g, ' ').trim())} data-testid="scout-now">Átnézés most</button>
    </div>
  );
}

const ORDER = SCOUT_TOGGLE_KEYS;
/** engedély-megjegyzés csak a Meta / SideQuest adatát lekérő forrásokhoz kell (a YouTube hivatalos API, a webkeresésnél az app semmit nem kér le) */
const NEEDS_NOTE = ['sq_meta', 'sq_native', 'meta_pages', 'quest_released', 'quest_new'];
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


/** A Beállítások → Projektek / Játékok fül blokkja: források + (adminnak) Projekt-pont. */
export function ScoutSettings({ sources, isAdmin, projSettings }: { sources: Source[]; isAdmin: boolean; projSettings: ProjSettings | null }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const run: Run = async (fn, ok) => { setBusy(true); setMsg(''); const r = await fn(); setBusy(false); setMsg(r.ok ? ok(r.data) : r.data?.error ?? 'Nem sikerült.'); router.refresh(); };
  return (
    <div className="stack" style={{ gap: 10 }}>
      {msg && <div className="card small" role="status" data-testid="scout-msg-settings">{msg}</div>}
      <ScoutSources sources={sources} isAdmin={isAdmin} busy={busy} run={run} />
      {isAdmin && projSettings && <ProjSettingsPanel initial={projSettings} busy={busy} run={run} />}
    </div>
  );
}

/** Rövid állapotsor a Játékok oldalra: hány forrás fut, hány van kikapcsolva, hibás-e valamelyik – és link a beállításhoz. */
export function SourcesSummary({ sources }: { sources: Source[] }) {
  const mine = sources.filter((s) => ORDER.includes(s.key));
  const on = mine.filter((s) => s.active).length, blocked = mine.filter((s) => s.blocked_at && !s.active).length;
  return (
    <div className="row small" style={{ gap: 8, flexWrap: 'wrap' }} data-testid="sources-summary">
      <b>Felderítési források</b>
      <Status kind={on ? 'fut' : 'ki'}>{on} BE</Status>
      <Status kind="ki">{mine.length - on} KI</Status>
      {blocked > 0 && <Status kind="hiba">{blocked} letiltva</Status>}
      <span className="spacer" />
      <Link className="lnk" href="/beallitasok?f=projektek#forrasok" data-testid="sources-settings-link">⚙ Beállítások</Link>
    </div>
  );
}
