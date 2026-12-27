import { screenName, shownScore, stageMini, stageText, type StageBrief } from '@/lib/ps-subs';

/** Publisher Score jelvény (a régi szabályalapú „üzleti pontszám” helyett – Dani 2026-12-16). Egy szám: a várható pont (a hiányzó részpont átlagos). */
export type PsBrief = { scoreMin: number; scoreMax: number; prescreen: 'atment' | 'nem_ment_at' | 'adat_kell'; trust: number; threadId: string | null; stage?: StageBrief | null };

const PRE: Record<PsBrief['prescreen'], string> = { atment: 'átment', nem_ment_at: 'nem ment át', adat_kell: 'adat kell' };

export function psBand(ps: Pick<PsBrief, 'scoreMin' | 'scoreMax'>) {
  return String(shownScore(ps.scoreMin, ps.scoreMax));
}

export function PsBadge({ ps }: { ps: PsBrief | null }) {
  if (!ps) return <span className="sbadge" data-testid="ps-badge" title="Publisher Score: még nincs – a Claude a következő futáskor pontozza">Pontozásra vár</span>;
  const cls = ps.prescreen === 'nem_ment_at' ? 'lo' : ps.prescreen === 'atment' && shownScore(ps.scoreMin, ps.scoreMax) >= 60 ? 'hi' : 'mid';
  return (
    <span className={`sbadge ${cls}`} data-testid="ps-badge" title={`Publisher Score (várható pont – a hiányzó adat átlagosnak számít) · ${screenName(ps.stage).toLowerCase()}: ${PRE[ps.prescreen]} · adatbizalom ${ps.trust}/100`}>
      {psBand(ps)}<small>/100</small>
      {ps.stage && ps.stage.stage < 3 && <small className="ps-stage-mini" data-testid="ps-badge-stage" title={stageText(ps.stage)}> · {stageMini(ps.stage)}</small>}
    </span>
  );
}

export const prescreenLabel = (p: PsBrief['prescreen']) => PRE[p];
