'use client';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { api } from './api';
import { SCENARIOS, SCENARIO_LABEL, computeFinance, computeMonthly, fmtHuf, sensitivity, type FinanceDefaults, type FinanceInputs, type ScenarioName } from '@/lib/finance';
import { RISK_COLOR, RISK_LABEL } from '@/lib/labels';
import { fmtDateTime } from '@/lib/time';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let lastMsg: { pid: string; msg: any; at: number } | null = null;

export type FinanceProps = {
  projectId: string; endpoint?: string; title?: string; inputs: FinanceInputs | null; version: number | null; savedAt: string | null; defaults: FinanceDefaults;
  basis: { teamMonthlyCostHuf: number | null; teamSize: number | null; hoursPerPersonMonth: number | null };
  marketEvidence: 'nincs' | 'gyenge' | 'kozepes' | 'eros'; model: 'premium' | 'f2p'; readOnly?: boolean;
  /** 12 havi bontás: a saját játékaink görbéje (BIZALMAS – csak admin kapja); 'rejtett' = nem admin, null = nincs elég saját adat */
  curve?: { shares: number[]; games: { name: string; source: 'steam' | 'import' }[] } | null | 'rejtett';
  /** Játéknál: a marketingbüdzsé naplójának összege (tervezett + lekötött + elköltött − visszatérítés); projektnél nincs. */
  marketing?: { usedHuf: number; by: { tervezett: number; lekotott: number; elkoltott: number; visszaterites: number } } | null;
};

const NUM_FIELDS = ['fxRateToHuf', 'vatPct', 'platformFeePct', 'refundPct', 'otherDeductionPct', 'guaranteedFeeHuf', 'commissionPct', 'advanceHuf', 'recoupSharePct', 'plannedHours',
  'hourlyCostHuf', 'externalCostHuf', 'reserveHuf', 'targetMarginPct', 'companyMinFeeHuf'] as const;
type NumField = (typeof NUM_FIELDS)[number];
const SC_FIELDS = { premium: [['units', 'Eladott példány (12 hó)'], ['avgPrice', 'Realizált átlagár']], f2p: [['mau', 'Havi aktív felhasználó (MAU)'], ['payerPct', 'Fizetői arány (%)'], ['spendPerPayerMonthly', 'Havi költés / fizető']] } as const;

type Form = { model: 'premium' | 'f2p'; currency: string; fxDate: string; dealStructure: FinanceInputs['dealStructure']; revenueBaseUncertain: boolean; marketingRecoupable: boolean;
  n: Record<NumField, string>; sc: Record<ScenarioName, Record<string, string>> };
const s = (x: number | null | undefined) => (x === null || x === undefined ? '' : String(x));
const toNum = (x: string) => { const t = x.replace(/\s/g, '').replace(',', '.'); return t === '' ? null : Number(t); };

function toForm(inp: FinanceInputs | null, model: 'premium' | 'f2p'): Form {
  const n = Object.fromEntries(NUM_FIELDS.map((k) => [k, s(inp?.[k] as number | null | undefined)])) as Record<NumField, string>;
  const sc = Object.fromEntries(SCENARIOS.map((name) => [name, Object.fromEntries(Object.entries(inp?.scenarios?.[name] ?? {}).map(([k, v]) => [k, s(v as number)]))])) as Form['sc'];
  return { model: inp?.model ?? model, currency: inp?.currency ?? 'EUR', fxDate: inp?.fxDate ?? '', dealStructure: inp?.dealStructure ?? 'fix_plus_pct', revenueBaseUncertain: !!inp?.revenueBaseUncertain, marketingRecoupable: !!inp?.marketingRecoupable, n, sc };
}
function toInputs(f: Form): FinanceInputs {
  const scenarios = Object.fromEntries(SCENARIOS.map((name) => [name, Object.fromEntries(SC_FIELDS[f.model].map(([k]) => [k, toNum(f.sc[name]?.[k] ?? '')]))])) as FinanceInputs['scenarios'];
  const out: FinanceInputs = { model: f.model, currency: f.currency.toUpperCase(), fxDate: f.fxDate || null, dealStructure: f.dealStructure, revenueBaseUncertain: f.revenueBaseUncertain, marketingRecoupable: f.marketingRecoupable, scenarios };
  for (const k of NUM_FIELDS) (out as Record<string, unknown>)[k] = toNum(f.n[k]);
  return out;
}

