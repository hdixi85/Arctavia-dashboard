import { expectedScore } from '@/lib/ps-subs';

/** Publisher Score jelvény (a régi szabályalapú „üzleti pontszám” helyett – Dani 2026-12-16). Egy szám: a várható pont (a hiányzó részpont átlagos). */
export type PsBrief = { scoreMin: number; scoreMax: number; prescreen: 'atment' | 'nem_ment_at' | 'adat_kell'; trust: number; threadId: string };

const PRE: Record<PsBrief['prescreen'], string> = { atment: 'átment', nem_ment_at: 'nem ment át', adat_kell: 'adat kell' };

export function psBand(ps: Pick<PsBrief, 'scoreMin' | 'scoreMax'>) {
  return String(Math.round(expectedScore(ps.scoreMin, ps.scoreMax)));
}

export function PsBadge({ ps }: { ps: PsBrief | null }) {
  if (!ps) return <span className="sbadge" data-testid="ps-badge" title="Publisher Score: még nincs – a Claude a következő futáskor pontozza">PS: vár</span>;
  const cls = ps.prescreen === 'nem_ment_at' ? 'lo' : ps.prescreen === 'atment' && expectedScore(ps.scoreMin, ps.scoreMax) >= 60 ? 'hi' : 'mid';
  return (
    <span className={`sbadge ${cls}`} data-testid="ps-badge" title={`Publisher Score (várható pont – a hiányzó adat átlagosnak számít) · előszűrés: ${PRE[ps.prescreen]} · adatbizalom ${ps.trust}/100`}>
      {psBand(ps)}<small>/100</small>
    </span>
  );
}

export const prescreenLabel = (p: PsBrief['prescreen']) => PRE[p];
