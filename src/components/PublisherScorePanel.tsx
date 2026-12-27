'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { Decision, Dim, GateItem, GateStatus, PublisherScore } from '@/lib/publisher-score';
import { needsProof, PROOF_TEXT, screenName, shownScore, stageShown } from '@/lib/ps-subs';
import type { CardExtras } from '@/lib/ps-proposal';
import { similarView } from '@/lib/similar-view';
import { Media } from './FeaturedGames';
import type { NextStep } from '@/lib/next-step';
import { NextStepBox } from './NextStepBox';
import { SimilarGames } from './SimilarGames';

/** V1.8 9. Publisher Score + végső kapu + döntési kártya – a levél oldalán. A számot a szerver számolja; hiányzó szempont „nincs adat”, nem nulla. */
export type PublisherScoreView = PublisherScore & {
  thresholds: { prescreen: number; prescreenNonVr?: number; midpoint?: number; final: number }; dimsMeta: { key: string; label: string; weight: number }[]; autoMeta: { key: string; label: string; weight: number }[];
  gate: { status: GateStatus; items: GateItem[]; gameId: string | null }; next: NextStep; canDecide: boolean; rightsOk: boolean; businessNa: string;
  decisions: { id: string; decision: Decision; reason: string; gate_status: GateStatus; against_gate: boolean; snapshot: { scoreMin: number; scoreMax: number; trust: number }; created_at: string; by_name: string | null; auto?: boolean }[];
  /** 3. rész (Dani 2026-12-21): USD, 30k ±10%, javaslat + 24 óra, QA, versenytársak, videó – csak admin */
  card?: CardExtras | null;
};

const PRESCREEN: Record<PublisherScore['prescreen'], { t: string; cls: string; help: string }> = {
  atment: { t: 'átment', cls: 'b-ok', help: 'Eléri az aktuális lépcső küszöbét – mehet tovább. Az első szűrésnél az ismert adatokból arányosan számolunk, ha legalább a pontok fele ismert.' },
  nem_ment_at: { t: 'nem ment át', cls: 'b-bad', help: 'A legjobb esetben sem éri el az aktuális lépcső küszöbét – udvarias elutasító választerv készül (bekapcsolt „Pitch elutasítása” témánál magától kimegy).' },
  adat_kell: { t: 'adat kell', cls: 'b-warn', help: 'A hiányzó adatoktól függ – a válasz bekéri a hiányzó anyagot.' },
};
export const GATE: Record<GateStatus, { t: string; cls: string; help: string }> = {
  DONTESRE_KESZ: { t: 'Döntésre kész', cls: 'b-ok', help: 'Minden kötelező kapupont teljesül – dönthetsz.' },
  NEEDS_DATA: { t: 'Adat kell', cls: 'b-warn', help: 'Hiányzik egy kötelező adat (lent a lista) – ez még nem ajánlás.' },
  QA: { t: 'Teszt kell', cls: 'b-warn', help: 'Beküldött teszt nélkül (vagy kritikus hibával) nincs végleges döntés – ez a kapu nem kerülhető meg.' },
  PAUSED: { t: 'Felfüggesztve', cls: 'b-warn', help: 'A játék adatlapja „felfüggesztett” szakaszban van.' },
  KUSZOB_ALATT: { t: 'Küszöb alatt', cls: 'b-bad', help: 'Minden adat megvan, de a pont (vagy az Automation Score) a végleges küszöb alatt.' },
};
const SRC: Record<string, string> = { adat: 'adatból', store: 'bolti adat', level: 'fejlesztő állítása' };
const STAGE_NAME: Record<number, string> = { 1: 'Első szűrés', 2: 'Félúti ellenőrzés (build kipróbálva)', 3: 'Végső kapu' };
const STAGE_FROM: Record<number, string> = { 2: 'a félúti ellenőrzéstől számít', 3: 'a végső kapunál számít' };

