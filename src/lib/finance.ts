/**
 * Bevétel-, díj- és fedezetszámítás – determinisztikus, tiszta függvények (nincs AI, nincs I/O).
 * Minden Arctavia-oldali összeg HUF-ban; a játék bevétele a megadott pénznemben, árfolyammal átváltva.
 */

export type Scenario = {
  units?: number | null;              // prémium: eladott példány (12 hó)
  avgPrice?: number | null;           // prémium: realizált átlagár (akciókkal), a játék pénznemében
  mau?: number | null;                // F2P: átlagos havi aktív felhasználó
  payerPct?: number | null;           // F2P: fizetői arány (%)
  spendPerPayerMonthly?: number | null; // F2P: egy fizetőre jutó havi költés
};
export type ScenarioName = 'pesszimista' | 'alap' | 'optimista';
export const SCENARIOS: ScenarioName[] = ['pesszimista', 'alap', 'optimista'];
export const SCENARIO_LABEL: Record<ScenarioName, string> = { pesszimista: 'Pesszimista', alap: 'Alap', optimista: 'Optimista' };

export type FinanceInputs = {
  model: 'premium' | 'f2p';
  currency: string;                    // pl. USD, EUR, HUF
  fxRateToHuf?: number | null;         // 1 egység = ? HUF
  fxDate?: string | null;              // árfolyam dátuma (YYYY-MM-DD)
  scenarios: Record<ScenarioName, Scenario>;
  vatPct?: number | null;              // ha az ár ÁFA-t tartalmaz
  platformFeePct?: number | null;      // üres → beállítás (alapérték 30%)
  refundPct?: number | null;
  otherDeductionPct?: number | null;   // szerződés szerinti egyéb levonás
  /**
   * fix_plus_pct: fix díjas launch-pilot (+ opcionális %), összeadódik
   * min_guarantee_recoup: revshare garantált minimummal – a garantált díj a részesedésbe beszámít (a kettő közül a nagyobb)
   * funded_recoup: finanszírozott kiadás – az Arctavia előleget ad, ami a nettó bevételből térül meg (recoup), utána revshare
   */
  dealStructure: 'fix_plus_pct' | 'min_guarantee_recoup' | 'funded_recoup';
  advanceHuf?: number | null;          // finanszírozott kiadás: az Arctavia által adott előleg / finanszírozás
  recoupSharePct?: number | null;      // a nettó bevétel ekkora része megy a megtérülésig az Arctaviához (alap: 100%)
  guaranteedFeeHuf?: number | null;    // garantált díj
  commissionPct?: number | null;       // változó jutalék / bevételrészesedés a nettó bevételi alapból
  revenueBaseUncertain?: boolean;      // bizonytalan szerződéses bevételi alap
  plannedHours?: number | null;
  hourlyCostHuf?: number | null;       // üres → beállítás
  externalCostHuf?: number | null;
  reserveHuf?: number | null;          // külön becsült tartalék
  targetMarginPct?: number | null;     // üres → beállítás
  companyMinFeeHuf?: number | null;    // üres → beállítás
};

export type FinanceDefaults = {
  hourlyCostHuf: number | null;
  platformFeePct: number | null;
  targetMarginPct: number | null;
  companyMinFeeHuf: number | null;
};

export type ScenarioResult = {
  grossConsumer: number; grossConsumerHuf: number; netBaseHuf: number;
  guaranteedHuf: number; variableHuf: number; arctaviaTotalHuf: number;
  recoupHuf: number; recouped: boolean | null; advanceHuf: number; developerNetHuf: number;
  directCostHuf: number; marginHuf: number; marginPct: number | null;
};

