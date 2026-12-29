'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { instantText, warnText } from '@/app/(app)/teszteles/instant-text';
import type { DeskGame, DeskSteps } from '@/lib/desk-steps';
import type { InstantResult } from '@/lib/qa-instant';
import { api } from './api';

const day = (s: string) => new Intl.DateTimeFormat('hu-HU', { timeZone: 'Europe/Budapest', month: 'short', day: 'numeric' }).format(new Date(`${s}T12:00:00Z`));
function Row({ ok, title, children, id }: { ok: boolean; title: string; children?: React.ReactNode; id: string }) {
  return <div className="stack" style={{ gap: 4 }} data-testid={`desk-${id}`} data-done={ok ? '1' : '0'}><div><b>{ok ? '✓' : '○'} {title}</b></div>{children}</div>;
}
/** Az Asztalra vitt játék útja (Dani 2026-12-29): kipróbálás → átfogó elemzés → időpont. Mindig egy gomb a következő lépéshez. */
export function DeskStepsCard({ s, admin }: { s: DeskSteps; admin: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false), [msg, setMsg] = useState(''), [err, setErr] = useState(''), [note, setNote] = useState('');
  if (s.mainGame) return <div className="card small" id="lepesek" data-testid="desk-steps">Ezt a játékot ugyanaz a fejlesztő kínálta. A közös elemzés és az időpont-egyeztetés itt van: <Link href={`/jatekok/${s.mainGame.id}#lepesek`}>{s.mainGame.name} ›</Link></div>;
  if (s.meeting === 'nem_lehet') return null;
  const post = async (body: object) => {
    setBusy(true); setErr(''); setMsg('');
    const r = await api<{ error?: string; warnings?: string[]; tester?: string; dueOn?: string; instant?: InstantResult; run?: string | null }>(`/api/games/${s.gameId}/desk`, 'POST', body).catch(() => null);
    setBusy(false);
    if (!r?.ok) { setErr(r?.data?.error ?? 'Nem sikerült, próbáld újra.'); return null; }
    return r.data;
  };
  const assign = async (g: DeskGame, force = false): Promise<void> => {
    const r = await post({ action: 'assign', siblingId: g.id, force });
    if (!r) return;
    if (r.warnings?.length) return confirm(warnText(r.warnings)) ? assign(g, true) : undefined;
    setMsg(`${g.name}: ${r.tester} megkapta, határidő ${r.dueOn}.${instantText(r.instant)}`); router.refresh();
  };
  const early = s.waiting > 0 || s.analysis !== 'kesz';
  const meet = async () => {
    if (!confirm(`${early ? 'Még nincs minden kipróbálva és elemezve. Így is kérsz időpontot?' : 'Kérsz időpontot a fejlesztőtől?'} A Claude megírja a levelet. Csak akkor megy ki, ha elküldöd.`)) return;
    const r = await post({ action: 'meeting', note, force: early });
    if (r) { setMsg(`A Claude megírja az időpont-egyeztető levelet. Szólok, ha kész. ${r.run ?? ''}`.trim()); router.refresh(); }
  };
  const mail = `/levelek/${s.threadId}`;
  return (
    <div className="card small stack" style={{ gap: 12 }} id="lepesek" data-testid="desk-steps">
      <Row ok id="asztal" title="Az Asztalon van">
        {s.ack && <div>Addig egy rövid „megkaptuk, nézzük” levél menjen: {s.ack === 'keszul' ? 'a Claude most írja.' : <Link href={mail} data-testid="desk-ack">nézd át, és küldd el ›</Link>}</div>}
      </Row>
      <Row ok={s.waiting === 0} id="teszt" title="Kipróbálás">
        {s.games.map((g) => <div key={g.id} className="stack" style={{ gap: 4 }} data-testid="desk-game">
          <div><b>{g.name}</b>: {g.test === 'kesz' ? <Link href={`/teszteles/${g.assignmentId}`}>kész a teszt ›</Link> : g.test === 'fut' ? <Link href={`/teszteles/${g.assignmentId}`}>{g.tester} teszteli, határidő {day(g.due!)} ›</Link>
            : g.test === 'nincs_build' ? 'nem kaptunk hozzá kipróbálható buildet' : 'a build megvan, még senki nem próbálta ki'}</div>
          {g.suggestion && !g.main && <>
            {g.suggestion.testerId
              ? <button className="btn primary" disabled={busy} onClick={() => assign(g)} data-testid="desk-assign">Kiosztom: {g.suggestion.testerName}, {day(g.suggestion.dueOn)}</button>
              : <Link className="btn" href="/teszteles#javasolt">Kiosztás a Tesztelés oldalon ›</Link>}
            {g.suggestion.warn && <div className="tiny muted">{g.suggestion.warn}</div>}</>}
        </div>)}
      </Row>
      <Row ok={s.analysis === 'kesz'} id="elemzes" title="Átfogó elemzés">
        <div className="muted">{s.analysis === 'kesz' ? 'Kész, lent olvashatod.' : s.analysis === 'regi' ? 'Van elemzés, de a legutóbbi adat vagy teszt még nincs benne. A Claude a következő futáskor frissíti.' : 'A Claude a következő futásokban készíti el.'}</div>
      </Row>
      <Row ok={s.meeting === 'elkuldve'} id="idopont" title="Időpont a fejlesztővel">
        {s.meeting === 'elkuldve' ? <div>A levél kiment. <Link href={mail}>Levelezés ›</Link></div>
          : s.meeting === 'keszul' ? <div data-testid="desk-meeting-wait">A Claude most írja a levelet. Szólok, ha kész.</div>
          : s.meeting === 'kesz' ? <Link className="btn primary" href={mail} data-testid="desk-meeting-letter">Levél megnézése és elküldése ›</Link>
          : !admin ? <div className="muted">Az időpontot Admin kéri.</div>
          : s.analysis === 'nincs' ? <div className="muted">Az elemzés után kérheted.</div>
          : <>
              {s.meeting === 'hiba' && <div className="b-bad">A levél nem készült el – kérd újra.</div>}
              <details><summary>Megjegyzés a levélhez (nem kötelező)</summary><textarea style={{ minHeight: 60, width: '100%', marginTop: 6 }} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} aria-label="Megjegyzés az időpont-egyeztető levélhez" data-testid="desk-note" /></details>
              <button className={`btn ${early ? '' : 'primary'}`} disabled={busy} onClick={meet} data-testid="desk-meeting">{early ? 'Mégis most kérek időpontot' : 'Időpontot kérek'}</button></>}
      </Row>
      {msg && <div role="status" data-testid="desk-msg">{msg}</div>}
      {err && <div className="alert bad" role="alert" data-testid="desk-err">{err}</div>}
    </div>
  );
}
