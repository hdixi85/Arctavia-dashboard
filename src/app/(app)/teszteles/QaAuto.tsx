'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/components/api';
import type { InstantResult } from '@/lib/qa-instant';
import { instantText, warnText } from './instant-text';
import { Toggle } from '@/components/Toggle';
import { NoVideo, ThreadVideo } from '@/components/ThreadVideo';
import type { TesterGame } from '@/lib/qa-game';
import type { GameTags } from '@/lib/qa-filter';
import { TagBadges } from './QaFilterBar';

/**
 * QA 2. rész: „Tesztelésre javasolt” (build / kulcs érkezett levélben → egy kattintásos kiosztás) és a tesztelők profilja
 * az automatikus kiosztáshoz (alapból KI, csak admin kapcsolja).
 */
type Suggestion = { id: string; game_id: string; game_name: string; access: 'link' | 'kulcs' | 'melleklet'; build_url: string; auto_note: string; escalated: boolean; no: number; pinned: boolean; hold: string | null;
  proposal: { testerId: string; testerName: string; device: string; reasons: string[] } | null; why: string | null; tags: GameTags; /** ugyanaz a videó, mint amit a tesztelő lát */ media: TesterGame | null };
type Tester = { id: string; name: string; role: string; has_profile: boolean; devices: string[]; vr_experience: 'kezdo' | 'halado' | 'profi'; genres: string[]; available: boolean; max_open: number; open: number; slack_user_id: string | null };

const ACCESS: Record<Suggestion['access'], string> = { link: 'Build-link a levélben', kulcs: 'Kulcs a levélben', melleklet: 'Build-melléklet a levélben' };
const EXP: Record<Tester['vr_experience'], string> = { kezdo: 'Kezdő', halado: 'Haladó', profi: 'Profi' };