export type FinanceResult = {
  errors: string[];        // érvénytelen bemenet
  missing: string[];       // kritikus adathiány
  assumptions: string[];   // nem megadott, 0-nak vett vagy beállításból vett érték
  scenarios: Record<ScenarioName, ScenarioResult | null>;
  minFee: {
    status: 'ok' | 'adat_hianyzik';
    hoursCostHuf: number | null; externalCostHuf: number; reserveHuf: number; baseCostHuf: number | null;
    targetMarginPct: number | null; minFeeHuf: number | null; companyMinFeeHuf: number | null;
    recommendedHuf: number | null; recommendedBasis: 'szamitott' | 'ceges_minimum' | null;
  };
  risk: { level: 'rendben' | 'kockazatos' | 'adat_hianyzik'; reasons: string[]; conditions: string[] };
  breakEvenUnits: number | null;   // alap forgatókönyv: hány példány kell a nullszaldóhoz (prémium)
};

const num = (x: unknown): number | null => (typeof x === 'number' && Number.isFinite(x) ? x : null);
const pctOk = (x: number | null, max = 100) => x === null || (x >= 0 && x < max);

export function computeFinance(inp: FinanceInputs, def: FinanceDefaults, marketEvidence: 'nincs' | 'gyenge' | 'kozepes' | 'eros' = 'nincs'): FinanceResult {
  const errors: string[] = [];
  const missing: string[] = [];
  const assumptions: string[] = [];

  // ---------- Bemenetek feloldása és ellenőrzése ----------
  const cur = (inp.currency || 'HUF').toUpperCase();
  let fx = cur === 'HUF' ? 1 : num(inp.fxRateToHuf);
  if (cur !== 'HUF') {
    if (fx === null) missing.push(`Árfolyam (${cur} → HUF)`);
    else if (fx <= 0) { errors.push('Az árfolyam legyen pozitív.'); fx = null; }
    if (!inp.fxDate) missing.push('Az árfolyam dátuma');
  }
  const vat = num(inp.vatPct) ?? 0; if (num(inp.vatPct) === null) assumptions.push('ÁFA nincs megadva → az ár ÁFA nélkülinek tekintve (0%).');
  let platform = num(inp.platformFeePct);
  if (platform === null) { platform = def.platformFeePct; if (platform !== null) assumptions.push(`Platformdíj a beállításból: ${platform}%.`); else missing.push('Platformdíj'); }
  const refund = num(inp.refundPct) ?? 0; if (num(inp.refundPct) === null) assumptions.push('Visszatérítés nincs megadva → 0%.');
  const other = num(inp.otherDeductionPct) ?? 0;
  for (const [label, v, max] of [['ÁFA', vat, 1000], ['Platformdíj', platform, 100], ['Visszatérítés', refund, 100], ['Egyéb levonás', other, 100]] as [string, number | null, number][]) {
    if (!pctOk(v, max)) errors.push(`${label}: 0 és ${max} közötti százalék kell.`);
  }
  const commission = num(inp.commissionPct);
  if (commission !== null && (commission < 0 || commission > 100)) errors.push('Jutalék: 0 és 100 közötti százalék kell.');
  const guaranteed = num(inp.guaranteedFeeHuf);
  if (guaranteed !== null && guaranteed < 0) errors.push('A garantált díj nem lehet negatív.');
  const funded = inp.dealStructure === 'funded_recoup';
  const advance = funded ? num(inp.advanceHuf) : null;
  const recoupShare = funded ? (num(inp.recoupSharePct) ?? 100) : 100;
  if (funded) {
    if (advance === null) missing.push('Finanszírozás / előleg összege');
    else if (advance < 0) errors.push('Az előleg nem lehet negatív.');
    if (num(inp.recoupSharePct) === null) assumptions.push('Megtérülésig a nettó bevétel 100%-a az Arctaviáé (recoup-arány nincs megadva).');
    else if (recoupShare <= 0 || recoupShare > 100) errors.push('A recoup-arány 0-nál nagyobb és legfeljebb 100% legyen.');
    if (commission === null) missing.push('Arctavia részesedése a megtérülés után (%)');
    if (guaranteed) assumptions.push('A garantált díj itt külön szolgáltatási díj: nem számít bele a megtérülésbe, és a megtérülés sem csökkenti (nincs kétszeres elszámolás).');
  } else if (guaranteed === null && commission === null) missing.push('Arctavia díjazása (garantált díj vagy jutalék)');

  const hours = num(inp.plannedHours);
  if (hours === null) missing.push('Tervezett órák');
  else if (hours < 0) errors.push('A tervezett órák száma nem lehet negatív.');
  let hourly = num(inp.hourlyCostHuf);
  if (hourly === null) { hourly = def.hourlyCostHuf; if (hourly !== null) assumptions.push(`Óraköltség a beállításból: ${Math.round(hourly).toLocaleString('hu-HU')} Ft/óra.`); else missing.push('Belső óraköltség'); }
  const external = num(inp.externalCostHuf) ?? 0;
  const reserve = num(inp.reserveHuf) ?? 0;
  if (external < 0 || reserve < 0) errors.push('A költség és a tartalék nem lehet negatív.');
  let target = num(inp.targetMarginPct);
  if (target === null) target = def.targetMarginPct;
  if (target === null) missing.push('Célfedezet (%)');
  else if (target < 0 || target >= 100) { errors.push('A célfedezet 0 és 100 közé essen (100% nem lehet).'); target = null; }
  const companyMin = num(inp.companyMinFeeHuf) ?? def.companyMinFeeHuf;

  // ---------- Költség és minimum díj ----------
  const hoursCost = hours !== null && hourly !== null ? hours * hourly : null;
  const baseCost = hoursCost !== null ? hoursCost + external + reserve : null;
  const minFee = baseCost !== null && target !== null ? baseCost / (1 - target / 100) : null;
  let recommended: number | null = null;
  let basis: 'szamitott' | 'ceges_minimum' | null = null;
  if (minFee !== null) {
    if (companyMin !== null && companyMin > minFee) { recommended = companyMin; basis = 'ceges_minimum'; }
    else { recommended = minFee; basis = 'szamitott'; }
  }

  // ---------- Forgatókönyvek ----------
  const netFactor = (1 - refund / 100) / (1 + vat / 100) * (1 - (platform ?? 0) / 100) * (1 - other / 100);
  const scen = {} as Record<ScenarioName, ScenarioResult | null>;
  for (const name of SCENARIOS) {
    const s = inp.scenarios?.[name] ?? {};
    let gross: number | null = null;
    if (inp.model === 'premium') {
      const u = num(s.units), p = num(s.avgPrice);
      if (u !== null && p !== null) { if (u < 0 || p < 0) errors.push(`${SCENARIO_LABEL[name]}: negatív érték.`); else gross = u * p; }
    } else {
      const m = num(s.mau), pr = num(s.payerPct), sp = num(s.spendPerPayerMonthly);
      if (m !== null && pr !== null && sp !== null) {
        if (m < 0 || sp < 0 || pr < 0 || pr > 100) errors.push(`${SCENARIO_LABEL[name]}: érvénytelen F2P-érték.`);
        else gross = m * (pr / 100) * sp * 12;
      }
    }
    if (gross === null) { if (name === 'alap') missing.push('Alap forgatókönyv bevételi adatai'); scen[name] = null; continue; }
    if (fx === null || platform === null) { scen[name] = null; continue; }
    const grossHuf = gross * fx;
    const netBase = grossHuf * netFactor;
    const g = guaranteed ?? 0;
    let total: number, variableShown: number, recoup = 0, recouped: boolean | null = null, shareBase = netBase;
    if (funded) {
      // recoup-sorrend: a nettó bevétel recoup-aránya az előleg megtérüléséig az Arctaviáé, utána a részesedés a maradékból
      const adv = advance ?? 0, rs = recoupShare / 100;
      const consumed = rs > 0 ? Math.min(netBase, adv / rs) : netBase;
      recoup = Math.min(adv, netBase * rs);
      recouped = adv === 0 || netBase * rs >= adv;
      shareBase = Math.max(0, netBase - consumed);
      variableShown = commission !== null ? shareBase * (commission / 100) : 0;
      total = recoup + variableShown + g;
    } else {
      const variable = commission !== null ? netBase * (commission / 100) : 0;
      // fix + %: összeadódik; garantált minimum: a jutalékba beszámít (a kettő közül a nagyobb)
      total = inp.dealStructure === 'fix_plus_pct' ? g + variable : Math.max(g, variable);
      variableShown = inp.dealStructure === 'fix_plus_pct' ? variable : Math.max(0, total - g);
    }
    const adv = funded ? (advance ?? 0) : 0;
    const direct = (baseCost ?? 0) + adv;                 // a finanszírozás kiadás, a megtérülés bevétel
    const margin = total - direct;
    // a fejlesztőnél marad: a nettó alap mínusz az Arctavia részesedése (a külön díjat a fejlesztő a saját zsebéből fizeti, nem a bevételből)
    const developerNet = netBase - (total - g) + (funded ? adv : 0);
    scen[name] = {
      grossConsumer: gross, grossConsumerHuf: grossHuf, netBaseHuf: netBase, guaranteedHuf: g, variableHuf: variableShown,
      arctaviaTotalHuf: total, directCostHuf: direct, marginHuf: margin, marginPct: total > 0 ? margin / total : null,
      recoupHuf: recoup, recouped, advanceHuf: adv, developerNetHuf: developerNet,
    };
  }

  // Nullszalda az alap forgatókönyv átlagárával (prémium, ha van jutalék)
  let breakEvenUnits: number | null = null;
  const alapIn = inp.scenarios?.alap ?? {};
  if (funded) {
    // darabonként: megtérülésig rs × nettó/db az Arctaviáé, utána commission × nettó/db
    if (inp.model === 'premium' && baseCost !== null && fx !== null && platform !== null && num(alapIn.avgPrice) && advance !== null) {
      const perUnit = num(alapIn.avgPrice)! * fx * netFactor, rs = recoupShare / 100;
      const need = advance + baseCost - (guaranteed ?? 0);
      if (need <= 0) breakEvenUnits = 0;
      else if (perUnit > 0 && rs > 0) {
        const recoupUnits = advance / (rs * perUnit);
        if (need <= advance) breakEvenUnits = Math.ceil(need / (rs * perUnit));
        else if (commission) breakEvenUnits = Math.ceil(recoupUnits + (need - advance) / ((commission / 100) * perUnit));
      }
    }
  } else if (inp.model === 'premium' && baseCost !== null && commission && fx !== null && platform !== null && num(alapIn.avgPrice)) {
    const perUnit = num(alapIn.avgPrice)! * fx * netFactor * (commission / 100);
    const g = guaranteed ?? 0;
    const need = inp.dealStructure === 'fix_plus_pct' ? baseCost - g : baseCost;
    if (perUnit > 0) breakEvenUnits = need <= 0 ? 0 : Math.ceil(need / perUnit);
    if (inp.dealStructure === 'min_guarantee_recoup' && g >= baseCost) breakEvenUnits = 0;
  }

  // ---------- Kockázat ----------
  const reasons: string[] = [];
  const conditions: string[] = [];
  const base = scen.alap, pess = scen.pesszimista, opt = scen.optimista;
  if (base && base.marginHuf < 0) {
    reasons.push(`Az alap forgatókönyvben negatív az Arctavia-fedezet (${fmtHuf(base.marginHuf)}).`);
    if (breakEvenUnits !== null) conditions.push(`Az alap átlagárral legalább ${breakEvenUnits.toLocaleString('hu-HU')} eladott példány kell a nullszaldóhoz.`);
  }
  // a nem garantált részesedés nem fedezheti a garantált minimumot
  if (minFee !== null && !funded) {
    const g = guaranteed ?? 0;
    if (g < minFee) {
      reasons.push(`A garantált díj (${fmtHuf(g)}) a minimum ügynöki díj (${fmtHuf(minFee)}) alatt van; a nem garantált részesedés ezt nem pótolja.`);
      conditions.push(`Garantált díj legalább ${fmtHuf(recommended ?? minFee)}${basis === 'ceges_minimum' ? ' (céges minimum)' : ''}.`);
    }
  }
  if (funded && base && base.recouped === false) {
    reasons.push(`Az alap forgatókönyvben nem térül meg a finanszírozás (megtérül: ${fmtHuf(base.recoupHuf)} / ${fmtHuf(base.advanceHuf)}).`);
    if (breakEvenUnits !== null) conditions.push(`Az alap átlagárral legalább ${breakEvenUnits.toLocaleString('hu-HU')} eladott példány kell a nullszaldóhoz (előleg + költség).`);
  }
  if (marketEvidence === 'nincs' || marketEvidence === 'gyenge') {
    reasons.push(marketEvidence === 'nincs' ? 'Nincs piaci bizonyíték.' : 'Gyenge a piaci bizonyíték.');
    conditions.push('Összehasonlítható címek, wishlist- vagy eladási adat a partnertől.');
  }
  if (inp.revenueBaseUncertain) {
    reasons.push('Bizonytalan a szerződéses bevételi alap.');
    conditions.push('A bevételi alap (bruttó/nettó, levonások) rögzítése a szerződésben.');
  }
  if (base && opt && opt.marginHuf > 0 && (base.marginHuf <= 0 || base.marginHuf < 0.25 * opt.marginHuf)) {
    reasons.push('A megtérülés erősen az optimista forgatókönyvtől függ.');
  }
  if (pess && pess.marginHuf < 0 && base && base.marginHuf >= 0 && !reasons.length) {
    // csak tájékoztatás, nem önálló kockázat
    assumptions.push('A pesszimista forgatókönyvben negatív a fedezet.');
  }
  const critical = missing.length > 0 || errors.length > 0;
  const level: FinanceResult['risk']['level'] = critical && !reasons.length ? 'adat_hianyzik' : reasons.length ? 'kockazatos' : critical ? 'adat_hianyzik' : 'rendben';

  return {
    errors, missing, assumptions, scenarios: scen, breakEvenUnits,
    minFee: {
      status: minFee === null ? 'adat_hianyzik' : 'ok', hoursCostHuf: hoursCost, externalCostHuf: external, reserveHuf: reserve,
      baseCostHuf: baseCost, targetMarginPct: target, minFeeHuf: minFee, companyMinFeeHuf: companyMin,
      recommendedHuf: recommended, recommendedBasis: basis,
    },
    risk: { level, reasons, conditions },
  };
}