/** Részpontok egy szempont alatt (4. szabályverziótól). */
function SubRows({ d }: { d: Dim }) {
  if (!d.subs?.length || d.subs.length < 2 && !d.subs[0]?.note) return null;
  const known = d.subs.filter((x) => x.rating !== null).length;
  return (
    <details data-testid="ps-subs-box"><summary className="muted">Részpontok ({known}/{d.subs.length} ismert)</summary>
    <ul style={{ margin: '4px 0 0 0', paddingLeft: 0, listStyle: 'none' }} data-testid="ps-subs">
      {d.subs.map((x) => (
        <li key={x.key} data-testid="ps-sub" data-key={x.key} style={{ overflowWrap: 'anywhere', marginTop: 2 }}>
          <b>{x.rating === null ? <span className="muted">–</span> : `${x.rating}/10`}</b> {x.label} <span className="muted">({x.points} pont{x.stage > 1 ? `, ${STAGE_FROM[x.stage]}` : ''}{x.source ? `; ${SRC[x.source]}` : ''})</span>
          {x.quote && <div><i>„{x.quote}”</i></div>}
          {x.note && <div className="muted">{x.note}</div>}
        </li>
      ))}
    </ul>
    </details>
  );
}
const DEC_LABEL: Record<Decision, string> = { kell: 'Kell (elvi jóváhagyás)', nem_kell: 'Nem kell', tovabbi_adat: 'További adat kell' };
const knownPct = (s: { available: number; stageMin: number; stageMax: number }) => Math.floor((1 - (s.stageMax - s.stageMin) / s.available) * 100);
const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1).replace('.', ','));
const big = (n: number | null | undefined) => (n === null || n === undefined ? '–' : Math.round(n).toLocaleString('hu-HU'));

export function scoreText(s: Pick<PublisherScore, 'scoreMin' | 'scoreMax' | 'complete'>) {
  return `${shownScore(s.scoreMin, s.scoreMax)}/100`;
}

