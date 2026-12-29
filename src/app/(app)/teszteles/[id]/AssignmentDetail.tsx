'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { api } from '@/components/api';
import { Toggle } from '@/components/Toggle';
import { looksLikePromo, PROMO_HINT } from '@/lib/qa-code-hint';
import { SCALE, STORY } from '@/lib/qa-dims';
import { dropForm, keepForm, keptForm, patchOf, restorable, type QaForm } from '@/lib/qa-draft-util';
import type { AssignmentView } from '@/lib/qa';
import type { QaDecisionView } from '@/lib/qa-decision';
import { OUTBOX_KIND, OUTBOX_STATUS, RESENDABLE } from '@/lib/slack/labels';

const STATUS: Record<string, string> = { assigned: 'Kiosztva', in_progress: 'Folyamatban', submitted: 'Beküldve – átnézésre vár', reviewed: 'Átnézve', retest_required: 'Újrateszt kell', cancelled: 'Visszavonva' };
const KEY: Record<string, string> = { nincs: 'Ehhez a feladathoz nincs kulcs csatolva.', jovahagyasra_var: 'A kulcs csatolva, a kiadás jóváhagyásra vár.', elerheto: 'A kulcs elérhető.', bevaltva: 'A kulcsot beváltottad.', visszavonva: 'A kulcsot visszavonták.' };
const PLAT: Record<string, string> = { steam: 'Steam', meta_quest: 'Meta Quest', psvr2: 'PS VR2', egyeb: 'Egyéb' };
const day = (s: string | null) => (s ? new Intl.DateTimeFormat('hu-HU', { timeZone: 'Europe/Budapest', year: 'numeric', month: 'short', day: 'numeric' }).format(new Date(s.length === 10 ? s + 'T12:00:00Z' : s)) : '—');
const when = (s: string) => new Intl.DateTimeFormat('hu-HU', { timeZone: 'Europe/Budapest', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(s));
const hm = (s: string) => new Intl.DateTimeFormat('hu-HU', { timeZone: 'Europe/Budapest', hour: '2-digit', minute: '2-digit' }).format(new Date(s));
const LABEL: Record<string, string> = { playtimeMin: 'Játékidő (egész perc)', device: 'Eszköz (túl hosszú)', build: 'Tesztelt build (túl hosszú)', strengths: 'Erősségek (túl hosszú)', weaknesses: 'Gyengeségek (túl hosszú)', bugs: 'Hibák (túl hosszú)', suggestions: 'Javaslatok (túl hosszú)', overall: 'Összbenyomás (túl hosszú)' };
type Dim = { key: string; label: string };

const LETTER: Record<string, string> = { keszul: 'A Claude most írja a levelet a fejlesztőnek. Szólok, ha kész.', kesz: 'Kész a levél: nézd át, és küldd el. Magától nem megy ki.', elkuldve: '✓ A levél kiment a fejlesztőnek.', hiba: 'A levél nem készült el. Írd meg a levelezésnél, vagy kérd újra a „Mit változtassak?” mezőben.', nincs_meg: 'A levelet nem küldtük el (a tervezet már nincs meg).' };

export function AssignmentDetail({ v, dims, today, freeKeys, decision = null, canDecide = false }: { decision?: QaDecisionView | null; canDecide?: boolean; v: AssignmentView; dims: Dim[]; today: string; freeKeys: { id: string; label: string }[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [key, setKey] = useState<{ keyId: string; key: string; platform: string; expired: boolean; forGame: string | null } | null>(null);
  const [errs, setErrs] = useState<{ key: string; text: string }[]>([]);
  const top = useRef<HTMLDivElement>(null);
  // a visszaigazolás a frissített oldalon jelenik meg – csak akkor görgetünk oda, amikor már ott van
  const [sent, setSent] = useState(false);
  useEffect(() => { if (sent && v.status === 'submitted') top.current?.scrollIntoView({ block: 'start' }); }, [sent, v.status]);
  const [pick, setPick] = useState('');
  const [due, setDueVal] = useState(v.dueOn);
  const [note, setNote] = useState('');
  const [decErr, setDecErr] = useState('');
  const dr = (v.draft ?? {}) as Record<string, unknown>;
  const [f, setF] = useState<Record<string, string | boolean>>(() => {
    const mem = keptForm(v.id, v.draft); if (mem) return mem;
    const base: Record<string, string | boolean> = { device: v.platform, playtimeMin: '', build: v.build, testedOn: today, strengths: '', weaknesses: '', bugs: '', suggestions: '', overall: '', critical: false, confirmed: false };
    for (const [k, x] of Object.entries(dr)) if (k === 'confirmed') continue; else if (typeof x === 'boolean') base[k] = x; else if (x !== null && x !== undefined && x !== '') base[k] = String(x);   // mentett piszkozat (appból vagy Slackből)
    return base;
  });
  const scored: Dim[] = v.hasStory ? [...dims, STORY] : dims;
  const open = v.status === 'assigned' || v.status === 'in_progress';
  const post = async (b: object, ok: string) => {
    setBusy(true);
    const r = await api<{ error?: string }>(`/api/qa/${v.id}`, 'POST', b);
    setBusy(false);
    setMsg(r.ok ? ok : r.data?.error ?? 'Nem sikerült.');
    if (r.ok) router.refresh();
    return r.ok;
  };
  const reveal = async () => {
    setBusy(true);
    const r = await api<{ error?: string; keyId?: string; key?: string; platform?: string; expired?: boolean; forGame?: string | null }>(`/api/qa/${v.id}`, 'POST', { action: 'reveal' });
    setBusy(false);
    if (r.ok && r.data?.key) setKey({ keyId: r.data.keyId ?? '', key: r.data.key, platform: r.data.platform ?? '', expired: !!r.data.expired, forGame: r.data.forGame ?? null }); else setMsg(r.data?.error ?? 'Nem sikerült.');
  };
  const broken = async () => {
    const keyId = key?.keyId || v.keyId;
    if (!keyId || !confirm('Nem működik a kulcs? Ha begépelted, előbb próbáld bemásolni. Ha így sem jó, félretesszük, és szerzünk másikat.')) return;
    setBusy(true);
    const r = await api<{ error?: string; text?: string }>(`/api/qa/${v.id}`, 'POST', { action: 'key_broken', keyId });
    setBusy(false);
    setMsg(r.ok ? r.data?.text ?? 'Rögzítve.' : r.data?.error ?? 'Nem sikerült.');
    if (r.ok) { setKey(null); router.refresh(); }
  };
  const submit = async () => {
    // ami hiányzik, azt itt, a gomb mellett írjuk ki (2026-12-27: az oldal tetején megjelenő hibát a tesztelő nem látta, kétszer hiába küldte be)
    const str = (k: string) => String(f[k] ?? '').trim();
    const minutes = Number(f.playtimeMin);
    const bad = [
      ...scored.filter((d) => str(d.key) === '').map((d) => ({ key: d.key, text: `${d.label}: válassz pontot` })),
      ...(f.critical && !str('bugs') ? [{ key: 'bugs', text: 'Hibák: kritikus problémánál írd le, mi történt' }] : []),
      ...(!str('overall') ? [{ key: 'overall', text: 'Összbenyomás: írj legalább egy mondatot' }] : []),
      ...(!str('device') ? [{ key: 'device', text: 'Eszköz: min játszottál' }] : []),
      ...(!Number.isInteger(minutes) || minutes < 1 || minutes > 10000 ? [{ key: 'playtime', text: 'Játékidő: egész perc, legalább 1' }] : []),
      ...(!str('build') ? [{ key: 'build', text: 'Tesztelt build: ha nem tudod, írd be: nem ismert' }] : []),
      ...(!str('testedOn') || str('testedOn') > today ? [{ key: 'date', text: 'Teszt dátuma: a mai vagy korábbi nap' }] : []),
      ...(!f.confirmed ? [{ key: 'confirmed', text: 'Jelöld be, hogy ténylegesen játszottál' }] : []),
    ];
    setErrs(bad);
    if (bad.length) return;
    if (!confirm('Beküldöd az értékelést? Beküldés után nem módosítható.')) return;
    const report: Record<string, unknown> = { ...f, playtimeMin: minutes };
    for (const d of scored) report[d.key] = Number(f[d.key]);
    if (!v.hasStory) delete report[STORY.key];
    setBusy(true); stopSave.current = true;
    const r = await api<{ error?: string }>(`/api/qa/${v.id}`, 'POST', { action: 'submit', report }).catch(() => null);
    setBusy(false);
    if (r?.ok) { dropForm(v.id); pend.current = {}; store(); } else { stopSave.current = false; plan(); }
    if (!r?.ok) { setErrs([{ key: 'submit', text: r?.data?.error ?? 'Nem sikerült elküldeni – nézd meg az internetet, és próbáld újra. Amit beírtál, megmaradt.' }]); return; }
    setMsg(''); setSent(true);
    router.refresh();
  };
  const jump = (k: string) => { const el = document.querySelector<HTMLElement>(`[data-testid="qa-f-${k}"]`); el?.scrollIntoView({ block: 'center' }); el?.focus({ preventScroll: true }); };
  const isBad = (k: string) => errs.some((e) => e.key === k) || undefined;
  // Magától ment (Dani 2026-12-28): gépelés után röviddel, és amikor elhagyja az oldalt / leteszi a telefont. Csak az átírt mezők mennek.
  // Ami még nincs visszaigazolva, a telefonon is megmarad (localStorage), és a következő megnyitáskor magától mentődik.
  const LS = `qa-draft-${v.id}-${v.testerId}`;
  const pend = useRef<QaForm>({}), latest = useRef(f), running = useRef(false), failed = useRef(false), stopSave = useRef(false), timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [auto, setAuto] = useState<'' | 'ment' | 'kesz' | 'hiba'>('');
  const [autoText, setAutoText] = useState('');
  const store = () => { try { if (Object.keys(pend.current).length) localStorage.setItem(LS, JSON.stringify({ t: new Date().toISOString(), f: pend.current })); else localStorage.removeItem(LS); } catch { /* privát mód: a szerverre mentés ettől még megy */ } };
  const autosave = async (leaving = false) => {
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    if (stopSave.current || (running.current && !leaving) || !Object.keys(pend.current).length) return;
    const batch = { ...pend.current };
    const { set: put, clear, bad } = patchOf(batch);
    const badText = bad.length ? `Ez még nincs mentve, javítsd: ${bad.map((k) => LABEL[k] ?? k).join(', ')}.` : '';
    if (!Object.keys(put).length && !clear.length) { failed.current = true; setAuto('hiba'); setAutoText(badText); return; }
    running.current = true; setAuto('ment');
    const r = await fetch(`/api/qa/${v.id}`, { method: 'POST', credentials: 'same-origin', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'draft_fields', set: put, clear }) }).catch(() => null);
    const data = (await r?.json().catch(() => null)) as { ok?: boolean; error?: string; savedAt?: string } | null | undefined;
    running.current = false;
    if (r?.ok && data?.savedAt) {
      for (const k of Object.keys(batch)) if (!bad.includes(k) && pend.current[k] === batch[k]) delete pend.current[k];
      store(); failed.current = bad.length > 0;
      setAuto(bad.length ? 'hiba' : 'kesz'); setAutoText(badText || `✓ Mentve ${hm(data.savedAt)}`);
      if (Object.keys(pend.current).some((k) => !bad.includes(k))) plan();
      return;
    }
    if (stopSave.current) return;
    failed.current = true; setAuto('hiba');
    const final = !!r && r.status < 500 && r.status !== 429;
    setAutoText(final && data?.error ? `Nincs mentve: ${data.error}` : 'Nincs mentve – nem értem el a szervert. Amit beírtál, a telefonon megmaradt, magától újrapróbálom.');
    if (!final) plan(8000);
  };
  const autosaveRef = useRef(autosave);
  useEffect(() => { autosaveRef.current = autosave; });
  const plan = (ms = 1200) => { if (timer.current) clearTimeout(timer.current); if (!stopSave.current) timer.current = setTimeout(() => { void autosaveRef.current(); }, ms); };
  const change = (k: string, x: string | boolean) => {
    const next = { ...latest.current, [k]: x };
    latest.current = next; setF(next); keepForm(v.id, next, v.draft);
    if (k !== 'confirmed') { pend.current[k] = x; store(); plan(); }   // a „ténylegesen játszottam” jelölés soha nem mentődik
  };
  const editing = v.mine && open;
  useEffect(() => {
    if (!editing) { try { localStorage.removeItem(LS); } catch { /* nincs tár */ } return; }
    try {
      const l = JSON.parse(localStorage.getItem(LS) ?? 'null') as { t: string; f: QaForm } | null;
      const back = l ? restorable(l, v.draftAt ?? {}) : {};
      if (Object.keys(back).length) { pend.current = { ...back, ...pend.current }; latest.current = { ...latest.current, ...back }; setF(latest.current); setAuto('ment'); plan(200); }
      else localStorage.removeItem(LS);
    } catch { /* sérült vagy nem elérhető tár */ }
    const leave = () => { if (document.visibilityState === 'hidden') void autosaveRef.current(true); };
    const hide = () => { void autosaveRef.current(true); };
    const ask = (e: BeforeUnloadEvent) => { if (failed.current && !stopSave.current) e.preventDefault(); };
    document.addEventListener('visibilitychange', leave); window.addEventListener('pagehide', hide); window.addEventListener('beforeunload', ask);
    return () => { document.removeEventListener('visibilitychange', leave); window.removeEventListener('pagehide', hide); window.removeEventListener('beforeunload', ask); void autosaveRef.current(true); };
    // csak megnyitáskor
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing]);
  const resend = async (id: string) => {
    setBusy(true); const r = await api<{ error?: string }>('/api/settings/slack', 'POST', { action: 'retry', id }); setBusy(false);
    setMsg(r.ok ? 'Újra sorba téve.' : r.data?.error ?? 'Nem sikerült.'); if (r.ok) router.refresh();
  };
  const set = (k: string) => (e: { target: { value: string } }) => change(k, e.target.value);
  const tq = (v.thread?.quotes ?? {}) as Record<string, string>;
  const fromSlack = (k: string) => (tq[k] ? <span className="tiny muted" style={{ display: 'block', overflowWrap: 'anywhere' }} data-testid={`qa-q-${k}`}>Slack: „{tq[k].length > 120 ? tq[k].slice(0, 119) + '…' : tq[k]}”</span> : null);
  const given = dims.filter((d) => String(f[d.key] ?? '') !== '');
  const liveScore = given.length === dims.length ? Math.round((dims.reduce((a, d) => a + Number(f[d.key]), 0) / dims.length) * 10) : null;   // ugyanaz a képlet, mint a qaScore
  const area = (k: string, label: string, hint = '') => (
    <label className="field"><span className="lbl">{label}{hint && <span className="tiny muted"> – {hint}</span>}</span>
      <textarea style={{ minHeight: 70 }} value={String(f[k] ?? '')} onChange={set(k)} data-testid={`qa-f-${k}`} aria-invalid={isBad(k)} />{tq[k] && <span className="tiny muted">Slackből beolvasva</span>}</label>
  );
  const r = v.report;
  // render-függvény, nem külön komponens: így a megjegyzés írás közben nem veszti el a fókuszt
  const decideBox = () => {
    const crit = !!r?.critical;
    const go = async (choice: string, q: string) => {
      if (!confirm(q)) return;
      setBusy(true);
      const x = await api<{ error?: string; text?: string; run?: string | null }>(`/api/qa/${v.id}`, 'POST', choice === 'tovabb' ? { action: 'tovabb', note } : { action: 'decide', choice, note }).catch(() => null);
      setBusy(false);
      if (!x?.ok) { setDecErr(x?.data?.error ?? 'Nem sikerült – próbáld újra.'); return; }
      setDecErr('');
      if (choice === 'ujrateszt') { router.push(`/teszteles?game=${v.gameId}&retest=${v.id}&tester=${v.testerId}`); return; }
      setMsg([x.data?.text, x.data?.run].filter(Boolean).join(' '));
      router.refresh();
    };
    const opt = (choice: string, label: string, what: string, q: string, o: { primary?: boolean; off?: string } = {}) => (
      <div className="stack" style={{ gap: 3 }}>
        <button className={`btn ${o.primary ? 'primary' : ''}`} disabled={busy || !!o.off} onClick={() => go(choice, q)} data-testid={`qa-decide-${choice}`}>{label}</button>
        <div className="tiny muted">{o.off ?? what}</div>
      </div>
    );
    return (
      <div className="card stack" style={{ gap: 12 }} data-testid="qa-review">
        <div><b>Mi legyen a fejlesztővel?</b><div className="tiny muted">A levelet a Claude írja a tesztelő szövegéből. Te nézed át, és csak akkor megy ki, ha elküldöd.</div></div>
        <label className="field"><span className="lbl">Megjegyzés a levélhez (nem kötelező)</span><textarea style={{ minHeight: 60 }} maxLength={1000} value={note} placeholder="pl. a hangokat ne említsd" onChange={(e) => setNote(e.target.value)} data-testid="qa-review-text" /></label>
        {opt('javitas', 'Javítást kérünk', 'Köszönjük, ezeket a hibákat találtuk, kérünk javított buildet. Utána újrateszt.', 'Levelet kérsz a fejlesztőnek a hibákról, és javított buildet kérünk? A levél még nem megy ki.', { primary: crit })}
        {opt('nem_folytatjuk', 'Nem folytatjuk', 'Köszönjük, ezeket találtuk, ezért most nem folytatjuk. A játék „Nem kell” lesz.', 'Nem folytatjuk ezt a játékot? A döntés „Nem kell” lesz. A levél még nem megy ki.', { off: v.admin ? undefined : 'Ezt csak Admin döntheti el.' })}
        {v.admin ? opt('tovabb', 'Továbbvisszük', '„Kell” döntés, és felkerül az Asztalra. Utána jön az átfogó elemzés, és csak azután az időpont-egyeztetés.', 'Továbbvisszük ezt a játékot? „Kell” döntés, és felkerül az Asztalra. A levél még nem megy ki.', { primary: !crit, off: crit ? 'Kritikus hibánál nem választható.' : undefined })
          : opt('folytatjuk', 'Folytatjuk', 'Köszönjük, tetszett, és javaslunk egy következő lépést.', 'Folytatjuk ezt a játékot? A levél még nem megy ki.', { primary: !crit, off: crit ? 'Kritikus hibánál nem választható.' : undefined })}
        {v.status === 'submitted' && opt('ujrateszt', 'Újrateszt, levél nélkül', 'Csak a tesztelő kap új feladatot.', 'Újratesztet kérsz? A fejlesztőnek nem megy levél.')}
        {decErr && <div className="alert bad small" role="alert" data-testid="qa-decide-error">{decErr}</div>}
        {v.status === 'submitted' && <details data-testid="qa-close-only"><summary className="tiny">Lezárom levél és döntés nélkül</summary>
          <div className="stack" style={{ gap: 6, marginTop: 6 }}>
            {crit && <div className="tiny muted">Kritikus hibánál írj fent legalább 10 karakteres megjegyzést.</div>}
            <button className="btn small" disabled={busy} onClick={() => post({ action: 'review', outcome: 'reviewed', note }, 'Átnézve.').then((ok) => { if (!ok) setDecErr('Nem sikerült – kritikus hibánál a megjegyzés kötelező.'); })} data-testid="qa-review-ok">Átnéztem, lezárom</button>
          </div></details>}
      </div>
    );
  };
  return (
    <div className="stack" data-testid="qa-detail">
      <div ref={top} style={{ scrollMarginTop: 90 }} hidden={!msg && !(v.mine && r)}>
        {msg && <div className="card small" role="status" data-testid="qa-msg">{msg}</div>}
        {v.mine && r && v.status === 'submitted' && <div className="alert ok" role="status" data-testid="qa-sent"><b>✓ Beküldve, megkaptuk{v.submittedAt ? ` (${when(String(v.submittedAt))})` : ''}.</b> Most a csapat nézi át, neked ezzel nincs több teendőd.</div>}
      </div>
      <div className="card stack" style={{ gap: 6 }}>
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <span className="badge b-info" data-testid="qa-status">{STATUS[v.status]}</span>
          {v.overdue && <span className="badge b-bad">Lejárt</span>}
          {v.retestOf && <span className="badge">Újrateszt</span>}
        </div>
        <div className="small">Határidő: <b>{day(v.dueOn)}</b>{v.manager ? <> · Tesztelő: <b>{v.testerName}</b></> : null}{v.manager && v.assignedBy ? <span className="tiny muted"> · kiosztotta: {v.assignedBy}</span> : null}</div>
        {(v.platform || v.build) && <div className="small">{v.platform && <>Platform / eszköz: <b>{v.platform}</b></>}{v.platform && v.build ? ' · ' : ''}{v.build && <>Build: <b>{v.build}</b></>}</div>}
        {v.buildUrl && <div className="small">Link: <a className="lnk" href={v.buildUrl} target="_blank" rel="noopener noreferrer nofollow" data-testid="qa-build-link">{v.buildUrl}</a></div>}
        <div className="tiny muted">Buildet csak ebből a megbízható forrásból tölts le; levélmellékletet ne futtass.</div>
        {v.brief && <div className="small" style={{ whiteSpace: 'pre-wrap' }} data-testid="qa-brief"><b>Mire figyelj:</b> {v.brief}</div>}
        {v.reviewNote && <div className="alert info small" data-testid="qa-review-note">Átnéző megjegyzése: {v.reviewNote}</div>}
        {v.slackPermalink && <a className="lnk small" href={v.slackPermalink} target="_blank" rel="noopener noreferrer" data-testid="qa-slack-link">Slack-szál megnyitása ›</a>}
      </div>

      {/* Kulcs: a tesztelőnek */}
      {v.mine && (
        <>
          <div className="section-title">Tesztkulcs</div>
          <div className="card stack small" style={{ gap: 6 }} data-testid="qa-key">
            {v.keyProblem && v.keyState === 'nincs' && <div className="alert info small" data-testid="qa-key-problem">Jelezted, hogy a kulcs nem működik ({day(String(v.keyProblem.at))}). Másikat szerzünk, és szólunk, amint megvan – addig a határidő miatt ne aggódj.</div>}
            <div>{KEY[v.keyState]}{v.keyPlatform ? ` (${PLAT[v.keyPlatform] ?? v.keyPlatform}${v.keyExpiresOn ? `, lejár: ${day(v.keyExpiresOn)}` : ''})` : ''}</div>
            {open && (v.keyState === 'elerheto' || v.keyState === 'bevaltva') && !key && <button className="btn" disabled={busy} onClick={reveal} data-testid="qa-key-reveal">Kulcs megjelenítése</button>}
            {key && <>
              <code style={{ fontSize: 18, userSelect: 'all', overflowWrap: 'anywhere' }} data-testid="qa-key-value">{key.key}</code>
              {key.forGame && <div data-testid="qa-key-game">Ehhez a játékhoz szól: <b>{key.forGame}</b></div>}
              {looksLikePromo(key.key, key.platform) && <div className="alert info small" data-testid="qa-key-promo">{PROMO_HINT}</div>}
              {key.expired && <div className="alert warn small">A kulcs lejárati dátuma elmúlt – ha nem működik, szólj az adminnak.</div>}
              <div className="tiny muted">Ne oszd meg senkivel, ne másold be csetbe vagy e-mailbe. Kizárólag neked adtuk ki.</div>
              {v.keyState === 'elerheto' && <button className="btn small" disabled={busy} onClick={() => post({ action: 'redeemed' }, 'Rögzítve: beváltottad.')} data-testid="qa-key-redeemed">Beváltottam</button>}
            </>}
            {open && (v.keyState === 'elerheto' || v.keyState === 'bevaltva') && (key?.keyId || (v.keySeen && v.keyId)) && <button className="btn ghost small" disabled={busy} onClick={broken} data-testid="qa-key-broken">Nem működik a kulcs</button>}
          </div>
        </>
      )}

      {/* Értékelő űrlap: a tesztelőnek, nyitott feladatnál */}
      {v.mine && open && !r && (
        <>
          <div className="section-title">Értékelés</div>
          <div className="card stack" style={{ gap: 8 }} data-testid="qa-form">
            {v.status === 'assigned' && <button className="btn small" disabled={busy} onClick={() => post({ action: 'start' }, 'Jelölve: elkezdted.')} data-testid="qa-start">Elkezdtem a tesztet</button>}
            {v.thread && Object.keys(tq).length > 0 && <div className="alert info small" data-testid="qa-thread-filled">A Slackben írt válaszaidat beírtuk. Ellenőrizd, javítsd, ha kell, és küldd be – addig nem végleges.{v.thread.missing.length > 0 && <> Még hiányzik: <b>{v.thread.missing.join(', ')}</b>.</>}</div>}
            <div className="tiny muted">Minden pont kötelező, egész szám 0-tól 10-ig ({SCALE}).</div>
            {scored.map((d) => (
              <label key={d.key} className="row small" style={{ gap: 8 }}>
                <span style={{ flex: 1, minWidth: 0 }}>{d.label}{fromSlack(d.key)}</span>
                <select style={{ width: 90 }} value={String(f[d.key] ?? '')} onChange={set(d.key)} data-testid={`qa-f-${d.key}`} aria-label={d.label} aria-invalid={isBad(d.key)}>
                  <option value="">–</option>{Array.from({ length: 11 }, (_, n) => <option key={n} value={n}>{n}</option>)}
                </select>
              </label>
            ))}
            <div className="small" data-testid="qa-live-score">{liveScore !== null ? <>Tesztpont most: <b>{liveScore}/100</b> <span className="tiny muted">(a 7 pont átlaga × 10)</span></> : <span className="muted">Tesztpont: még {dims.length - given.length} pont hiányzik.</span>}</div>
            {area('strengths', 'Erősségek')}
            {area('weaknesses', 'Gyengeségek')}
            {area('bugs', 'Hibák', 'lépésről lépésre, hogyan lehet előidézni')}
            {area('suggestions', 'Javaslatok')}
            {area('overall', 'Összbenyomás (kötelező)')}
            <div className="row" style={{ gap: 6 }}>
              <label className="field" style={{ flex: 2 }}><span className="lbl">Eszköz</span><input type="text" value={String(f.device)} placeholder="pl. Quest 3" onChange={set('device')} data-testid="qa-f-device" aria-invalid={isBad('device')} /></label>
              <label className="field" style={{ flex: 1 }}><span className="lbl">Játékidő (perc)</span><input type="number" min={1} value={String(f.playtimeMin)} onChange={set('playtimeMin')} data-testid="qa-f-playtime" aria-invalid={isBad('playtime')} /></label>
            </div>
            <div className="row" style={{ gap: 6 }}>
              <label className="field" style={{ flex: 1 }}><span className="lbl">Tesztelt build</span><input type="text" value={String(f.build)} onChange={set('build')} data-testid="qa-f-build" aria-invalid={isBad('build')} /></label>
              <label className="field" style={{ flex: 1 }}><span className="lbl">Teszt dátuma</span><input type="date" max={today} value={String(f.testedOn)} onChange={set('testedOn')} data-testid="qa-f-date" aria-invalid={isBad('date')} /></label>
            </div>
            <label className="small" style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}><input type="checkbox" style={{ marginTop: 3, flex: 'none' }} checked={!!f.critical} onChange={(e) => change('critical', e.target.checked)} data-testid="qa-f-critical" /><span>Kritikus probléma (összeomlás, játszhatatlan, rosszullét / komfortprobléma)</span></label>
            <label className="small" style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}><input type="checkbox" style={{ marginTop: 3, flex: 'none' }} checked={!!f.confirmed} onChange={(e) => change('confirmed', e.target.checked)} data-testid="qa-f-confirmed" /><span>Megerősítem, hogy ténylegesen játszottam a játékkal.</span></label>
            {v.draftSaved && <div className="tiny muted" data-testid="qa-draft-loaded">A mentett piszkozatodat betöltöttük.</div>}
            <div className={auto === 'hiba' ? 'small' : 'tiny muted'} style={auto === 'hiba' ? { color: 'var(--bad)', fontWeight: 600 } : undefined} role="status" data-testid="qa-autosave" data-state={auto}>
{auto === 'ment' ? 'Mentés…' : autoText || 'Amit beírsz, magától mentődik.'}
            </div>
            {errs.length > 0 && <div className="alert bad small" role="alert" data-testid="qa-submit-errors"><b>Még nem ment el.</b> {errs[0].key === 'submit' ? errs[0].text : <>Ez hiányzik (koppints rá):{errs.map((e) => <button key={e.key} type="button" className="errline" onClick={() => jump(e.key)}>{e.text} ›</button>)}</>}</div>}
            <button className="btn primary" disabled={busy} onClick={submit} data-testid="qa-submit">{busy ? 'Küldés…' : 'Értékelés beküldése'}</button>
          </div>
        </>
      )}

      {/* Beküldött értékelés (változatlanul) */}
      {r && (
        <>
          <div className="section-title">Beküldött értékelés</div>
          <div className="card stack small" style={{ gap: 6 }} data-testid="qa-report">
            <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
              <b style={{ fontSize: 20 }} data-testid="qa-report-score">{r.score}<span className="tiny muted">/100</span></b>
              <span className="tiny muted">Tesztpont: a 7 pont átlaga × 10</span>
              {r.critical && <span className="badge b-bad" data-testid="qa-report-critical">Kritikus probléma</span>}
            </div>
            {dims.map((d) => <div key={d.key} className="row" style={{ gap: 6 }} data-testid="qa-report-dim"><span style={{ flex: 1 }}>{d.label}</span><b>{(r as unknown as Record<string, number>)[d.key]}</b></div>)}
            {r.s_story !== null && <div className="row" style={{ gap: 6 }} data-testid="qa-report-story"><span style={{ flex: 1 }}>{STORY.label} <span className="tiny muted">(külön, a tesztpontba nem számít)</span></span><b>{r.s_story}</b></div>}
            {([['strengths', 'Erősségek'], ['weaknesses', 'Gyengeségek'], ['bugs', 'Hibák'], ['suggestions', 'Javaslatok'], ['overall', 'Összbenyomás']] as const).map(([k, l]) =>
              r[k] ? <div key={k} style={{ whiteSpace: 'pre-wrap' }}><b>{l}:</b> {r[k]}</div> : null)}
            <div className="tiny muted">{r.tester_name} · {r.device} · {r.playtime_min} perc · build: {r.build} · teszt: {day(r.tested_on)} · a tesztelő megerősítette, hogy játszott. Az eredeti értékelés nem módosítható.</div>
          </div>
        </>
      )}

      {/* A Slack-threadbe írt vélemények (adatként; a kijelölt tesztelőé külön jelölve) */}
      {v.notes.length > 0 && (
        <>
          <div className="section-title">Vélemények a Slack-threadből</div>
          <div className="card stack small" style={{ gap: 6 }} data-testid="qa-notes">
            {v.notes.map((n) => (
              <div key={n.id} data-testid="qa-note" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
                <b>{n.name ?? 'Ismeretlen Slack-felhasználó'}</b> <span className={`badge ${n.is_tester ? 'b-info' : ''}`}>{n.is_tester ? 'kijelölt tesztelő' : 'kiegészítő vélemény'}</span>{n.edited_at ? <span className="tiny muted"> (szerkesztve)</span> : null}
                <div>{n.text}</div>
              </div>
            ))}
            {v.manager && !v.mine && v.thread && open && <div data-testid="qa-thread-progress">Beolvasva az űrlapba: <b>{v.thread.dims}/7 pont</b>. {v.thread.complete ? 'Minden megvan, a tesztelő ellenőrzésére és beküldésére vár.' : `Hiányzik: ${v.thread.missing.join(', ')}.`}</div>}
            <div className="tiny muted">A sorszámozott válaszokat beírjuk az űrlapba. Végleges értékelés csak akkor lesz, ha a tesztelő ellenőrizte és beküldte.</div>
          </div>
        </>
      )}

      {/* A teszt után: mi legyen a fejlesztővel? (Dani 2026-12-28) – Admin / Csapattag */}
      {v.manager && decision && (
        <div className="card stack" style={{ gap: 6 }} data-testid="qa-decision" data-letter={decision.letter}>
          <div><b>Döntés: {decision.label}</b> <span className="tiny muted">{decision.by ? `${decision.by} · ` : ''}{when(String(decision.at))}</span></div>
          {decision.note && <div className="small" style={{ whiteSpace: 'pre-wrap' }}>Megjegyzés: {decision.note}</div>}
          {decision.letter !== 'nincs' && <div className="small">{LETTER[decision.letter]}</div>}
          {decision.threadId && decision.letter !== 'nincs' && <Link className={`btn small ${decision.letter === 'kesz' ? 'primary' : ''}`} href={`/levelek/${decision.threadId}#valasz`} data-testid="qa-decision-letter">{decision.letter === 'kesz' ? 'Levél átnézése és küldése' : 'Levelezés megnyitása'} ›</Link>}
        </div>
      )}
      {v.manager && canDecide && !decision && (v.status === 'submitted' ? decideBox() : <details data-testid="qa-decide-more"><summary className="small">Írjunk a fejlesztőnek a teszt eredményéről?</summary><div style={{ marginTop: 6 }}>{decideBox()}</div></details>)}
      {v.manager && (v.status === 'retest_required' || v.status === 'reviewed') && (
        <Link className="btn" href={`/teszteles?game=${v.gameId}&retest=${v.id}&tester=${v.testerId}`} data-testid="qa-retest-new">Újrateszt kiosztása</Link>
      )}

      {/* Kulcs csatolása: Admin, Csapattag; kiadásának jóváhagyása: csak Admin */}
      {v.manager && open && (
        <>
          <div className="section-title">Kulcs</div>
          <div className="card stack small" style={{ gap: 6 }} data-testid="qa-admin-key">
            {v.keyProblem && <div className="alert warn small stack" style={{ gap: 6 }} data-testid="qa-admin-key-problem">
              <div><b>{v.testerName} jelezte: nem működik a kulcs</b> ({day(String(v.keyProblem.at))}). A hibás kulcsot félretettük.</div>
              {v.keyProblem.threadId ? <Link className="btn small" href={`/levelek/${v.keyProblem.threadId}`} data-testid="qa-key-letter-link">Az új kulcsot kérő levél ›</Link>
                : v.keyProblem.letter ? <details><summary>Levél a fejlesztőnek (másolható)</summary><div style={{ whiteSpace: 'pre-wrap', userSelect: 'all' }} data-testid="qa-key-letter">{v.keyProblem.letter}</div></details> : null}
            </div>}
            <div>{KEY[v.keyState].replace('beváltottad', 'a tesztelő beváltotta')}{v.keyHint ? ` Kulcs: ${v.keyHint}.` : ''}{v.keyRevealed ? ` Megnézve: ${v.keyRevealed}×.` : ''}</div>
            {v.keyState === 'nincs' || v.keyState === 'jovahagyasra_var' ? (
              <div className="row" style={{ gap: 6 }}>
                <select value={pick} onChange={(e) => setPick(e.target.value)} data-testid="qa-attach-select"><option value="">{freeKeys.length ? '– szabad kulcs –' : 'nincs szabad kulcs ehhez a játékhoz'}</option>{freeKeys.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}</select>
                <button className="btn small" disabled={busy || !pick} onClick={() => post({ action: 'attach_key', keyId: pick }, v.admin ? 'Kulcs csatolva – most hagyd jóvá a kiadását.' : 'Kulcs csatolva – az Admin hagyja jóvá a kiadását.')} data-testid="qa-attach">Csatolás</button>
              </div>
            ) : null}
            {v.keyState === 'jovahagyasra_var' && !v.admin && <div className="tiny muted" data-testid="qa-await-admin">A kiadást az Admin hagyja jóvá.</div>}
            {v.keyState === 'jovahagyasra_var' && v.admin && (
              <button className="btn primary" disabled={busy} onClick={() => confirm(`Jóváhagyod, hogy ${v.testerName} megkapja a kulcsot?`) && post({ action: 'approve_key' }, 'Jóváhagyva – a tesztelő értesítést kapott, és most már látja a kulcsot.' + (v.slack?.inUse ? ' A feladat a Slack-csatornába is sorba került.' : ''))} data-testid="qa-approve-key">Kulcs kiadásának jóváhagyása</button>
            )}
            <div className="tiny muted">A tesztelő csak a jóváhagyás után látja a kulcsot.{v.slack?.inUse ? ' A jóváhagyás után a Slack-üzenetben is megjelenik a „Kulcs / build lekérése” gomb (a kulcsot csak ő látja).' : ''}</div>
          </div>
        </>
      )}
 {v.slack && v.slack.inUse && (
        <>
          <div className="section-title">Slack (csak Admin)</div>
          <div className="card stack small" style={{ gap: 6 }} data-testid="qa-slack">
            {open && !v.slack.items.some((i) => i.kind === 'qa_main') && (v.keyState === 'nincs' || v.keyState === 'elerheto' || v.keyState === 'bevaltva') && (
              <button className="btn small" disabled={busy} onClick={() => confirm('Elküldöd a tesztfeladatot a tesztelői Slack-csatornába? (Kulcs és build-link nem kerül bele.)') && post({ action: 'slack_post' }, 'Slack-üzenet sorba téve.')} data-testid="qa-slack-post">Küldés Slackre</button>
            )}
            {v.slack.items.length === 0 ? <div className="muted">Még nem ment Slack-üzenet ehhez a feladathoz. {v.keyState === 'jovahagyasra_var' ? 'A kulcskiadás jóváhagyása küldi.' : ''}</div> : v.slack.items.map((i) => (
              <div key={i.id} className="row" style={{ gap: 6 }} data-testid="qa-slack-item">
                <span style={{ flex: 1 }}>{OUTBOX_KIND[i.kind] ?? i.kind}{i.last_error ? <span className="tiny muted"> – {i.last_error}</span> : null}</span>
                <span className={`badge ${i.status === 'sent' ? 'b-ok' : i.status === 'failed' || i.status === 'unknown' ? 'b-bad' : ''}`}>{OUTBOX_STATUS[i.status] ?? i.status}</span>
                {RESENDABLE.includes(i.status) && <button className="btn ghost small" disabled={busy} onClick={() => resend(i.id)} data-testid="qa-slack-resend">Újraküldés</button>}
              </div>
            ))}
          </div>
        </>
      )}
      {v.manager && open && <div className="card small stack" style={{ gap: 6 }} data-testid="qa-due">
        <label className="field"><span className="lbl">Határidő{v.overdue ? ' (lejárt)' : ''}</span><input type="date" min={today} value={due} onChange={(e) => setDueVal(e.target.value)} data-testid="qa-due-input" /></label>
        {due !== v.dueOn && <button className="btn small" disabled={busy || !due || due < today} onClick={() => post({ action: 'due', dueOn: due }, 'Új határidő mentve. A tesztelő értesítést kapott.')} data-testid="qa-due-save">Új határidő mentése</button>}
      </div>}
      {v.manager && open && <div className="card"><Toggle on={v.hasStory} busy={busy} onChange={(on) => post({ action: 'story', on }, on ? 'A tesztelő a történetet is pontozza.' : 'A történetet nem kérjük.')} label="Van története a játéknak" note="Bekapcsolva a tesztelő a történetet is pontozza (0–10). Ez külön pont, a tesztpontba nem számít." testid="qa-story-toggle" /></div>}
      {v.manager && open && <button className="btn ghost small" disabled={busy} onClick={() => confirm('Visszavonod ezt a tesztfeladatot?') && post({ action: 'cancel' }, 'Feladat visszavonva.')} data-testid="qa-cancel">Feladat visszavonása</button>}
    </div>
  );
}
