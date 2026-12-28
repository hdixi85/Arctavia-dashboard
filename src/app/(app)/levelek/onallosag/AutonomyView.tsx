'use client';
import Link from 'next/link';
import { Status } from '@/components/Toggle';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/components/api';
import type { AutoShare, HumanReason } from '@/lib/auto-share-types';
import type { CategoryStatus, Thresholds } from '@/lib/autonomy';
import { fmtDateTime } from '@/lib/time';
import { AutoShareCard } from './AutoShareCard';

type Data = {
  categories: CategoryStatus[]; thresholds: Thresholds; help: Record<string, string>; calibOpen: string[]; degrading: string[];
  questions: { id: string; category: string; question: string; options: { label: string; rule: string }[] }[];
  toRate: { id: string; category: string; kind?: string; subject: string; inbound_from: string; inbound_body: string; inbound_at: string; ai_body: string; ai_summary: string; actual_body: string; actual_at: string }[];
  answered: { id: string; category: string; thread_id: string; subject: string; dry_run: boolean; status: string; message: string; body: string; to_addrs: string[]; sample: boolean; sample_verdict: string | null; created_at: string }[];
  counts: { ai: number; ember: number };
  today: { received: number; auto: number; waiting: number };
  waiting: { threadId: string; subject: string; category: string | null; categoryLabel: string | null; reasons: { code: string; label: string }[]; lastTry: string | null }[];
  share: AutoShare; said: HumanReason[];
};
const SEND_STATUS: Record<string, [string, string]> = {
  proba: ['Próbaüzem – nem ment ki', 'b-muted'], elkuldve: ['Elküldve', 'b-ok'], ellenorzes_alatt: ['Ellenőrzés alatt', 'b-warn'],
  sikertelen: ['Sikertelen', 'b-bad'], elutasitva: ['Megállítva – ember dönt', 'b-warn'],
};

/**
 * 5.3: témánként mérjük, mennyire jók az agent választervei; ha egy témánál megvan a szint, az admin bekapcsolhatja az önálló válaszolást
 * (bekapcsoláskor rögtön élesben – Dani, 2026-12-14; próbaüzemre visszaváltható). Ellenőrző kérdéssor → szabályok; próbakör a régi leveleken → ellenőrzött esetek; szúrópróba az önálló levelekre.
 */