function DimRows({ meta, dims, canOverride, onOverride }: { meta: { key: string; label: string; weight: number }[]; dims: Record<string, Dim>; canOverride: boolean; onOverride?: (k: string) => void }) {
  return (
    <table className="tiny" style={{ width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed' }}>
      <tbody>
        {meta.map((m) => {
          const d = dims[m.key];
          return (
            <tr key={m.key} style={{ borderTop: '1px solid var(--line, #eee)', verticalAlign: 'top' }} data-testid="ps-dim">
              <td style={{ padding: '4px 6px 4px 0', width: '38%', overflowWrap: 'anywhere' }}>{m.label} <span className="muted">({m.weight})</span></td>
              <td style={{ padding: '4px 8px 4px 0', width: '18%' }}>
                <b>{d?.rating === null || d?.rating === undefined ? <span className="muted">nincs adat</span> : `${d.rating}/10`}</b>
                {d?.source && <div className="muted" data-testid="ps-src">{SRC[d.source]}</div>}
              </td>
              <td style={{ padding: '4px 0', overflowWrap: 'anywhere' }}>
                {d?.quote && <div><i>„{d.quote}”</i></div>}
                {d?.note && <div className="muted">{d.note}</div>}
                {d && <SubRows d={d} />}
                {d?.overridden && <div data-testid="ps-overridden"><b>Felülbírálva</b> ({d.overridden.from === null ? 'nincs adat' : `${d.overridden.from}/10`} → {d.rating}/10): {d.overridden.reason}</div>}
                {canOverride && m.key !== 'minoseg' && onOverride && <button type="button" className="btn ghost small" data-testid="ps-override-btn" onClick={() => onOverride(m.key)}>Felülbírálom</button>}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

const usd = (x: number | null | undefined) => (x === null || x === undefined ? '–' : `${Math.round(x).toLocaleString('hu-HU')} USD`);
const TIER: Record<CardExtras['tier'], string> = { premium: 'Prémium', hataron: 'Határon (te döntesz)', automatizalt: 'Automatizált', veszteseges: 'Veszteséges', ismeretlen: 'Nincs teljes pénzügyi számítás' };
const hoursLeft = (iso: string) => Math.max(0, Math.round((new Date(iso).getTime() - Date.now()) / 36e5));

/** Döntési kártya – a leírás (V1.8 9.) elemei: videó, profit és legrosszabb eset USD-ben, emberóra, részesedés, 3 érv / 3 kockázat, QA, versenytársak, következő lépés, javaslat. */
function DecisionExtras({ c, s, busy, onAccept }: { c: CardExtras; s: PublisherScoreView; busy: boolean; onAccept: (d: Decision) => void }) {
  const p = c.open ?? (c.calc ? { proposal: c.calc.proposal, reasons: c.calc.reasons, next_step: c.calc.nextStep, autoAt: null as string | null } : null);
  return (
    <div className="stack" style={{ gap: 6 }} data-testid="ps-card-extras">
      {c.video && <div style={{ maxWidth: 420 }}><Media g={{ name: c.gameName ?? 'Játék', image: c.video.poster, videos: [c.video], mainStore: c.video.store === 'sidequest' ? 'quest' : c.video.store, score: null }} /></div>}
      {p && (
        <div className="card tiny" data-testid="ps-proposal" data-proposal={p.proposal} style={{ overflowWrap: 'anywhere' }}>
          <div><b>Javaslatom: {DEC_LABEL[p.proposal]}</b></div>
          <ul style={{ margin: '2px 0 0 18px' }}>{p.reasons.map((x, i) => <li key={i}>{x}</li>)}</ul>
          {p.autoAt
            ? <div data-testid="ps-proposal-auto" suppressHydrationWarning>⏱️ Ha addig nem döntesz, kb. {hoursLeft(p.autoAt)} óra múlva ({new Date(p.autoAt).toLocaleString('hu-HU', { timeZone: 'Europe/Budapest' })}) magától így megy tovább. Felülbírálhatod.</div>
            : c.holdLabels.length > 0 && <div data-testid="ps-proposal-hold"><b>Miért te döntesz:</b><ul style={{ margin: '2px 0 0 18px' }}>{c.holdLabels.map((x, i) => <li key={i}>{x}</li>)}</ul></div>}
          {c.open && <div className="row" style={{ gap: 6, marginTop: 4, flexWrap: 'wrap' }}>
            <button type="button" className="btn primary small" disabled={busy || (p.proposal === 'kell' && s.gate.status === 'QA')} data-testid="ps-proposal-accept" onClick={() => onAccept(p.proposal)}>Elfogadom: {DEC_LABEL[p.proposal]}</button>
            <span className="muted">Felülbírálni lent, a gombokkal tudod.</span>
          </div>}
        </div>
      )}
      <div className="tiny" data-testid="ps-card-money" style={{ overflowWrap: 'anywhere' }}>
        <div><b>Reális 12 havi Arctavia-profit:</b> {usd(c.profitUsd?.alap)} · <b>legrosszabb eset:</b> {usd(c.profitUsd?.pesszimista)} · optimista: {usd(c.profitUsd?.optimista)}</div>
        <div><b>Besorolás:</b> <span data-testid="ps-tier" data-tier={c.tier}>{TIER[c.tier]}</span> <span className="muted">(határ {usd(c.premiumUsd)} ±{c.bandPct}% – az első teljes 12 hónap Arctaviára jutó profitja, nem a játék bevétele)</span></div>
        <div><b>Becsült emberóra:</b> {c.hours === null ? <span className="muted">nincs megadva a pénzügyi számításban</span> : `${c.hours} óra (${(c.hours / 12).toFixed(1).replace('.', ',')} óra / hó)`}</div>
        <div><b>Bevételrészesedés-javaslat:</b> {c.sharePct !== null ? `${c.sharePct}% (a pénzügyi számításból)` : <span>30% kiindulás <span className="muted">(a leírás szerint, tárgyalható – a számításban nincs megadva)</span></span>}</div>
        <div className="muted" data-testid="ps-fx">Árfolyam: 1 USD = {c.fx.rate.toLocaleString('hu-HU', { maximumFractionDigits: 2 })} Ft ({c.fx.date}; {c.fx.source}){c.gameCurrency && c.gameCurrency !== 'HUF' ? ` · a játék bevétele a számításban: ${c.gameCurrency}` : ''}. Átírni: Beállítások → Projektek.</div>
      </div>
      {(s.pros.length > 0 || s.risks.length > 0) && (
        <div className="tiny" data-testid="ps-card-top3">
          {s.pros.length > 0 && <div><b>3 fő ok mellette:</b><ul style={{ margin: '2px 0 0 18px' }}>{s.pros.slice(0, 3).map((x, i) => <li key={i}>{x}</li>)}</ul></div>}
          {s.risks.length > 0 && <div><b>3 fő kockázat:</b><ul style={{ margin: '2px 0 0 18px' }}>{s.risks.slice(0, 3).map((x, i) => <li key={i}>{x}</li>)}</ul></div>}
        </div>
      )}
      <div className="tiny" data-testid="ps-card-qa" style={{ overflowWrap: 'anywhere' }}><b>Tesztek:</b> {c.qa?.reports ? `${c.qa.reports} beküldött teszt${c.qa.scoreMedian !== null ? `, medián ${Math.round(c.qa.scoreMedian)}/100` : ''}${c.qa.critical ? `, ${c.qa.critical} kritikus hiba` : ', kritikus hiba nincs'}` : <span className="muted">még nincs beküldött teszt</span>}
        {c.qaSummary && <div className="muted">{c.qaSummary}</div>}</div>
      <div className="tiny" data-testid="ps-card-comp"><b>Versenytársak:</b> {c.competitors.length ? c.competitors.join(', ') : <span className="muted">nincs felvéve (játék adatlapja → Versenytársak)</span>}</div>
      <div className="tiny" data-testid="ps-card-similar"><b>Hasonló játékok:</b> {s.facts?.peers?.used?.length ? <>{s.facts.peers.used.map((x) => x.name).join(', ')} <span className="muted">(számok fent, a táblázatban)</span></> : <span className="muted">még nincs</span>}</div>
      {p && !['asztal', 'asztalon'].includes(s.next.key) && <div className="tiny" data-testid="ps-card-next"><b>A javaslat folytatása:</b> {p.next_step}</div>}
    </div>
  );
}

export function PublisherScorePanel({ s, threadId }: { s: PublisherScoreView; threadId: string }) {
  const router = useRouter();
  const p = PRESCREEN[s.prescreen];
  const g = GATE[s.gate.status];
  const [reason, setReason] = useState('');
  const [na, setNa] = useState(s.businessNa);
  const [ov, setOv] = useState<{ key: string; rating: string; reason: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const f = s.facts ?? {};
  const own = f.own;
  const similar = similarView(f, s.canDecide);

  async function act(data: Record<string, unknown>, done?: () => void) {
    setBusy(true); setMsg('');
    try {
      const r = await fetch(`/api/threads/${threadId}/publisher`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { setMsg(j.error ?? 'Nem sikerült.'); return; }
      done?.();
      router.refresh();
    } finally { setBusy(false); }
  }

  return (
    <details className="card" data-testid="publisher-score" open={s.prescreen !== 'atment' || s.gate.status === 'DONTESRE_KESZ'}>
      <summary className="small">
        <b>Publisher Score</b> <span className="badge" data-testid="ps-value">{scoreText(s)}</span> <span className="tiny muted">{s.complete ? 'teljes' : 'előzetes'}</span>{' '}
        <span className={`badge ${p.cls}`} data-testid="ps-prescreen">{screenName(f.stage)}: {p.t}</span>{' '}
        <span className={`badge ${g.cls}`} data-testid="ps-gate-status">{g.t}</span>
      </summary>
      <div className="stack" style={{ gap: 8, marginTop: 8 }}>
        <div className="tiny muted">{p.help} Küszöbök: első szűrés {s.thresholds.prescreen}{s.thresholds.prescreenNonVr !== undefined ? ` (nem VR: ${s.thresholds.prescreenNonVr})` : ''}{s.thresholds.midpoint !== undefined ? `, félúti ellenőrzés ${s.thresholds.midpoint}` : ''}, végleges {s.thresholds.final}.
          {!s.complete && ' A pont előzetes: néhány részpontra még nincs adat – ezek átlagosnak (5/10) számítanak, amíg meg nem jön az adat.'}</div>
        {f.stage && (
          <div className="tiny" data-testid="ps-stage"><b>{STAGE_NAME[f.stage.stage]}:</b> {stageShown(f.stage)} / {fmt(f.stage.available)} pont, küszöb {f.stage.threshold}
            <span className="muted"> – {f.stage.stage !== 1 ? 'a teszt után magasabb a küszöb.'
              : f.stage.prop === undefined ? 'az elején még nincs kipróbált build, ezért kevesebb pont érhető el, és a küszöb is alacsonyabb.'
              : `a pontok ${knownPct(f.stage)}%-ára van adat${f.stage.prop === null ? ' – ez kevesebb, mint a fele, ezért még több adat kell.' : ', ezekből arányosan számolva.'}`}{f.stage.limit === 'nem_vr' ? ` Nem VR-játék: ezért ${f.stage.threshold} a küszöb.` : f.stage.limit === 'ismeretlen' ? ` Még nem tudjuk, VR-játék-e: addig ${f.stage.threshold} a küszöb.` : ''}</span></div>
        )}
        {needsProof(f.stage) && <div className="tiny" data-testid="ps-needs-proof">🎬 <b>{PROOF_TEXT}</b> <span className="muted">Az ígért és a csak Windowsos build nem számít.</span></div>}
        <div className="tiny" data-testid="ps-trust"><b>Adatbizalom:</b> {s.trust}/100 <span className="muted">(mennyire megbízható az adat – nem azonos a pontszámmal)</span></div>

        <div className="tiny" data-testid="ps-gate">
          <b>Végső kapu: {g.t}</b> <span className="muted">– {g.help}</span>
          <ul style={{ margin: '4px 0 0 0', paddingLeft: 0, listStyle: 'none' }}>
            {s.gate.items.map((i) => (
              <li key={i.key} data-testid="ps-gate-item" data-ok={i.ok ? '1' : '0'} style={{ overflowWrap: 'anywhere' }}>{i.ok ? '✅' : '⬜'} {i.label} <span className="muted">– {i.detail}</span>{!i.ok && i.key === 'qa' && s.next.href?.startsWith('/teszteles') && <> <Link className="lnk" href={s.next.href} data-testid="ps-gate-go-qa">{s.next.button} ›</Link></>}{!i.ok && i.key === 'finance' && s.gate.gameId && <> <Link className="lnk" href={`/jatekok/${s.gate.gameId}#penzugy`} data-testid="ps-gate-go-finance">Pénzügyi számítás ›</Link></>}</li>
            ))}
          </ul>
        </div>

        <DimRows meta={s.dimsMeta} dims={s.dims as Record<string, Dim>} canOverride={s.canDecide && !!s.rubricVersion && s.rubricVersion >= 2} onOverride={(k) => setOv({ key: k, rating: String(s.dims[k as keyof typeof s.dims]?.rating ?? ''), reason: '' })} />
        {ov && (
          <div className="card stack" style={{ gap: 6 }} data-testid="ps-override-form">
            <div className="tiny"><b>Felülbírálás: {s.dimsMeta.find((m) => m.key === ov.key)?.label}</b> – az előző értékelés megmarad, a változás naplózott.</div>
            <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
              <input type="number" min={0} max={10} value={ov.rating} onChange={(e) => setOv({ ...ov, rating: e.target.value })} style={{ width: 70 }} data-testid="ps-override-rating" aria-label="Új pont (0–10)" />
              <input type="text" placeholder="Indok (kötelező)" value={ov.reason} onChange={(e) => setOv({ ...ov, reason: e.target.value })} style={{ flex: 1, minWidth: 0 }} data-testid="ps-override-reason" />
            </div>
            <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
              <button type="button" className="btn primary small" disabled={busy} data-testid="ps-override-save" onClick={() => act({ action: 'override', key: ov.key, rating: ov.rating === '' ? null : Number(ov.rating), reason: ov.reason }, () => setOv(null))}>Mentés</button>
              {s.dims[ov.key as keyof typeof s.dims]?.overridden && <button type="button" className="btn small" disabled={busy} onClick={() => act({ action: 'override', key: ov.key, rating: null, reason: '' }, () => setOv(null))}>Felülbírálás visszavonása</button>}
              <button type="button" className="btn ghost small" onClick={() => setOv(null)}>Mégse</button>
            </div>
          </div>
        )}

        {similar && <SimilarGames v={similar} target={{ threadId }} canEdit />}
        {(f.piac?.why || f.megterules?.why || f.wishlist?.why) && (
          <div className="tiny muted" data-testid="ps-why">
            {f.piac && !f.piac.derived && f.piac.why && <div>Piac adatból: {f.piac.why}</div>}
            {f.wishlist?.why && <div>Közönség adatból: {f.wishlist.why}</div>}
            {f.megterules?.why && <div>Megtérülés adatból: {f.megterules.why}</div>}
          </div>
        )}
        {f.megterules?.ratings && (
          <div className="tiny" data-testid="ps-scenarios"><b>Megtérülés forgatókönyvenként:</b> pesszimista {f.megterules.ratings.pesszimista ?? '–'}/10 · alap {f.megterules.ratings.alap ?? '–'}/10 · optimista {f.megterules.ratings.optimista ?? '–'}/10</div>
        )}
        {own && (
          <div className="tiny" data-testid="ps-own" style={{ overflowWrap: 'anywhere' }}>
            <b>Saját mérce (bizalmas – csak admin látja)</b>
            <div className="muted">Saját játékok ebben a boltban: {own.ownGames}{own.ratioMed !== null ? `; eladott darab / értékelés: ${fmt(own.ratioMin!)}–${fmt(own.ratioMax!)} (medián ${fmt(own.ratioMed)})` : '; arány nincs (kell saját eladás és legalább 50 értékelés)'}
              {own.ownGames === 1 && ' – egyetlen saját játékból, ezért gyengébb bizonyíték.'}</div>
            {Object.entries(own.anchors ?? {}).filter(([, v]) => v !== null && v !== undefined).map(([k, v]) => <div key={k} className="muted">Mérce ({ANCHOR_LABEL[k] ?? k}): {big(v as number)}</div>)}
            {own.estimate && <div>Becslés ({own.estimate.basis === 'bevetel' ? 'bevétel, USD' : 'darab'}): pesszimista {big(own.estimate.revenueUsd?.pesszimista ?? own.estimate.units.pesszimista)} · alap {big(own.estimate.revenueUsd?.alap ?? own.estimate.units.alap)} · optimista {big(own.estimate.revenueUsd?.optimista ?? own.estimate.units.optimista)}
              {own.estimate.revenueUsd && <span className="muted"> (darab: {big(own.estimate.units.pesszimista)} / {big(own.estimate.units.alap)} / {big(own.estimate.units.optimista)}; ár: {own.estimate.priceUsd} USD – {own.estimate.priceFrom})</span>}</div>}
            {own.f2pRevenue12Usd !== undefined && own.f2pRevenue12Usd !== null && <div>F2P 12 havi bevétel a fejlesztő adataiból: {big(own.f2pRevenue12Usd)} USD</div>}
            {own.finance && <div>Arctavia-profit (Ft, 12 hó): pesszimista {big(own.finance.pesszimista)} · alap {big(own.finance.alap)} · optimista {big(own.finance.optimista)}</div>}
          </div>
        )}

        {s.automation && (
          <details data-testid="ps-auto">
            <summary className="tiny"><b>Automation Score:</b> {s.automationMin === s.automationMax ? `${fmt(s.automationMin ?? 0)}/100` : `${fmt(s.automationMin ?? 0)}–${fmt(s.automationMax ?? 100)}/100`} <span className="muted">(automatizált projekthez legalább 85 kell)</span></summary>
            <DimRows meta={s.autoMeta} dims={s.automation as Record<string, Dim>} canOverride={false} />
          </details>
        )}

        {s.pros.length > 0 && <div className="tiny"><b>Mellette:</b><ul style={{ margin: '2px 0 0 18px' }}>{s.pros.map((x, i) => <li key={i}>{x}</li>)}</ul></div>}
        {s.risks.length > 0 && <div className="tiny"><b>Kockázat:</b><ul style={{ margin: '2px 0 0 18px' }}>{s.risks.map((x, i) => <li key={i}>{x}</li>)}</ul></div>}
        {s.conflicts.length > 0 && <div className="tiny"><b>Ellentmondó források:</b><ul style={{ margin: '2px 0 0 18px' }}>{s.conflicts.map((x, i) => <li key={i}>{x}</li>)}</ul></div>}

        {s.canDecide && (
          <div className="card stack" style={{ gap: 6 }} id="dontes" data-testid="ps-card">
            <div className="tiny"><b>Döntési kártya</b> <span className="muted">(csak admin; levelet nem küld)</span></div>
            {s.card && <DecisionExtras c={s.card} s={s} busy={busy} onAccept={(d) => act({ action: 'decide', decision: d, reason: 'Elfogadom az app javaslatát.' })} />}
            <div className="row tiny" style={{ gap: 10, flexWrap: 'wrap' }}>
              <span>Profil:</span>
              {(['premium', 'automatizalt'] as const).map((pr) => (
                <label key={pr} className="checkline"><input type="radio" name={`ps-profile-${threadId}`} checked={s.profile === pr} disabled={busy} data-testid={`ps-profile-${pr}`}
                  onChange={() => act({ action: 'profile', profile: pr })} />{pr === 'premium' ? 'Prémium' : 'Automatizált (profit / emberóra)'}</label>
              ))}
            </div>
            <label className="checkline tiny"><input type="checkbox" checked={s.rightsOk} disabled={busy} data-testid="ps-rights" onChange={(e) => act({ action: 'rights', ok: e.target.checked })} />
              Jogok és szerződéses kockázatok tisztázva (elvi döntés szintjéig)</label>
            <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
              <input type="text" className="tiny" style={{ flex: 1, minWidth: 0 }} placeholder="Ha nincs üzleti adat: miért nincs (dokumentált „nincs adat”)" value={na} onChange={(e) => setNa(e.target.value)} data-testid="ps-na" />
              <button type="button" className="btn small" disabled={busy || na === s.businessNa} data-testid="ps-na-save" onClick={() => act({ action: 'business_na', text: na })}>Mentés</button>
            </div>
            <textarea rows={2} className="tiny" style={{ minHeight: 70 }} placeholder={s.gate.status === 'DONTESRE_KESZ' ? 'Indok (nem kötelező)' : 'Indok – „Kell” döntésnél kötelező, mert a kapu nem teljes'} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="ps-reason" />
            <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
              {(['kell', 'nem_kell', 'tovabbi_adat'] as Decision[]).map((d) => (
                <button key={d} type="button" className={d === 'kell' ? 'btn primary small' : 'btn small'} disabled={busy || (d === 'kell' && s.gate.status === 'QA')} data-testid={`ps-decide-${d}`}
                  onClick={() => act({ action: 'decide', decision: d, reason }, () => setReason(''))}>{DEC_LABEL[d]}</button>
              ))}
            </div>
            {s.gate.status === 'QA' && <div className="tiny muted">„Kell” csak teszt után adható (ez nem kerülhető meg).</div>}
            {['asztal', 'asztalon'].includes(s.next.key) && <NextStepBox s={s.next} threadId={threadId} inline />}
            {msg && <div className="tiny" style={{ color: 'var(--bad, #b00)' }} data-testid="ps-msg">{msg}</div>}
          </div>
        )}
        {s.decisions.length > 0 && (
          <div className="tiny" data-testid="ps-decisions"><b>Döntések</b>
            <ul style={{ margin: '2px 0 0 18px' }}>
              {s.decisions.map((d) => <li key={d.id} data-testid="ps-decision">{new Date(d.created_at).toLocaleString('hu-HU', { timeZone: 'Europe/Budapest' })} – {d.auto ? 'magától (24 óra után, az app javaslata)' : d.by_name ?? '?'}: <b>{DEC_LABEL[d.decision]}</b>
                {d.against_gate && <span className="badge b-warn">kapu nélkül, felülbírálva</span>} <span className="muted">(kapu: {GATE[d.gate_status]?.t ?? d.gate_status}; pont {shownScore(d.snapshot.scoreMin, d.snapshot.scoreMax)}, bizalom {d.snapshot.trust})</span>{d.reason && <> – {d.reason}</>}</li>)}
            </ul>
          </div>
        )}
        <div className="tiny muted">{s.source === 'app' ? 'Az app újraszámolta (változott a teszt, a pénzügyi számítás, a beállítás vagy a saját adat). ' : s.source === 'ember' && s.reason ? `Emberi módosítás: ${s.reason} ` : ''}A pontozás és a döntés levelet nem küld. A korábbi értékelések megmaradnak.</div>
      </div>
    </details>
  );
}
const ANCHOR_LABEL: Record<string, string> = {
  peersPc: 'PC-s hasonló játékok értékelésszáma', peersVr: 'VR hasonló játékok értékelésszáma',
  reviewsSteam: 'saját játékok Steam-értékelésszáma', reviewsQuest: 'saját játékok Quest-értékelésszáma', netUsdSteam: 'saját játékok Steam-nettója, USD', netUsdQuest: 'saját játékok Quest-nettója, USD',
  f2pNet12mUsd: 'F2P 12 havi bevétel, USD', wishlist: 'wishlist', profitHuf: 'Arctavia-profit, Ft', profitPerHourHuf: 'profit / emberóra, Ft',
};