export function fmtHuf(x: number | null | undefined): string {
  if (x === null || x === undefined || !Number.isFinite(x)) return '—';
  return Math.round(x).toLocaleString('hu-HU') + ' Ft';
}

// -------------------------------------------------------------------------------------------
// Rangsor: visszakövethető, szerkeszthető súlyozás
// -------------------------------------------------------------------------------------------
export type Weights = { fedezet: number; kockazat: number; illeszkedes: number; kapacitas: number; esely: number };
export const DEFAULT_WEIGHTS: Weights = { fedezet: 35, kockazat: 25, illeszkedes: 15, kapacitas: 10, esely: 15 };
export const WEIGHT_LABEL: Record<keyof Weights, string> = {
  fedezet: 'Várható Arctavia-fedezet', kockazat: 'Kockázat', illeszkedes: 'Stratégiai illeszkedés', kapacitas: 'Szükséges kapacitás', esely: 'Megállapodás esélye',
};
export type Decision = 'Tárgyaljuk' | 'Kérjünk adatot' | 'Csak feltételekkel' | 'Tegyük félre';
export type RankInput = { id: string; finance: FinanceResult; hours: number | null; strategicFit: number | null; dealProbability: number | null };
export type RankOutput = { id: string; score: number; parts: { key: keyof Weights; value: number; points: number; note: string }[]; mainReason: string; decision: Decision; decisionWhy: string };

