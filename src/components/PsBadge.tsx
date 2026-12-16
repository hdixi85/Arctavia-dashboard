/** Publisher Score jelvény (a régi szabályalapú „üzleti pontszám” helyett – Dani 2026-12-16). Sáv: legrosszabb – legjobb eset. */
export type PsBrief = { scoreMin: number; scoreMax: number; prescreen: 'atment' | 'nem_ment_at' | 'adat_kell'; trust: number; threadId: string };

const PRE: Record<PsBrief['prescreen'], string> = { atment: 'átment', nem_ment_at: 'nem ment át', adat_kell: 'adat kell' };

export function psBand(ps: Pick<PsBrief, 'scoreMin' | 'scoreMax'>) {
  const a = Math.round(ps.scoreMin), b = Math.round(ps.scoreMax);
  return a === b ? String(a) : `${a}–${b}`;
}

export function PsBadge({ ps }: { ps: PsBrief | null }) {
  if (!ps) return <span className="sbadge" data-testid="ps-badge" title="Publisher Score: még nincs – a Claude a következő futáskor pontozza">PS: vár</span>;
  const cls = ps.prescreen === 'nem_ment_at' ? 'lo' : ps.prescreen === 'atment' && ps.scoreMin >= 60 ? 'hi' : 'mid';
  return (
    <span className={`sbadge ${cls}`} data-testid="ps-badge" title={`Publisher Score (sáv: legrosszabb – legjobb eset) · előszűrés: ${PRE[ps.prescreen]} · adatbizalom ${ps.trust}/100`}>
      {psBand(ps)}<small>/100</small>
    </span>
  );
}

export const prescreenLabel = (p: PsBrief['prescreen']) => PRE[p];