export function QaSuggestions({ items, total, testers, autoOn }: { /** a teljes sor hossza (szűrőnél több, mint ami látszik) */ total: number; autoOn: boolean; items: Suggestion[]; testers: { id: string; name: string; role: string }[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [pick, setPick] = useState<Record<string, string>>({});
  if (!items.length) return null;
  const move = async (body: { action: 'elso' | 'fel' | 'le'; id: string } | { action: 'reset' }) => {
    setBusy(true);
    const r = await api<{ error?: string }>('/api/qa/suggestions', 'POST', body);
    setBusy(false);
    setMsg(r.ok ? '' : r.data?.error ?? 'Nem sikerült.');
    router.refresh();
  };
  const act = async (s: Suggestion, action: 'assign' | 'dismiss', force = false): Promise<void> => {
    if (action === 'dismiss' && !confirm(`Kiveszed a sorból (${s.game_name})? Új build vagy kulcs érkezésekor újra megjelenhet.`)) return;
    setBusy(true);
    const r = await api<{ error?: string; warnings?: string[]; dueOn?: string; instant?: InstantResult }>('/api/qa/suggestions', 'POST', { action, id: s.id, testerId: pick[s.id] || null, force });
    setBusy(false);
    if (r.ok && r.data?.warnings?.length) return confirm(warnText(r.data.warnings)) ? act(s, action, true) : undefined;
    setMsg(r.ok ? (action === 'assign' ? `${s.game_name}: kiosztva, határidő ${r.data?.dueOn}. A tesztelő értesítést kapott.${instantText(r.data?.instant)}` : `${s.game_name}: kivéve a sorból.`) : r.data?.error ?? 'Nem sikerült.');
    router.refresh();
  };
  return (
    <div className="stack" style={{ gap: 6 }} id="javasolt" data-testid="qa-suggestions">
      <div className="section-title">Tesztelésre javasolt ({items.length})</div>
      <div className="tiny muted" data-testid="qa-queue-note">Ez a kiosztás sorrendje: VR-játékok elöl, azon belül a magasabb pontszámú, majd aki régebben vár. {autoOn ? 'Az automatikus kiosztás BE van kapcsolva: innen, sorban osztom ki őket.' : 'Az automatikus kiosztás KI van kapcsolva, most te osztod ki őket.'}
        {items.some((s) => s.pinned) && <> A sorrendet kézzel átrendeztétek. <button className="btn ghost small" disabled={busy} onClick={() => move({ action: 'reset' })} data-testid="qa-queue-reset">Vissza az alapsorrendre</button></>}</div>
      <div className="tiny muted">A fejlesztő levelében build-link, kulcs vagy build-melléklet érkezett, és a játékhoz még nincs nyitott tesztfeladat. A mellékletet az app nem nyitja meg és nem továbbítja.</div>
      {msg && <div className="card small" role="status" data-testid="qa-sugg-msg">{msg}</div>}
      {items.map((s) => (
        <div key={s.id} className="card small stack" style={{ gap: 6 }} data-testid="qa-sugg">
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            <b style={{ flexBasis: '100%', overflowWrap: 'anywhere' }}><span data-testid="qa-sugg-no">{s.no}.</span> {s.game_name}</b>
            <span className="badge b-info" data-testid="qa-sugg-access">{ACCESS[s.access]}</span>
            {!s.proposal && <span className="badge b-warn" data-testid="qa-sugg-waiting">Még senki nem kapta meg</span>}
          </div>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}><TagBadges t={s.tags} /></div>
          {!!(s.media?.videos.length || s.media?.image) && <ThreadVideo m={s.media} />}
          {!s.media?.videos.length && <NoVideo />}
          {s.hold && <div className="tiny" data-testid="qa-sugg-hold-why"><b>Magától nem megy ki:</b> {s.hold}</div>}
          {s.build_url && <div className="tiny muted" style={{ wordBreak: 'break-all' }}>Link: {s.build_url}</div>}
          {s.auto_note && <div className="tiny" data-testid="qa-sugg-note">{s.auto_note}</div>}
          {s.proposal
            ? <div className="tiny" data-testid="qa-sugg-proposal">Javasolt tesztelő: <b>{s.proposal.testerName}</b> – {s.proposal.reasons.join(', ')}</div>
            : <div className="tiny" data-testid="qa-sugg-why">
                <div><b>Miért?</b> {s.why}</div>
                <div><b>Mit tehetsz?</b> Válassz lent valakit, és nyomd meg a Kiosztást – így az is megkapja, aki most nem szabad.{autoOn && !s.hold ? ' Ha nem választasz, magától megkapja az első szabad tesztelő, akinek megvan hozzá az eszköze.' : ''}</div>
              </div>}
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            <select value={pick[s.id] ?? ''} onChange={(e) => setPick({ ...pick, [s.id]: e.target.value })} data-testid="qa-sugg-tester" style={{ flex: 1, minWidth: 160 }}>
              <option value="">{s.proposal ? `${s.proposal.testerName} (javasolt)` : '– válassz tesztelőt –'}</option>
              {testers.filter((t) => t.id !== s.proposal?.testerId).map((t) => <option key={t.id} value={t.id}>{t.name}{t.role === 'tesztelo' ? '' : ' (csapat)'}</option>)}
            </select>
            <button className="btn primary small" disabled={busy || (!s.proposal && !pick[s.id])} onClick={() => act(s, 'assign')} data-testid="qa-sugg-assign">Kiosztás</button>
            <button className="btn ghost small" disabled={busy} onClick={() => act(s, 'dismiss')} data-testid="qa-sugg-dismiss">Kivétel a sorból</button>
          </div>
          {total > 1 && <div className="row" style={{ gap: 6, flexWrap: 'wrap' }} data-testid="qa-sugg-move">
            {s.no > 2 && <button className="btn ghost small" disabled={busy} onClick={() => move({ action: 'elso', id: s.id })} data-testid="qa-sugg-first">⤒ Legyen az első</button>}
            {s.no > 1 && <button className="btn ghost small" disabled={busy} onClick={() => move({ action: 'fel', id: s.id })} data-testid="qa-sugg-up">↑ Előrébb</button>}
            {s.no < total && <button className="btn ghost small" disabled={busy} onClick={() => move({ action: 'le', id: s.id })} data-testid="qa-sugg-down">↓ Hátrébb</button>}
          </div>}
        </div>
      ))}
    </div>
  );
}

export function QaTesters({ testers, devices, admin, autoOn, slackNote, slackUsed }: { testers: Tester[]; devices: [string, string][]; admin: boolean; autoOn: boolean; slackNote: string; slackUsed: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [auto, setAuto] = useState(autoOn);
  const [edit, setEdit] = useState<Record<string, { devices: string[]; vrExperience: Tester['vr_experience']; genres: string; available: boolean; maxOpen: number; slack: string }>>({});
  const draft = (t: Tester) => edit[t.id] ?? { devices: t.devices, vrExperience: t.vr_experience, genres: t.genres.join(', '), available: t.has_profile ? t.available : true, maxOpen: t.max_open, slack: t.slack_user_id ?? '' };
  const set = (t: Tester, p: Partial<ReturnType<typeof draft>>) => setEdit({ ...edit, [t.id]: { ...draft(t), ...p } });
  const save = async (t: Tester) => {
    const d = draft(t);
    setBusy(true);
    // a Slack-azonosítót csak Admin rendelheti hozzá (Beállítások → Slack ugyanezt menti); előbb ezt, hogy hibánál a profil se menjen félig
    const slack = d.slack.trim();
    if (admin && slack !== (t.slack_user_id ?? '')) {
      const m = await api<{ error?: string }>('/api/settings/slack', 'POST', { action: 'map', userId: t.id, slackUserId: slack || null });
      if (!m.ok) { setBusy(false); setMsg(`${t.name}: ${m.data?.error ?? 'a Slack-azonosító mentése nem sikerült.'}`); return; }
    }
    const r = await api<{ error?: string }>('/api/qa/testers', 'PUT', { userId: t.id, devices: d.devices, vrExperience: d.vrExperience,
      genres: d.genres.split(',').map((x) => x.trim()).filter(Boolean), available: d.available, maxOpen: d.maxOpen });
    setBusy(false);
    setMsg(r.ok ? `${t.name}: profil mentve.` : r.data?.error ?? 'Nem sikerült.');
    if (r.ok) router.refresh();
  };
  const toggleAuto = async (on: boolean) => {
    if (on && !confirm('Bekapcsolod az automatikus kiosztást? A „Tesztelésre javasolt” sorból, fent kezdve, magától kiosztom a játékokat a megfelelő tesztelőknek – egyszerre legfeljebb annyit, amennyi a profiljukban szerepel. A kulcsot – ha az automatikus kulcskiadás be van kapcsolva – 12 óra múlva adja ki, ha addig nem állítod le.')) return;
    setBusy(true);
    const r = await api<{ error?: string; enabled?: boolean }>('/api/settings/qa-auto', 'PUT', { enabled: on });
    setBusy(false);
    if (r.ok) setAuto(!!r.data?.enabled);
    setMsg(r.ok ? (on ? 'Automatikus kiosztás bekapcsolva.' : 'Automatikus kiosztás kikapcsolva.') : r.data?.error ?? 'Nem sikerült.');
  };
  return (
    <div className="stack" style={{ gap: 6 }} id="tesztelok" data-testid="qa-testers">
      <div className="section-title">Tesztelők – automatikus kiosztás</div>
      <div className="card small stack" style={{ gap: 6 }}>
        <Toggle on={auto} disabled={!admin} busy={busy} onChange={toggleAuto} label="Automatikus kiosztás" testid="qa-auto-toggle" />
        <div className="tiny muted">Bekapcsolva: az app a „Tesztelésre javasolt” sorból, fent kezdve osztja ki a játékokat. Csak azt, amihez van build-link vagy szabad kulcs, és csak annak, akinek megvan hozzá az eszköze, ráér, és van szabad helye. Ha beküld egy tesztet, megkapja a következőt. Felülbírálhatod (átrendezés, kivétel a sorból, visszavonás). Mellékletet nem oszt ki magától. {admin ? '' : 'Bekapcsolni csak Admin tudja.'}</div>
      </div>
      <div className="tiny muted" data-testid="qa-slack-note">Slack: {slackNote}</div>
      {msg && <div className="card small" role="status" data-testid="qa-testers-msg">{msg}</div>}
      {testers.map((t) => {
        const d = draft(t);
        return (
          <details key={t.id} className="card small" data-testid="qa-tester">
            <summary className="row" style={{ gap: 6, flexWrap: 'wrap', cursor: 'pointer' }}>
              <b style={{ flex: '1 1 150px', minWidth: 0, overflowWrap: 'anywhere' }}>{t.name}{t.role === 'tesztelo' ? '' : ' (csapat)'}</b>
              {!t.has_profile ? <span className="badge">Nincs profil – magától nem kap feladatot</span>
                : <span className={`badge ${t.available ? 'b-ok' : ''}`}>{t.available ? 'Ráér' : 'Nem ér rá'}</span>}
              {slackUsed && !t.slack_user_id && <span className="badge b-warn" data-testid="qa-no-slack">Nincs Slack-azonosító</span>}
              <span className="tiny muted">nyitott: {t.open} / {t.max_open}</span>
            </summary>
            <div className="stack" style={{ gap: 6, marginTop: 8 }}>
              <div className="lbl tiny">Eszközei</div>
              <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                {devices.map(([k, l]) => <label key={k} className="row tiny" style={{ gap: 4 }}><input type="checkbox" checked={d.devices.includes(k)}
                  onChange={(e) => set(t, { devices: e.target.checked ? [...d.devices, k] : d.devices.filter((x) => x !== k) })} data-testid={`qa-dev-${k}`} />{l}</label>)}
              </div>
              <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                <label className="field" style={{ flex: 1, minWidth: 120 }}><span className="lbl">VR-tapasztalat</span>
                  <select value={d.vrExperience} onChange={(e) => set(t, { vrExperience: e.target.value as Tester['vr_experience'] })} data-testid="qa-exp">
                    {Object.entries(EXP).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
                <label className="field" style={{ flex: 1, minWidth: 120 }}><span className="lbl">Egyszerre legfeljebb</span>
                  <input type="number" min={1} max={10} value={d.maxOpen} onChange={(e) => set(t, { maxOpen: Math.max(1, Math.min(10, Number(e.target.value) || 1)) })} data-testid="qa-maxopen" /></label>
              </div>
              <label className="field"><span className="lbl">Kedvelt műfajok (vesszővel)</span>
                <input type="text" value={d.genres} placeholder="pl. akció, shooter, puzzle" onChange={(e) => set(t, { genres: e.target.value })} data-testid="qa-genres" /></label>
              <label className="field"><span className="lbl">Slack-tagazonosító (a csatornában @-tal jelölöm meg; kulcs magától csak ezzel megy ki)</span>
                <input type="text" value={d.slack} disabled={!admin} placeholder="pl. U0123ABCD" onChange={(e) => set(t, { slack: e.target.value.toUpperCase() })} data-testid="qa-slack-id" />
                <span className="tiny muted">Slackben: a tesztelő profilja → ⋮ → „Tagazonosító másolása”.{admin ? '' : ' Csak Admin állíthatja.'}</span></label>
              <label className="row small" style={{ gap: 6 }}><input type="checkbox" checked={d.available} onChange={(e) => set(t, { available: e.target.checked })} data-testid="qa-available" /> Ráér új tesztre</label>
              <button className="btn small" disabled={busy} onClick={() => save(t)} data-testid="qa-tester-save">Mentés</button>
            </div>
          </details>
        );
      })}
    </div>
  );
}

/** A tesztelő saját oldalán: ráér-e új tesztre (csak ezt állíthatja). */
export function MyAvailability({ userId, available, hasProfile }: { userId: string; available: boolean; hasProfile: boolean }) {
  const [v, setV] = useState(available);
  const [msg, setMsg] = useState('');
  const change = async (on: boolean) => {
    const r = await api<{ error?: string }>('/api/qa/testers', 'PUT', { userId, available: on });
    if (r.ok) setV(on);
    setMsg(r.ok ? 'Mentve.' : r.data?.error ?? 'Nem sikerült.');
  };
  return (
    <div className="card small stack" style={{ gap: 4 }} data-testid="qa-my-avail">
      <Toggle on={v} onChange={change} label="Ráérek új tesztre" testid="qa-my-avail-toggle" />
      <div className="tiny muted">{hasProfile ? 'Ha nem érsz rá, az app nem oszt ki neked automatikusan új tesztet.' : 'A többi adatodat (eszköz, tapasztalat) az Admin vagy a Csapattag állítja be.'}{msg ? ` ${msg}` : ''}</div>
    </div>
  );
}

type KeyProposal = { id: string; assignment_id: string; game_name: string; tester_name: string; key_hint: string | null; platform: string | null; due_at: string };
type Hold = { assignmentId: string; gameName: string; testerName: string; why: string };
const leftText = (due: string) => {
  const ms = new Date(due).getTime() - Date.now();
  if (ms <= 0) return 'lejárt – a következő körben kiadom (ha minden feltétel még áll)';
  const h = Math.floor(ms / 3_600_000), m = Math.floor((ms % 3_600_000) / 60_000);
  return `még ${h} ó ${m} p`;
};

/** A fejlesztő levelében érkezett kulcs magától a kulcstárba (migráció 109) – kapcsoló, csak Admin. */
export function QaKeyImport({ admin, enabled }: { admin: boolean; enabled: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [on, setOn] = useState(enabled);
  const toggle = async (v: boolean) => {
    setBusy(true);
    const r = await api<{ error?: string; enabled?: boolean }>('/api/settings/qa-key-import', 'PUT', { enabled: v });
    setBusy(false);
    if (r.ok) { setOn(!!r.data?.enabled); router.refresh(); }
    setMsg(r.ok ? 'Mentve.' : r.data?.error ?? 'Nem sikerült.');
  };
  return (
    <div className="stack" style={{ gap: 6 }} id="kulcs-levelbol" data-testid="qa-key-import">
      <div className="section-title">Kulcs a levelekből</div>
      <div className="card small stack" style={{ gap: 6 }}>
        <Toggle on={on} disabled={!admin} busy={busy} onChange={toggle} label="A levélben kapott kulcs magától a kulcstárba" testid="qa-key-import-toggle" />
        <div className="tiny muted">Bekapcsolva: ha a fejlesztő Steam- vagy Quest-kulcsot küld egy játékhoz kötött levélben, titkosítva a kulcstárba teszem, és szólok. A régi leveleket is átnézem egyszer; ha a kulcs régebbi levélből jött, kiírom, hogy lehet, hogy már beváltották. Nem teszem be, ha a levél szerint a kulcs nem működik, vagy másik játék neve áll mellette – ilyenkor külön szólok. Mellékletben lévő kulcsot nem olvasok ki.{admin ? '' : ' Beállítani csak Admin tudja.'}</div>
        {msg && <div className="tiny" role="status" data-testid="qa-key-import-msg">{msg}</div>}
      </div>
    </div>
  );
}

/** Automatikus tesztkulcs-kiadás 12 órás javaslattal (migráció 106): kapcsoló + napi határ (csak Admin), nyitott javaslatok, várakozók oka. */
export function QaKeyRelease({ proposals, holds, admin, enabled, dailyMax }: { proposals: KeyProposal[]; holds: Hold[]; admin: boolean; enabled: boolean; dailyMax: number }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [on, setOn] = useState(enabled);
  const [max, setMax] = useState(dailyMax);
  const put = async (p: { enabled?: boolean; dailyMax?: number }) => {
    setBusy(true);
    const r = await api<{ error?: string; enabled?: boolean; dailyMax?: number }>('/api/settings/qa-auto-key', 'PUT', p);
    setBusy(false);
    if (r.ok) { setOn(!!r.data?.enabled); setMax(r.data?.dailyMax ?? max); }
    setMsg(r.ok ? 'Mentve.' : r.data?.error ?? 'Nem sikerült.');
    if (r.ok) router.refresh();
  };
  const toggle = async (v: boolean) => {
    if (!v && proposals.length && !confirm(`Kikapcsolod? A ${proposals.length} nyitott javaslat nem megy ki magától (a kulcs csatolva marad, kézzel kiadhatod).`)) return;
    await put({ enabled: v });
  };
  const act = async (p: KeyProposal, action: 'release' | 'stop') => {
    if (action === 'stop' && !confirm(`Nem adod ki a kulcsot (${p.game_name} → ${p.tester_name})? A kulcs visszakerül a kulcstárba, és ehhez a feladathoz többé nem javaslom.`)) return;
    setBusy(true);
    const r = await api<{ error?: string }>('/api/qa/key-proposals', 'POST', { action, assignmentId: p.assignment_id });
    setBusy(false);
    setMsg(r.ok ? (action === 'release' ? `${p.game_name}: kulcs kiadva ${p.tester_name} részére.` : `${p.game_name}: leállítva, a kulcs visszakerült a kulcstárba.`) : r.data?.error ?? 'Nem sikerült.');
    router.refresh();
  };
  return (
    <div className="stack" style={{ gap: 6 }} id="kulcskiadas" data-testid="qa-key-release">
      <div className="section-title">Tesztkulcs automatikus kiadása{proposals.length ? ` (${proposals.length})` : ''}</div>
      <div className="card small stack" style={{ gap: 6 }}>
        <Toggle on={on} disabled={!admin} busy={busy} onChange={toggle} label="Kulcskiadás 12 óra után magától" testid="qa-auto-key-toggle" />
        <div className="tiny muted">Bekapcsolva: a nyitott tesztfeladathoz szabad kulcsot csatolok a kulcstárból, és értesítelek. Ha 12 órán belül nem nyomod meg a „Kiadás most” vagy a „Ne add ki” gombot, a kulcsot kiadom a tesztelőnek (a teljes kulcsot csak ő látja; Slackben a privát gombbal kéri le). Csak profillal és Slack-azonosítóval rendelkező tesztelőnek; lejárt kulcsot soha. A „Háttérfolyamatok” vészleállítás ezt is megállítja.{admin ? '' : ' Beállítani csak Admin tudja.'}</div>
        <label className="row small" style={{ gap: 6 }}>Naponta legfeljebb
          <input type="number" min={1} max={50} value={max} disabled={!admin || busy} style={{ width: 70 }} onChange={(e) => setMax(Math.max(1, Math.min(50, Number(e.target.value) || 1)))} data-testid="qa-auto-key-max" />
          kulcs megy ki magától
          {admin && max !== dailyMax && <button className="btn small" disabled={busy} onClick={() => put({ dailyMax: max })} data-testid="qa-auto-key-max-save">Mentés</button>}</label>
      </div>
      {msg && <div className="card small" role="status" data-testid="qa-key-msg">{msg}</div>}
      {proposals.map((p) => (
        <div key={p.id} className="card small stack" style={{ gap: 6 }} data-testid="qa-key-proposal">
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            <b style={{ flex: 1 }}>{p.game_name} → {p.tester_name}</b>
            <span className="badge b-warn" data-testid="qa-key-left" suppressHydrationWarning>{leftText(p.due_at)}</span>
          </div>
          <div className="tiny muted">Kulcs: {p.key_hint ?? '–'}{p.platform ? ` · ${p.platform}` : ''}. Ha nem döntesz, magától kiadom.</div>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            {admin && <button className="btn primary small" disabled={busy} onClick={() => act(p, 'release')} data-testid="qa-key-release-now">Kiadás most</button>}
            <button className="btn ghost small" disabled={busy} onClick={() => act(p, 'stop')} data-testid="qa-key-stop">Ne add ki</button>
            <a className="btn ghost small" href={`/teszteles/${p.assignment_id}`}>Feladat</a>
          </div>
        </div>
      ))}
      {holds.length > 0 && (
        <div className="card small stack" style={{ gap: 4 }} data-testid="qa-key-holds">
          <b className="small">Nem adom ki magától ({holds.length})</b>
          {holds.map((h) => <div key={h.assignmentId} className="tiny" data-testid="qa-key-hold"><a href={`/teszteles/${h.assignmentId}`}>{h.gameName} → {h.testerName}</a>: {h.why}</div>)}
        </div>
      )}
    </div>
  );
}
