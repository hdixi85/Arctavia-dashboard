'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from './api';
import { BALL_LABEL, EVIDENCE_LABEL, PRIORITY_LABEL } from '@/lib/labels';

export type ProjectFormValues = {
  name: string; partner: string; phase: string; priority: 'surgos' | 'fontos' | 'alacsony'; internal_owner: string; external_decider: string;
  ball: 'nalunk' | 'naluk' | 'kulso'; next_step: string; next_step_owner: string; next_step_due: string; description: string;
  genre: string; platforms: string; business_model: 'premium' | 'f2p'; arctavia_role: string; strategic_fit: string; deal_probability: string;
  market_evidence: 'nincs' | 'gyenge' | 'kozepes' | 'eros'; keywords: string; partner_domains: string;
};
export const emptyProject: ProjectFormValues = {
  name: '', partner: '', phase: '', priority: 'fontos', internal_owner: '', external_decider: '', ball: 'nalunk', next_step: '', next_step_owner: '',
  next_step_due: '', description: '', genre: '', platforms: '', business_model: 'premium', arctavia_role: '', strategic_fit: '', deal_probability: '',
  market_evidence: 'nincs', keywords: '', partner_domains: '',
};
const list = (s: string) => s.split(',').map((x) => x.trim()).filter(Boolean);