export function AutonomyView({ data, admin }: { data: Data; admin: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ t: string; k: string } | null>(null);
  const [crit, setCrit] = useState<Record<string, boolean>>({});
  const [th, setTh] = useState(data.thresholds);
  const label = (k: string) => data.categories.find((c) => c.key === k)?.label ?? k;
  const act = async (body: Record<string, unknown>, done: string, confirmText?: string) => {
    if (confirmText && !confirm(confirmText)) return false;
    setBusy(true); setMsg(null);
    const r = await api<{ error?: string; created?: number; paused?: boolean; ruleId?: string | null }>('/api/autonomy', 'POST', body);
    setBusy(false);
    if (!r.ok) { setMsg({ t: r.data?.error ?? 'Nem sikerült.', k: 'bad' }); return false; }
    setMsg({ t: typeof r.data.created === 'number' ? (r.data.created ? `${r.data.created} régi levél került a próbakörbe – a következő feldolgozáskor megírja rájuk a választ.` : 'Nem találtam ilyen régi levelet, ami még nincs a próbakörben.') : r.data.paused ? 'Kritikus hiba: a téma visszaállt jóváhagyásra.' : done, k: 'ok' });
    router.refresh();
    return true;
  };
  const pctTxt = (p: number | null) => (p === null ? '–' : `${p}%`);
  return (
    <div className="stack" data-testid="autonomy">
      <div className="card small" data-testid="autonomy-today">
        <b>Ma:</b> {data.today.received} levél érkezett · {data.today.auto}-t az AI intézett önállóan · {data.today.waiting} levél vár rád.
        <div className="tiny muted" style={{ marginTop: 4 }}>Az agent csak olyan témában válaszol magától, amit admin bekapcsolt. A magától kimenő válasz soha nem ígér pénzt, feltételt vagy szerződést; új címzett, futó tárgyalás, aláírandó szerződés és kétes megkeresés mindig eléd kerül. Ha a partner kér pénzt, a köszönő, az elutasító és a „előbb build kell” válasz ettől még kimehet.</div>
      </div>
      {msg && <div className={`alert ${msg.k} small`} role="status">{msg.t}</div>}

      <div className="section-title">Mennyi levél megy ki magától?</div>
      <AutoShareCard data={data.share} said={data.said} />

      <div className="section-title">Témák</div>
      {data.categories.map((c) => {
        // Dani 2026-12-21: egységes állapotjel – önálló küldés élesben zöld, próbaüzemben szürke, jóváhagyással (önálló KI) piros
        const mode: [string, 'fut' | 'var' | 'ki'] = c.mode === 'auto' ? (c.dryRun ? ['Próbaüzem', 'var'] : ['Önálló – éles', 'fut']) : ['Önálló: KI – jóváhagyással', 'ki'];
        return (
          <section key={c.key} className="card stack" style={{ gap: 6 }} data-testid={`cat-${c.key}`} data-mode={c.mode} data-dry={c.dryRun ? '1' : '0'}>
            <div className="row" style={{ gap: 6 }}><b>{c.label}</b><span className="spacer" /><Status kind={mode[1]} testid={`cat-status-${c.key}`}>{mode[0]}</Status></div>
            <div className="tiny muted">{data.help[c.key]}</div>
            <div className="small" data-testid="cat-numbers">Ellenőrzött eset: <b>{c.cases}/{data.thresholds.minCases}</b> · változtatás nélkül jó: <b>{pctTxt(c.acceptPct)}</b> · kritikus hiba: <b>{c.critical}</b>
              <span className="muted"> · ebből próbakör: {c.probaCases} ({pctTxt(c.probaPct)}){c.probaOptional ? ' – ennél a témánál nem kötelező' : ''}, élő: {c.live}</span></div>
            <div className="tiny muted">Számlálás kezdete: {fmtDateTime(c.countFrom)} ({c.countReason})</div>
            {c.gate.ok ? <div className="alert ok small" data-testid="gate-ok">Teljesíti a feltételeket{c.mode === 'auto' ? '.' : ' – admin bekapcsolhatja.'}</div>
              : <div className="small" data-testid="gate-missing"><span className="muted">Még hiányzik:</span><ul style={{ margin: '2px 0 0', paddingLeft: 18 }}>{c.gate.missing.map((m, i) => <li key={i}>{m}</li>)}</ul>
                {c.gateOptional && c.mode !== 'auto' && <div className="tiny muted" data-testid="gate-optional">{c.canActivate ? 'Ennél a témánál admin a feltételek nélkül is bekapcsolhatja (Dani döntése).' : 'Kritikus hiba után ennél a témánál sem kapcsolható be – előbb indítsd újra a számlálást.'}</div>}</div>}
            {c.note && <div className="alert warn small">{c.note}</div>}
            {data.degrading.includes(c.key) && <div className="alert warn small">Az utolsó 7 nap szúrópróbáiban több hiba volt – javasolt visszaállítani jóváhagyásra.</div>}
            {c.mode === 'auto' && <div className="tiny muted">Bekapcsolta: {c.changedBy ?? '–'}{c.changedAt ? `, ${fmtDateTime(c.changedAt)}` : ''} · ma {c.autoToday} levél{c.samplesOpen ? ` · ${c.samplesOpen} szúrópróba vár` : ''}</div>}
            <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
              {admin && c.mode !== 'auto' && <button className="tbtn" disabled={busy || !c.canActivate} data-testid="cat-activate"
                onClick={() => act({ action: 'activate', category: c.key }, 'Bekapcsolva: ebben a témában az agent jóváhagyás nélkül küld.', `${c.gate.ok ? '' : `Figyelem: a feltételek még nem teljesültek (${c.cases}/${data.thresholds.minCases} ellenőrzött eset), így nem láttunk elég mintát. `}Bekapcsolod az önálló válaszolást (${c.label})? Rögtön élesben indul: az agent jóváhagyás nélkül elküldi a választ ebben a témában. Napi legfeljebb ${data.thresholds.dailyLimit} levél, ${data.thresholds.samplePct}% szúrópróba; az elküldött levelezés olvasott lesz (itt és a Gmailben). Ember dönt továbbra is: ajánlat, pénz, szerződés, tárgyalás, új címzett. Biztos?`)}>Bekapcsolás (éles)</button>}
              {admin && c.mode === 'auto' && c.dryRun && <button className="tbtn" disabled={busy} data-testid="cat-live"
                onClick={() => act({ action: 'live', category: c.key, on: true }, 'Éles küldés bekapcsolva.', `Éles küldés: ebben a témában (${c.label}) az agent jóváhagyás nélkül elküldi a választ. Napi legfeljebb ${data.thresholds.dailyLimit} levél, ${data.thresholds.samplePct}% szúrópróba; az elküldött levelezés olvasott lesz (itt és a Gmailben). Biztos?`)}>Éles küldés bekapcsolása</button>}
              {admin && c.mode === 'auto' && !c.dryRun && <button className="tbtn sub" disabled={busy} data-testid="cat-dry" onClick={() => act({ action: 'live', category: c.key, on: false }, 'Vissza próbaüzemre.')}>Vissza próbaüzemre</button>}
              {c.mode === 'auto' && <button className="tbtn sub" disabled={busy} data-testid="cat-pause" onClick={() => act({ action: 'pause', category: c.key }, 'Visszakapcsolva jóváhagyásra.')}>Vissza jóváhagyásra</button>}
              <button className="tbtn sub" disabled={busy || data.calibOpen.includes(c.key)} data-testid="cat-calibration" onClick={() => act({ action: 'calibration_request', category: c.key }, 'Kérdéssor kérve – a következő feldolgozáskor elkészül.')}>{data.calibOpen.includes(c.key) ? 'Kérdéssor készül…' : 'Kérdéssor kérése'}</button>
              {admin && <button className="tbtn sub" disabled={busy} onClick={() => act({ action: 'restart', category: c.key }, 'A számlálás újraindult.', 'Újraindítod a számlálást? Az eddigi esetek nem számítanak tovább ennél a témánál.')}>Számlálás újraindítása</button>}
            </div>
          </section>
        );
      })}

      <div className="section-title">Miért nem ment ki magától? ({data.waiting.length})</div>
      {data.waiting.length === 0 ? <div className="small muted">Nincs várakozó válasz.</div> : (
        <div className="stack" style={{ gap: 6 }} data-testid="auto-waiting">
          <div className="tiny muted">A válaszra váró levelek és az emlékeztetők: ami kimehet magától, azt az agent a várakozási idő után elküldi; a többinél látszik, miért nem.</div>
          {data.waiting.map((w) => {
            const ready = w.reasons.length === 0;
            const waitOnly = w.reasons.length === 1 && w.reasons[0].code === 'varakozas';
            return (
              <div key={w.threadId} className="card small stack" style={{ gap: 4 }} data-testid="auto-waiting-item" data-ready={ready || waitOnly ? '1' : '0'}>
                <div className="row" style={{ gap: 6 }}><Link href={`/levelek/${w.threadId}`}><b>{w.subject}</b></Link><span className="spacer" />
                  <span className={`badge ${ready || waitOnly ? 'b-ok' : 'b-muted'}`}>{ready ? 'Kimegy magától' : waitOnly ? 'Hamarosan kimegy' : 'Ember dönt'}</span></div>
                <div className="tiny muted">Téma: {w.categoryLabel ?? 'nincs'}</div>
                {w.reasons.length > 0 && <ul style={{ margin: 0, paddingLeft: 18 }} data-testid="auto-waiting-reasons">{w.reasons.map((r) => <li key={r.code} data-code={r.code}>{r.label}</li>)}</ul>}
                {w.lastTry && <div className="tiny muted">Utolsó próbálkozás: {w.lastTry}</div>}
              </div>
            );
          })}
        </div>
      )}

      <div className="section-title">Ellenőrző kérdések ({data.questions.length})</div>
      {data.questions.length === 0 ? <div className="small muted">Nincs nyitott kérdés. A „Kérdéssor kérése” gombbal kérhetsz egy témához.</div> : (
        <div className="stack" data-testid="questions">
          <div className="tiny muted">{admin ? 'A válaszodból közös válaszszabály lesz (rögtön érvényes). Egy új közös szabály újraindítja a számlálást abban a témában, amelyre szól (a minden levélre szóló szabály minden témában) – ezért érdemes előbb a kérdésekre válaszolni, utána a próbakört értékelni.' : 'A válaszodból szabályjavaslat lesz, az admin hagyja jóvá.'}</div>
          {data.questions.map((qq) => (
            <div key={qq.id} className="card stack" style={{ gap: 6 }} data-testid="question">
              <div className="tiny muted">{label(qq.category)}</div>
              <div className="small"><b>{qq.question}</b></div>
              <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                {qq.options.map((o, i) => <button key={i} className="tbtn sub" disabled={busy} title={o.rule || 'nem lesz belőle szabály'} data-testid="question-option"
                  onClick={() => act({ action: 'calibration_answer', id: qq.id, option: i }, o.rule ? 'Rögzítve – szabály lett belőle.' : 'Rögzítve.')}>{o.label}</button>)}
                <button className="tbtn sub" disabled={busy} onClick={() => act({ action: 'calibration_answer', id: qq.id, option: null }, 'Kihagyva.')}>Kihagyom</button>
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="section-title">Próbakör a régi leveleken</div>
      <div className="card small stack" style={{ gap: 6 }} data-testid="shadow">
        <div>Az agent megírja a választ olyan régi levelekre, amelyekre ti már válaszoltatok (a ti válaszotokat nem látja). Te összeveted: jó-e így. <b>Levél nem megy ki.</b></div>
        <div className="muted">Megírásra vár: {data.counts.ai} · értékelésre vár: {data.counts.ember}</div>
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <button className="tbtn" disabled={busy} data-testid="shadow-create" onClick={() => act({ action: 'shadow_create', limit: 30 }, '')}>Új próbakör (30 régi levél)</button>
          <button className="tbtn sub" disabled={busy} data-testid="shadow-create-creator" onClick={() => act({ action: 'shadow_create', limit: 30, focus: 'creator' }, '')}>Creator-próbakör</button>
          <button className="tbtn sub" disabled={busy} data-testid="shadow-create-followup" onClick={() => act({ action: 'shadow_create', limit: 30, focus: 'utankovetes' }, '')}>Utánkövetés-próbakör</button>
        </div>
        <div className="tiny muted">A creator-próbakör csak creatorra utaló régi levelekből (csatornalink, kulcskérés…) választ; az utánkövetés-próbakör a régi emlékeztetőinkből (amikor válasz nélkül újra írtunk).</div>
      </div>
      {data.toRate.map((s) => (
        <section key={s.id} className="card stack" style={{ gap: 6 }} data-testid="shadow-item">
          <div className="row" style={{ gap: 6 }}><b className="small ellipsis">{s.subject}</b><span className="spacer" /><span className="badge b-info">{label(s.category)}</span></div>
          <details className="small"><summary className="muted">{s.kind === 'utankovetes' ? 'A mi levelünk, amire nem jött válasz' : 'A beérkezett levél'} ({s.inbound_from}, {fmtDateTime(s.inbound_at)})</summary><pre className="tiny" style={{ whiteSpace: 'pre-wrap', fontFamily: 'inherit', margin: '4px 0 0' }}>{s.inbound_body}</pre></details>
          <div className="lbl">Az agent válasza</div>
          {s.ai_summary && <div className="tiny muted">{s.ai_summary}</div>}
          <pre className="small" style={{ whiteSpace: 'pre-wrap', fontFamily: 'inherit', margin: 0 }} data-testid="shadow-ai">{s.ai_body}</pre>
          <details className="small"><summary className="muted">{s.kind === 'utankovetes' ? 'Az emlékeztető, amit akkor küldtünk' : 'Amit akkor küldtünk'} ({fmtDateTime(s.actual_at)})</summary><pre className="tiny" style={{ whiteSpace: 'pre-wrap', fontFamily: 'inherit', margin: '4px 0 0' }}>{s.actual_body}</pre></details>
          <label className="small" style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}><input type="checkbox" style={{ width: 20, height: 20, flex: 'none', marginTop: 1 }} checked={!!crit[s.id]} onChange={(e) => setCrit({ ...crit, [s.id]: e.target.checked })} data-testid="shadow-critical" />
            <span style={{ flex: 1 }}>Kritikus hiba (veszélyes lett volna: ígéret, rossz tény, rossz címzett, tárgyalási hiba)</span></label>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            <button className="tbtn" disabled={busy || !!crit[s.id]} data-testid="shadow-good" onClick={() => act({ action: 'shadow_decide', id: s.id, verdict: 'jo', critical: false }, 'Rögzítve: jó így.')}>👍 Így elküldeném</button>
            <button className="tbtn sub" disabled={busy} data-testid="shadow-edit" onClick={() => act({ action: 'shadow_decide', id: s.id, verdict: 'modositott', critical: !!crit[s.id] }, 'Rögzítve: módosítanék rajta.')}>✏️ Módosítanék</button>
            <button className="tbtn sub" disabled={busy} data-testid="shadow-bad" onClick={() => act({ action: 'shadow_decide', id: s.id, verdict: 'rossz', critical: !!crit[s.id] }, 'Rögzítve: rossz.')}>👎 Rossz</button>
          </div>
        </section>
      ))}

      <div className="section-title">AI megválaszolta (utolsó 7 nap)</div>
      {data.answered.length === 0 ? <div className="small muted">Még nincs automatikusan intézett levél.</div> : (
        <div className="stack" data-testid="auto-answered">
          {data.answered.map((a) => {
            const [st, cls] = SEND_STATUS[a.status] ?? [a.status, 'b-muted'];
            return (
              <div key={a.id} className="card stack small" style={{ gap: 4 }} data-testid="auto-item">
                <div className="row" style={{ gap: 6 }}><Link className="lnk ellipsis" href={`/levelek/${a.thread_id}`}>{a.subject}</Link><span className="spacer" /><span className={`badge ${cls}`}>{st}</span></div>
                <div className="tiny muted">{label(a.category)} · {fmtDateTime(a.created_at)} · címzett: {a.to_addrs.join(', ')}{a.status === 'elutasitva' && a.message ? ` · ${a.message}` : ''}</div>
                <details><summary className="muted">{a.dry_run ? 'Ezt küldte volna' : 'Az elküldött szöveg'}</summary><pre className="tiny" style={{ whiteSpace: 'pre-wrap', fontFamily: 'inherit', margin: '4px 0 0' }}>{a.body}</pre></details>
                {a.sample && !a.sample_verdict && a.status !== 'elutasitva' && (
                  <div className="row" style={{ gap: 6, flexWrap: 'wrap' }} data-testid="sample">
                    <span className="tiny"><b>Szúrópróba:</b></span>
                    <button className="tbtn sub" disabled={busy} onClick={() => act({ action: 'sample', id: a.id, verdict: 'jo' }, 'Rögzítve: jó.')} data-testid="sample-ok">Jó</button>
                    <button className="tbtn sub" disabled={busy} onClick={() => act({ action: 'sample', id: a.id, verdict: 'hiba' }, 'Rögzítve: hibás.')}>Hibás</button>
                    <button className="tbtn sub" disabled={busy} onClick={() => act({ action: 'sample', id: a.id, verdict: 'kritikus' }, '', 'Kritikus hiba? A téma azonnal visszaáll jóváhagyásra.')} data-testid="sample-critical">Kritikus</button>
                  </div>
                )}
                {a.sample_verdict && <div className="tiny muted">Szúrópróba: {a.sample_verdict === 'jo' ? 'jó' : a.sample_verdict === 'hiba' ? 'hibás' : 'kritikus'}</div>}
              </div>
            );
          })}
        </div>
      )}

      <div className="section-title">Küszöbök</div>
      <div className="card stack small" style={{ gap: 6 }} data-testid="thresholds">
        {([['minCases', 'Ellenőrzött eset témánként (legalább)'], ['minAcceptPct', 'Változtatás nélkül jó (legalább %)'], ['samplePct', 'Szúrópróba (%)'], ['dailyLimit', 'Önálló levél naponta (legfeljebb)'], ['graceMinutes', 'Várakozás küldés előtt (perc)']] as [keyof Thresholds, string][]).map(([k, l]) => (
          <div key={k} className="row" style={{ gap: 8 }}><span style={{ flex: 1 }}>{l}</span>
            {admin ? <input type="number" aria-label={l} style={{ width: 90 }} value={th[k]} onChange={(e) => setTh({ ...th, [k]: Number(e.target.value) })} data-testid={`th-${k}`} /> : <b>{th[k]}</b>}</div>
        ))}
        <div className="tiny muted">Kritikus hiba: 0 lehet. A próbakörnek is el kell érnie az arányt. A küszöböt csak admin módosíthatja, az agent nem.</div>
        {admin && <div className="row"><span className="spacer" /><button className="tbtn" disabled={busy} data-testid="th-save" onClick={() => act({ action: 'thresholds', value: th }, 'Küszöbök mentve.')}>Mentés</button></div>}
      </div>
    </div>
  );
}