export function rankProjects(list: RankInput[], w: Weights = DEFAULT_WEIGHTS): RankOutput[] {
  const margins = list.map((x) => x.finance.scenarios.alap?.marginHuf).filter((m): m is number => typeof m === 'number');
  const maxM = Math.max(...margins, 0), minM = Math.min(...margins, 0);
  const hours = list.map((x) => x.hours).filter((h): h is number => typeof h === 'number' && h > 0);
  const maxH = Math.max(...hours, 0);
  const sumW = Object.values(w).reduce((a, b) => a + Math.max(0, b), 0) || 1;

  return list.map((x) => {
    const f = x.finance;
    const m = f.scenarios.alap?.marginHuf;
    const marginVal = m === undefined ? 0 : m <= 0 ? 0 : maxM - minM > 0 ? (m - Math.max(minM, 0)) / (maxM - Math.max(minM, 0) || 1) : 1;
    const riskVal = f.risk.level === 'adat_hianyzik' ? 0 : Math.max(0, 1 - 0.25 * f.risk.reasons.length);
    const fitVal = (x.strategicFit ?? 3) / 5;
    const capVal = x.hours && maxH > 0 ? 1 - x.hours / maxH * 0.8 : 0.5;
    const probVal = (x.dealProbability ?? 50) / 100;
    const vals: Record<keyof Weights, [number, string]> = {
      fedezet: [marginVal, m === undefined ? 'nincs adat' : fmtHuf(m)],
      kockazat: [riskVal, f.risk.level === 'rendben' ? 'nincs kockázati jelzés' : f.risk.level === 'adat_hianyzik' ? 'adat hiányzik' : `${f.risk.reasons.length} kockázati jelzés`],
      illeszkedes: [fitVal, x.strategicFit ? `${x.strategicFit}/5` : 'nincs megadva (3/5-tel számolva)'],
      kapacitas: [capVal, x.hours ? `${x.hours} óra` : 'nincs megadva'],
      esely: [probVal, x.dealProbability !== null ? `${x.dealProbability}%` : 'nincs megadva (50%-kal számolva)'],
    };
    const parts = (Object.keys(w) as (keyof Weights)[]).map((k) => ({ key: k, value: vals[k][0], points: (100 * Math.max(0, w[k]) * vals[k][0]) / sumW, note: vals[k][1] }));
    const score = Math.round(parts.reduce((a, p) => a + p.points, 0));
    const lc = (k: keyof Weights) => WEIGHT_LABEL[k].charAt(0).toLowerCase() + WEIGHT_LABEL[k].slice(1);
    const weighted = parts.filter((p) => w[p.key] > 0);
    const best = [...weighted].sort((a, b) => (b.value - a.value) || (b.points - a.points))[0];
    const worst = [...weighted].sort((a, b) => (a.value - b.value) || (b.points - a.points))[0];
    // Csak akkor „erős” egy szempont, ha a saját skáláján legalább 60%-os
    const strong = best && best.value >= 0.6 ? `Legerősebb: ${lc(best.key)} (${best.note})` : 'Nincs erős szempont';
    const mainReason = worst ? `${strong}; leggyengébb: ${lc(worst.key)} (${worst.note}).` : 'Minden súly 0 – nincs rangsor.';

    let decision: Decision; let why: string;
    if (f.missing.length || f.errors.length) { decision = 'Kérjünk adatot'; why = 'Hiányzik: ' + [...f.errors, ...f.missing].join(', ') + '.'; }
    else if (f.risk.level === 'kockazatos' && score < 35) { decision = 'Tegyük félre'; why = 'Kockázatos és alacsony a pontszám.'; }
    else if (f.risk.level === 'kockazatos') { decision = 'Csak feltételekkel'; why = f.risk.conditions.join(' ') || f.risk.reasons.join(' '); }
    else if (score >= 40) { decision = 'Tárgyaljuk'; why = 'Nincs kockázati jelzés, a pontszám megfelelő.'; }
    else { decision = 'Tegyük félre'; why = 'Alacsony pontszám.'; }
    return { id: x.id, score, parts, mainReason, decision, decisionWhy: why };
  });
}