export function ProjectForm({ kind, initial, projectId, fromThreadId, onClose }: {
  kind: 'futo' | 'asztalon'; initial: ProjectFormValues; projectId?: string; fromThreadId?: string; onClose: () => void;
}) {
  const router = useRouter();
  const [v, setV] = useState(initial);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof ProjectFormValues>(k: K, x: ProjectFormValues[K]) => setV({ ...v, [k]: x });
  const txt = (k: keyof ProjectFormValues, label: string, ph = '') => (
    <div className="field"><label htmlFor={'pf-' + k}>{label}</label>
      <input id={'pf-' + k} type="text" value={v[k] as string} placeholder={ph} onChange={(e) => set(k, e.target.value as never)} /></div>
  );
  const save = async () => {
    setErr('');
    const fit = v.strategic_fit === '' ? null : Number(v.strategic_fit), prob = v.deal_probability === '' ? null : Number(v.deal_probability);
    if (!v.name.trim()) return setErr('A projekt neve kötelező.');
    if (prob !== null && (!Number.isInteger(prob) || prob < 0 || prob > 100)) return setErr('Az esély 0–100 közötti egész szám legyen.');
    const input = {
      name: v.name.trim(), partner: v.partner, phase: v.phase, priority: v.priority, internal_owner: v.internal_owner, external_decider: v.external_decider,
      ball: v.ball, next_step: v.next_step, next_step_owner: v.next_step_owner, next_step_due: v.next_step_due || null, description: v.description,
      keywords: list(v.keywords), partner_domains: list(v.partner_domains).map((d) => d.toLowerCase().replace(/^@/, '')),
      ...(kind === 'asztalon' ? { genre: v.genre, platforms: list(v.platforms), business_model: v.business_model, arctavia_role: v.arctavia_role,
        strategic_fit: fit, deal_probability: prob, market_evidence: v.market_evidence } : {}),
    };
    setBusy(true);
    const r = projectId
      ? await api<{ error?: string }>(`/api/projects/${projectId}`, 'PUT', input)
      : await api<{ id?: string; error?: string }>('/api/projects', 'POST', { kind, input, fromThreadId });
    setBusy(false);
    if (!r.ok) return setErr(r.data?.error ?? 'Mentés sikertelen.');
    onClose();
    const newId = (r.data as { id?: string }).id;
    if (newId) router.push(`/${kind === 'asztalon' ? 'asztalon' : 'projektek'}/${newId}`); else router.refresh();
  };
  return (
    <div className="sheet-bg" onClick={onClose}>
      <div className="sheet" role="dialog" aria-label={projectId ? 'Projekt szerkesztése' : 'Új projekt'} onClick={(e) => e.stopPropagation()}>
        <h2>{projectId ? 'Projekt szerkesztése' : kind === 'asztalon' ? 'Új lehetőség (Asztalon)' : 'Új futó projekt'}</h2>
        {txt('name', 'Név *')}
        {txt('partner', 'Partner')}
        <div className="grid2">
          {txt('phase', 'Fázis / állapot')}
          <div className="field"><label htmlFor="pf-priority">Prioritás</label>
            <select id="pf-priority" value={v.priority} onChange={(e) => set('priority', e.target.value as ProjectFormValues['priority'])}>
              {Object.entries(PRIORITY_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div>
        </div>
        <div className="grid2">{txt('internal_owner', 'Belső felelős')}{txt('external_decider', 'Külső döntéshozó')}</div>
        <div className="field"><label htmlFor="pf-ball">Kinél van a labda?</label>
          <select id="pf-ball" value={v.ball} onChange={(e) => set('ball', e.target.value as ProjectFormValues['ball'])}>
            {Object.entries(BALL_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div>
        {txt('next_step', 'Következő lépés')}
        <div className="grid2">{txt('next_step_owner', 'Ki lépi meg?')}
          <div className="field"><label htmlFor="pf-due">Határidő</label><input id="pf-due" type="date" value={v.next_step_due} onChange={(e) => set('next_step_due', e.target.value)} /></div></div>
        {kind === 'asztalon' && (<>
          <div className="grid2">{txt('genre', 'Műfaj')}{txt('platforms', 'Platformok', 'PC, Quest')}</div>
          <div className="grid2">
            <div className="field"><label htmlFor="pf-bm">Üzleti modell</label>
              <select id="pf-bm" value={v.business_model} onChange={(e) => set('business_model', e.target.value as 'premium' | 'f2p')}><option value="premium">Prémium</option><option value="f2p">F2P</option></select></div>
            {txt('arctavia_role', 'Arctavia szerepe')}</div>
          <div className="grid2">
            <div className="field"><label htmlFor="pf-fit">Stratégiai illeszkedés (1–5)</label>
              <select id="pf-fit" value={v.strategic_fit} onChange={(e) => set('strategic_fit', e.target.value)}><option value="">Nincs megadva</option>{[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}</option>)}</select></div>
            <div className="field"><label htmlFor="pf-prob">Megállapodás esélye (%)</label><input id="pf-prob" type="number" inputMode="numeric" min={0} max={100} value={v.deal_probability} onChange={(e) => set('deal_probability', e.target.value)} /></div></div>
          <div className="field"><label htmlFor="pf-ev">Piaci bizonyíték</label>
            <select id="pf-ev" value={v.market_evidence} onChange={(e) => set('market_evidence', e.target.value as ProjectFormValues['market_evidence'])}>
              {Object.entries(EVIDENCE_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div>
        </>)}
        <div className="field"><label htmlFor="pf-desc">Leírás</label><textarea id="pf-desc" style={{ minHeight: 90 }} value={v.description} onChange={(e) => set('description', e.target.value)} /></div>
        <details className="box"><summary>Levélkapcsolás (kulcsszavak, partner domain)</summary>
          <p className="tiny muted">A rendszer csak egyértelmű egyezésnél kapcsol automatikusan levelet a projekthez.</p>
          {txt('keywords', 'Kulcsszavak (vesszővel)')}{txt('partner_domains', 'Partner domainek (vesszővel)', 'pelda.hu')}
        </details>
        {err && <div className="alert bad" role="alert">{err}</div>}
        <div className="row"><button className="btn" onClick={onClose}>Mégse</button><span className="spacer" />
          <button className="btn primary" disabled={busy} onClick={save} data-testid="project-save">{busy ? 'Mentés…' : 'Mentés'}</button></div>
      </div>
    </div>
  );
}