const pct = (x: number) => `${Math.round(x * 100).toLocaleString('hu-HU')}%`;

export function FinanceEditor(props: FinanceProps) {
  const router = useRouter();
  const [f, setF] = useState(() => toForm(props.inputs, props.model));
  // a mentés utáni frissítés újraépíti a komponenst – az üzenet pár másodpercig ezt is túléli
  const [msg, setMsg] = useState<{ t: 'ok' | 'bad' | 'warn'; m: string } | null>(() => (lastMsg && lastMsg.pid === props.projectId && Date.now() - lastMsg.at < 6000 ? lastMsg.msg : null));
  const [reopened] = useState(() => !!msg);   // mentés után újraépülve a szakasz nyitva marad, különben a visszaigazolás a csukott részbe kerülne
  const [busy, setBusy] = useState(false);
  const inputs = useMemo(() => toInputs(f), [f]);
  const badNumber = NUM_FIELDS.some((k) => f.n[k] !== '' && !Number.isFinite(toNum(f.n[k])));
  // a marketingköltés a játék marketingnaplójából jön (a szerver mentéskor ugyanezt írja be), a felhasználó nem írja be kézzel
  const mkHuf = props.marketing ? props.marketing.usedHuf : null;
  const calc = useMemo(() => ({ ...inputs, marketingHuf: mkHuf }), [inputs, mkHuf]);
  const res = useMemo(() => computeFinance(calc, props.defaults, props.marketEvidence), [calc, props.defaults, props.marketEvidence]);
  const sens = useMemo(() => sensitivity(calc, props.defaults), [calc, props.defaults]);
  const curve = props.curve === 'rejtett' ? undefined : props.curve;
  const monthly = useMemo(() => (props.curve === undefined || props.curve === 'rejtett' ? null : computeMonthly(calc, res, curve?.shares ?? null)), [calc, res, curve, props.curve]);
  const mkRec = f.marketingRecoupable && (mkHuf ?? 0) > 0;
  const [mScen, setMScen] = useState<ScenarioName>('alap');
  const dirty = JSON.stringify(inputs) !== JSON.stringify(props.inputs ? toInputs(toForm(props.inputs, props.model)) : null);
  const setN = (k: NumField, v: string) => setF({ ...f, n: { ...f.n, [k]: v } });
  const field = (k: NumField, label: string, hint?: string) => (
    <div className="field"><label htmlFor={'fin-' + k}>{label}</label>
      <input id={'fin-' + k} type="text" inputMode="decimal" value={f.n[k]} disabled={props.readOnly} placeholder={hint} onChange={(e) => setN(k, e.target.value)} /></div>
  );
  const b = props.basis;
  const hourlyBasis = props.defaults.hourlyCostHuf !== null && b.teamMonthlyCostHuf && b.teamSize && b.hoursPerPersonMonth
    ? `${fmtHuf(props.defaults.hourlyCostHuf)}/óra = ${fmtHuf(b.teamMonthlyCostHuf)} / (${b.teamSize} fő × ${b.hoursPerPersonMonth} óra)` : 'nincs beállítva';

  const save = async () => {
    setBusy(true); setMsg(null);
    const r = await api<{ error?: string; version?: number }>(props.endpoint ?? `/api/projects/${props.projectId}/finance`, 'PUT', { inputs, expectedVersion: props.version });
    setBusy(false);
    if (r.status === 409) return setMsg({ t: 'warn', m: (r.data?.error ?? 'Közben valaki más is mentett.') + ' Frissítsd az oldalt, és nézd át újra.' });
    if (!r.ok) return setMsg({ t: 'bad', m: r.data?.error ?? 'Mentés sikertelen.' });
    const ok = { t: 'ok', m: `Elemzés mentve (${r.data.version}. verzió).` } as const;
    lastMsg = { pid: props.projectId, msg: ok, at: Date.now() };
    setMsg(ok);
    router.refresh();
  };

  const alap = res.scenarios.alap;
  return (
    <section className="stack" data-testid="finance">
      <h2 className="section-title">{props.title ?? 'Pénzügyi elemzés'}</h2>
      <div className="card stack" data-testid="finance-result">
        <div className="row"><span className="badge" style={{ color: RISK_COLOR[res.risk.level] }} data-testid="risk-badge">{RISK_LABEL[res.risk.level]}</span>
          <span className="spacer" /><span className="tiny muted">{props.version ? `${props.version}. verzió · ${fmtDateTime(props.savedAt)}` : 'Még nincs mentett elemzés'}{dirty ? ' · nem mentett módosítás' : ''}</span></div>
        <dl className="kv">
          <dt>Várható Arctavia-bevétel (alap)</dt><dd data-testid="fin-revenue">{alap ? fmtHuf(alap.arctaviaTotalHuf) : 'Adat hiányzik'}</dd>
          <dt>Fedezet (alap)</dt><dd data-testid="fin-margin" style={{ color: alap && alap.marginHuf < 0 ? 'var(--bad)' : undefined }}>{alap ? `${fmtHuf(alap.marginHuf)}${alap.marginPct !== null ? ` (${Math.round(alap.marginPct * 100)}%)` : ''}` : 'Adat hiányzik'}</dd>
          <dt>Minimum ügynöki díj</dt><dd data-testid="fin-minfee">{res.minFee.minFeeHuf !== null ? fmtHuf(res.minFee.minFeeHuf) : 'Adat hiányzik'}</dd>
          <dt>Javasolt minimum</dt><dd>{res.minFee.recommendedHuf !== null ? `${fmtHuf(res.minFee.recommendedHuf)}${res.minFee.recommendedBasis === 'ceges_minimum' ? ' (céges minimum)' : ''}` : 'Adat hiányzik'}</dd>
          {res.breakEvenUnits !== null && <><dt>Nullszalda (alap ár)</dt><dd>{res.breakEvenUnits.toLocaleString('hu-HU')} példány</dd></>}
          {alap && alap.roiPct !== null && <><dt>Megtérülés (ROI, alap)</dt><dd data-testid="fin-roi" style={{ color: alap.roiPct < 0 ? 'var(--bad)' : undefined }}>{pct(alap.roiPct)}</dd></>}
          {alap && alap.profitPerHourHuf !== null && <><dt>Fedezet / emberóra (alap)</dt><dd data-testid="fin-pph">{fmtHuf(alap.profitPerHourHuf)}</dd></>}
        </dl>
        {res.minFee.baseCostHuf !== null && (
          <p className="tiny muted" style={{ margin: 0 }}>Képlet: (órák × óraköltség + külső költség + tartalék{(mkHuf ?? 0) > 0 ? ' + marketing' : ''}) / (1 − célfedezet) = ({fmtHuf(res.minFee.hoursCostHuf)} + {fmtHuf(res.minFee.externalCostHuf)} + {fmtHuf(res.minFee.reserveHuf)}{(mkHuf ?? 0) > 0 ? ` + ${fmtHuf(mkHuf)}` : ''}){res.minFee.targetMarginPct !== null ? ` / (1 − ${res.minFee.targetMarginPct}%)` : ' / (1 − célfedezet: nincs megadva)'}</p>
        )}
        {res.risk.reasons.length > 0 && <div><div className="small bold">Miért kockázatos?</div><ul className="small" data-testid="risk-reasons" style={{ margin: '4px 0', paddingLeft: 18 }}>{res.risk.reasons.map((r) => <li key={r}>{r}</li>)}</ul></div>}
        {res.risk.conditions.length > 0 && <div><div className="small bold">Feltételek a továbblépéshez</div><ul className="small" style={{ margin: '4px 0', paddingLeft: 18 }}>{res.risk.conditions.map((r) => <li key={r}>{r}</li>)}</ul></div>}
        {res.missing.length > 0 && <div className="alert warn small">Hiányzó adat: {res.missing.join(', ')}.</div>}
        {res.errors.length > 0 && <div className="alert bad small" role="alert">{res.errors.join(' ')}</div>}
        {res.assumptions.length > 0 && <details className="box"><summary className="small">Feltételezések ({res.assumptions.length})</summary><ul className="tiny muted" style={{ paddingLeft: 18 }}>{res.assumptions.map((a) => <li key={a}>{a}</li>)}</ul></details>}
        <div style={{ overflowX: 'auto' }}>
          <table className="fin"><thead><tr><th>Forgatókönyv</th>{SCENARIOS.map((n) => <th key={n}>{SCENARIO_LABEL[n]}</th>)}</tr></thead>
            <tbody>
              <tr><td colSpan={4} className="tiny muted">A játék bevétele</td></tr>
              {([['Bruttó fogyasztói bevétel', 'grossConsumerHuf'], ['Nettó bevételi alap (platformdíj, visszatérítés után)', 'netBaseHuf'], ['A fejlesztőnél marad', 'developerNetHuf']] as const).map(([l, k]) => (
                <tr key={k}><td>{l}</td>{SCENARIOS.map((n) => <td key={n} className="num">{res.scenarios[n] ? fmtHuf(res.scenarios[n]![k]) : '—'}</td>)}</tr>
              ))}
              <tr><td colSpan={4} className="tiny muted">Az Arctavia eredménye</td></tr>
              {([...((mkHuf ?? 0) > 0 ? [['Marketingköltés (a közvetlen költségben)', 'marketingHuf']] as const : []), ...(mkRec ? [['Marketing megtérülése (elsőként)', 'marketingRecoupHuf']] as const : []),
                ...(f.dealStructure === 'funded_recoup' ? [['Finanszírozás (kiadás)', 'advanceHuf'], ['Megtérülés (recoup)', 'recoupHuf']] as const : [])]).map(([l, k]) => (
                <tr key={k}><td>{l}</td>{SCENARIOS.map((n) => <td key={n} className="num">{res.scenarios[n] ? fmtHuf(res.scenarios[n]![k]) : '—'}</td>)}</tr>
              ))}
              {([[f.dealStructure === 'funded_recoup' ? 'Külön szolgáltatási díj' : 'Garantált / fix díj', 'guaranteedHuf'], [f.dealStructure === 'funded_recoup' ? 'Részesedés a megtérülés után' : 'Változó rész (revshare)', 'variableHuf'], ['Arctavia bevétele összesen', 'arctaviaTotalHuf'], ['Közvetlen költség' + (f.dealStructure === 'funded_recoup' ? ' + finanszírozás' : ''), 'directCostHuf'], ['Hozzájárulási eredmény (fedezet)', 'marginHuf']] as const).map(([l, k]) => (
                <tr key={k}><td>{l}</td>{SCENARIOS.map((n) => <td key={n} className="num">{res.scenarios[n] ? fmtHuf(res.scenarios[n]![k]) : '—'}</td>)}</tr>
              ))}
              <tr><td>Megtérülés (ROI = fedezet / közvetlen költség)</td>{SCENARIOS.map((n) => <td key={n} className="num">{res.scenarios[n]?.roiPct != null ? pct(res.scenarios[n]!.roiPct!) : '—'}</td>)}</tr>
              <tr><td>Fedezet / tervezett emberóra</td>{SCENARIOS.map((n) => <td key={n} className="num">{res.scenarios[n]?.profitPerHourHuf != null ? fmtHuf(res.scenarios[n]!.profitPerHourHuf!) : '—'}</td>)}</tr>
            </tbody></table>
        </div>
        {sens.length > 0 && (
          <details className="box" data-testid="fin-sensitivity"><summary className="small">Érzékenység: mi van, ha… (alap forgatókönyv)</summary>
            <p className="tiny muted" style={{ margin: '4px 0' }}>Egyszerre egy dolgot változtat 20%-kal, a többi marad; a teljes számítás (szerződés, megtérülés) újrafut. Alap fedezet: {alap ? fmtHuf(alap.marginHuf) : '—'}.</p>
            <div style={{ overflowX: 'auto' }}><table className="fin"><thead><tr><th>Változás</th><th>Fedezet</th><th>Eltérés</th><th>ROI</th></tr></thead>
              <tbody>{sens.map((r) => (
                <tr key={r.key}><td>{r.label}</td>
                  <td className="num" style={{ color: r.marginHuf !== null && r.marginHuf < 0 ? 'var(--bad)' : undefined }}>{r.marginHuf !== null ? fmtHuf(r.marginHuf) : '—'}</td>
                  <td className="num">{r.deltaHuf !== null ? `${r.deltaHuf > 0 ? '+' : ''}${fmtHuf(r.deltaHuf)}` : '—'}</td>
                  <td className="num">{r.roiPct !== null ? pct(r.roiPct) : '—'}</td></tr>))}</tbody></table></div>
          </details>
        )}
      </div>


      {props.curve === 'rejtett' && (
        <p className="tiny muted" data-testid="fin-monthly-hidden" style={{ margin: 0 }}>A 12 havi bontás a saját eladási adatainkból készül (bizalmas) – csak admin látja.</p>
      )}
      {monthly && (
        <details className="box card" data-testid="fin-monthly"><summary>12 havi bontás{monthly.status === 'ok' && monthly.scenarios[mScen]?.breakEvenMonth !== undefined ? ` · ${monthly.scenarios[mScen]?.breakEvenMonth === null ? 'a 12 hónapon belül nem térül meg' : monthly.scenarios[mScen]?.breakEvenMonth === 0 ? 'indulásra pozitív' : `megtérül a ${monthly.scenarios[mScen]?.breakEvenMonth}. hónapban`}` : ''}</summary>
          <div className="stack" style={{ marginTop: 8 }}>
            <p className="tiny muted" style={{ margin: 0 }} data-testid="fin-monthly-note">{monthly.note}{curve && monthly.status === 'ok' && inputs.model !== 'f2p' ? ` Alapja: ${curve.games.map((g) => g.name).join(', ')} (${curve.games.length} játék).` : ''}</p>
            {monthly.status === 'ok' && (<>
              <div className="row">{SCENARIOS.map((n) => <button key={n} type="button" className={`btn small ${mScen === n ? 'primary' : 'ghost'}`} onClick={() => setMScen(n)} data-testid={`fin-monthly-${n}`}>{SCENARIO_LABEL[n]}</button>)}</div>
              {monthly.scenarios[mScen] ? (
                <div style={{ overflowX: 'auto' }}>
                  <table className="fin" data-testid="fin-monthly-table"><thead><tr><th>Hónap</th><th>Arány</th><th>Nettó alap</th>{mkRec && <><th>Marketing megtérült</th><th>Marketing hátra</th></>}{inputs.dealStructure === 'funded_recoup' && <><th>Megtérült</th><th>Még hátra</th></>}<th>Arctavia</th><th>Költség</th><th>Halmozott</th></tr></thead>
                    <tbody>{monthly.scenarios[mScen]!.rows.map((r) => (
                      <tr key={r.month} data-testid="fin-monthly-row"><td>{r.month === 0 ? 'Indulás' : `${r.month}.`}</td><td className="num">{r.month === 0 ? '—' : `${(r.share * 100).toFixed(1)}%`}</td><td className="num">{fmtHuf(r.netBaseHuf)}</td>
                        {mkRec && <><td className="num">{fmtHuf(r.mktRecoupHuf)}</td><td className="num">{fmtHuf(r.mktLeftHuf)}</td></>}
                        {inputs.dealStructure === 'funded_recoup' && <><td className="num">{fmtHuf(r.recoupHuf)}</td><td className="num">{fmtHuf(r.recoupLeftHuf)}</td></>}
                        <td className="num">{fmtHuf(r.arctaviaHuf)}</td><td className="num">{r.costHuf ? fmtHuf(-r.costHuf) : '—'}</td>
                        <td className="num" style={{ color: r.cumulativeHuf < 0 ? 'var(--bad)' : undefined }}>{fmtHuf(r.cumulativeHuf)}</td></tr>))}</tbody></table>
                </div>) : <p className="small muted">Ehhez a forgatókönyvhöz nincs adat.</p>}
              {monthly.warnings.length > 0 && <ul className="tiny muted" style={{ paddingLeft: 18, margin: 0 }} data-testid="fin-monthly-warnings">{monthly.warnings.map((w) => <li key={w}>{w}</li>)}</ul>}
            </>)}
          </div>
        </details>
      )}
      {!props.readOnly && (
        <details className="box card" open={!props.version || reopened}><summary>Bemenetek szerkesztése</summary>
          <div className="stack" style={{ marginTop: 8 }}>
            <div className="grid2">
              <div className="field"><label htmlFor="fin-model">Üzleti modell</label>
                <select id="fin-model" value={f.model} onChange={(e) => setF({ ...f, model: e.target.value as Form['model'] })}><option value="premium">Prémium</option><option value="f2p">F2P</option></select></div>
              <div className="field"><label htmlFor="fin-cur">Játék pénzneme</label><input id="fin-cur" type="text" maxLength={3} value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value.toUpperCase() })} /></div>
            </div>
            {f.currency.toUpperCase() !== 'HUF' && <div className="grid2">{field('fxRateToHuf', `Árfolyam (1 ${f.currency} = ? Ft)`)}
              <div className="field"><label htmlFor="fin-fxd">Árfolyam dátuma</label><input id="fin-fxd" type="date" value={f.fxDate} onChange={(e) => setF({ ...f, fxDate: e.target.value })} /></div></div>}
            <div className="lbl">Forgatókönyvek (12 hónap)</div>
            {SCENARIOS.map((n) => (
              <div key={n} className="card" style={{ padding: 8 }}><div className="small bold">{SCENARIO_LABEL[n]}</div>
                <div className="grid2">{SC_FIELDS[f.model].map(([k, l]) => (
                  <div key={k} className="field"><label htmlFor={`sc-${n}-${k}`}>{l}</label>
                    <input id={`sc-${n}-${k}`} type="text" inputMode="decimal" value={f.sc[n]?.[k] ?? ''} onChange={(e) => setF({ ...f, sc: { ...f.sc, [n]: { ...f.sc[n], [k]: e.target.value } } })} /></div>))}</div>
              </div>
            ))}
            <div className="grid2">{field('vatPct', 'ÁFA az árban (%)', '0')}{field('platformFeePct', 'Platformdíj (%)', `${props.defaults.platformFeePct ?? '—'} (beállítás)`)}</div>
            <div className="grid2">{field('refundPct', 'Visszatérítés (%)', '0')}{field('otherDeductionPct', 'Egyéb levonás (%)', '0')}</div>
            <div className="field"><label htmlFor="fin-deal">Díjstruktúra</label>
              <select id="fin-deal" value={f.dealStructure} onChange={(e) => setF({ ...f, dealStructure: e.target.value as Form['dealStructure'] })}>
                <option value="fix_plus_pct">Fix díjas launch-pilot (+ opcionális %, összeadódik)</option><option value="min_guarantee_recoup">Revshare garantált minimummal (a minimum beszámít)</option>
                <option value="funded_recoup">Finanszírozott kiadás (előleg megtérülése, utána revshare)</option></select></div>
            {f.dealStructure === 'funded_recoup' && <div className="grid2">{field('advanceHuf', 'Finanszírozás / előleg (Ft)')}{field('recoupSharePct', 'Megtérülésig a nettó bevétel része (%)', '100')}</div>}
            <div className="grid2">{field('guaranteedFeeHuf', f.dealStructure === 'funded_recoup' ? 'Külön szolgáltatási díj (Ft)' : 'Garantált / fix díj (Ft)')}{field('commissionPct', f.dealStructure === 'funded_recoup' ? 'Részesedés a megtérülés után (%)' : 'Revshare a nettó alapból (%)')}</div>
            <label className="checkline small"><input type="checkbox" checked={f.revenueBaseUncertain} onChange={(e) => setF({ ...f, revenueBaseUncertain: e.target.checked })} />A szerződéses bevételi alap bizonytalan</label>
            <div className="grid2">{field('plannedHours', 'Tervezett órák')}{field('hourlyCostHuf', 'Óraköltség (Ft)', props.defaults.hourlyCostHuf ? `${Math.round(props.defaults.hourlyCostHuf)} (beállítás)` : '')}</div>
            <p className="tiny muted" style={{ margin: 0 }}>Beállított óraköltség: {hourlyBasis}.</p>
            <div className="grid2">{field('externalCostHuf', 'Külső költség (Ft)', '0')}{field('reserveHuf', 'Tartalék (Ft)', '0')}</div>
            {props.marketing && (
              <div className="box stack" data-testid="fin-marketing" style={{ gap: 4 }}>
                <div className="small"><b>Marketingköltés: {fmtHuf(props.marketing.usedHuf)}</b> <span className="muted">– a Marketingbüdzsé tételeiből (minden hónap)</span></div>
                <div className="tiny muted">Tervezett {fmtHuf(props.marketing.by.tervezett)} · lekötött {fmtHuf(props.marketing.by.lekotott)} · elköltött {fmtHuf(props.marketing.by.elkoltott)} · visszatérítés {fmtHuf(props.marketing.by.visszaterites)}. A jóváhagyásra váró, elutasított és visszavont tétel nem számít. Ne írd be a külső költségbe is.</div>
                <label className="checkline small"><input type="checkbox" checked={f.marketingRecoupable} onChange={(e) => setF({ ...f, marketingRecoupable: e.target.checked })} data-testid="fin-mk-recoup" />A szerződés szerint a marketingköltés elsőként megtérül a bevételből</label>
              </div>
            )}
            <div className="grid2">{field('targetMarginPct', 'Célfedezet (%)', props.defaults.targetMarginPct !== null ? `${props.defaults.targetMarginPct} (beállítás)` : 'nincs beállítva')}
              {field('companyMinFeeHuf', 'Céges minimumdíj (Ft)', props.defaults.companyMinFeeHuf !== null ? `${props.defaults.companyMinFeeHuf} (beállítás)` : 'nincs beállítva')}</div>
            {badNumber && <div className="alert bad small">Valamelyik mezőben nem szám szerepel.</div>}
            {msg && <div className={`alert ${msg.t} small`} role="status">{msg.m}</div>}
            <button className="btn primary" disabled={busy || badNumber || res.errors.length > 0 || !dirty} onClick={save} data-testid="finance-save">{busy ? 'Mentés…' : 'Elemzés mentése új verzióként'}</button>
            <p className="tiny muted" style={{ margin: 0 }}>Az eredmény a bevitel közben azonnal újraszámolódik; mentéskor a szerver is újraszámolja. Az AI nem számol pénzügyi értéket.</p>
          </div>
        </details>
      )}
    </section>
  );
}