// ---------------------------------------------------------------------------------------------
// 12 havi bontás + recoup-vízesés (V1.8 10.) – tiszta függvények, AI nem számol.
//  - A forgatókönyv 12 havi nettó bevételi alapját a havi arányok (saját játékaink megjelenés utáni görbéje) osztják szét.
//  - A közvetlen költség (órák, külső költség, tartalék) és a finanszírozás a 0. hónapban (induláskor) esik – ezt ki is írjuk.
//  - A ki nem fizetett megtérülés hónapról hónapra továbbgörög (carry-forward); negatív havi nettó bevételnél NINCS rejtett
//    feltételezés: a hónap Arctavia-része 0, a megtérülést nem csökkenti, és ezt külön figyelmeztetés mondja ki (szerződésfüggő).
// ---------------------------------------------------------------------------------------------
export type MonthRow = {
  month: number;              // 0 = indulás (díj, költség), 1–12 = megjelenés utáni hónap
  share: number;              // a 12 havi bevétel ekkora része (0. hónapban 0)
  netBaseHuf: number;         // a hónap nettó bevételi alapja
  recoupHuf: number;          // ebben a hónapban megtérült finanszírozás
  recoupLeftHuf: number;      // a hónap végén még meg nem térült finanszírozás (továbbgörgetve)
  arctaviaHuf: number;        // az Arctavia bevétele ebben a hónapban
  costHuf: number;            // közvetlen költség + finanszírozás (csak a 0. hónapban)
  cumulativeHuf: number;      // halmozott pénzmozgás (bevétel − költség)
};
export type MonthlyResult = {
  status: 'ok' | 'nincs_gorbe' | 'adat_hianyzik';
  note: string;               // miért nem készült, vagy milyen alapon
  warnings: string[];
  scenarios: Record<ScenarioName, { rows: MonthRow[]; breakEvenMonth: number | null; totalHuf: number } | null>;
};
export type WaterfallTerms = { structure: FinanceInputs['dealStructure']; advanceHuf: number; recoupSharePct: number; commissionPct: number; guaranteedHuf: number };

/** Havonkénti vízesés: a nettó bevétel sorozatából a havi Arctavia-bevétel. Tesztelhető önmagában (a leírás két példája). */
export function waterfall(netByMonth: number[], t: WaterfallTerms, directCostHuf: number): { rows: MonthRow[]; warnings: string[]; breakEvenMonth: number | null; totalHuf: number } {
  const warnings: string[] = [];
  const total12 = netByMonth.reduce((a, b) => a + Math.max(0, b), 0);
  const c = t.commissionPct / 100, rs = t.recoupSharePct / 100;
  const funded = t.structure === 'funded_recoup';
  const cost0 = directCostHuf + (funded ? t.advanceHuf : 0);
  // 0. hónap: a garantált / fix / külön díj indulásra esik (szerződésfüggő – feltételezésként kiírjuk a felületen)
  const g = t.guaranteedHuf;
  let cum = g - cost0;
  const rows: MonthRow[] = [{ month: 0, share: 0, netBaseHuf: 0, recoupHuf: 0, recoupLeftHuf: funded ? t.advanceHuf : 0, arctaviaHuf: g, costHuf: cost0, cumulativeHuf: cum }];
  let left = funded ? t.advanceHuf : 0, cumNet = 0, paidVar = 0, total = g;
  let breakEven: number | null = cum >= 0 ? 0 : null;
  netByMonth.forEach((nRaw, i) => {
    const m = i + 1;
    let n = nRaw;
    if (n < 0) { warnings.push(`${m}. hónap: negatív nettó bevétel (${fmtHuf(n)}). A kezelése szerződésfüggő – itt az Arctavia-rész 0, a megtérülést nem csökkenti.`); n = 0; }
    let recoup = 0, earn = 0;
    if (funded) {
      if (left > 0 && rs > 0) { recoup = Math.min(left, n * rs); left -= recoup; }
      const consumed = rs > 0 ? recoup / rs : 0;
      earn = recoup + Math.max(0, n - consumed) * c;
    } else if (t.structure === 'fix_plus_pct') {
      earn = n * c;
    } else {
      // garantált minimum: a halmozott részesedés beszámít; csak a minimum feletti rész fizetendő
      cumNet += n;
      const owed = Math.max(0, cumNet * c - g);
      earn = owed - paidVar; paidVar = owed;
    }
    total += earn; cum += earn;
    if (breakEven === null && cum >= 0) breakEven = m;
    rows.push({ month: m, share: total12 > 0 ? n / total12 : 0, netBaseHuf: n, recoupHuf: recoup, recoupLeftHuf: left, arctaviaHuf: earn, costHuf: 0, cumulativeHuf: cum });
  });
  if (funded && left > 0) warnings.push(`A 12. hónap végén még ${fmtHuf(left)} finanszírozás nem térült meg (továbbgörgetve).`);
  return { rows, warnings, breakEvenMonth: breakEven, totalHuf: total };
}

/**
 * A computeFinance eredményének 12 havi bontása. curve: 12 havi arány (összege 1) a saját játékaink görbéjéből; null → nem bontunk
 * (prémiumnál). F2P-nél a havi aktív felhasználó átlag, ezért egyenletes (és ezt kiírjuk).
 */
export function computeMonthly(inp: FinanceInputs, res: FinanceResult, curve: number[] | null): MonthlyResult {
  const empty = { pesszimista: null, alap: null, optimista: null };
  let shares: number[] | null = null, note = '';
  if (inp.model === 'f2p') { shares = Array(12).fill(1 / 12); note = 'F2P: a havi aktív felhasználó átlagos érték, ezért a bevétel egyenletesen oszlik el a 12 hónapra.'; }
  else if (curve && curve.length === 12 && Math.abs(curve.reduce((a, b) => a + b, 0) - 1) < 1e-6 && curve.every((x) => x >= 0)) { shares = curve; note = 'A havi arány a saját játékaink megjelenés utáni 12 hónapjának átlagos eladási görbéje.'; }
  if (!shares) return { status: 'nincs_gorbe', note: 'Nincs olyan saját játékunk, amelynek megvan a megjelenés utáni teljes 12 havi eladási adata – havi bontás nem készül (nem találgatunk).', warnings: [], scenarios: empty };
  if (res.errors.length || !res.scenarios.alap) return { status: 'adat_hianyzik', note: 'A havi bontáshoz előbb az alap forgatókönyv adatai kellenek.', warnings: [], scenarios: empty };
  const funded = inp.dealStructure === 'funded_recoup';
  const out = {} as MonthlyResult['scenarios'];
  const warnings: string[] = [];
  for (const name of SCENARIOS) {
    const s = res.scenarios[name];
    if (!s) { out[name] = null; continue; }
    const terms: WaterfallTerms = {
      structure: inp.dealStructure, advanceHuf: funded ? s.advanceHuf : 0,
      recoupSharePct: funded ? (num(inp.recoupSharePct) ?? 100) : 100, commissionPct: num(inp.commissionPct) ?? 0, guaranteedHuf: s.guaranteedHuf,
    };
    const w = waterfall(shares.map((x) => s.netBaseHuf * x), terms, s.directCostHuf - (funded ? s.advanceHuf : 0));
    if (name === 'alap') warnings.push(...w.warnings);
    out[name] = { rows: w.rows, breakEvenMonth: w.breakEvenMonth, totalHuf: w.totalHuf };
  }
  warnings.push('A díj és a közvetlen költség (és a finanszírozás) az indulás hónapjában (0. hónap) szerepel.');
  return { status: 'ok', note, warnings, scenarios: out };
}
