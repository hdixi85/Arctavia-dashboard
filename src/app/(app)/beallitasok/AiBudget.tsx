'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/components/api';

const LABEL: Record<string, string> = { triage: 'Levelek osztályozása + választervezet', osszefoglalo: 'Levél-összefoglaló', jatek_adatlap: 'Játékadatlap (levélből)', jatek_allapot: 'Játék állapota',
  ertekeles: 'Üzleti értékelés', kovetes: 'Projektkövetés', followup: 'Utánkövetés', store_ertekeles: 'Store-link értékelés', spam_ellenorzes: 'Spam-ellenőrzés', attekintes: 'Vezetői áttekintés',
  topics: 'Témák', meeting: 'Meeting', van_uj: 'Új levelek összefoglalója', piacelemzes: 'Piacelemzés', influencer_kereses: 'Influencer-kereső', creator_megkereses: 'Creator-megkeresés', kampany_tartalom: 'Kampánytartalom' };

/** AI-költségvédelem: havi keret, vészfék, költés célonként. */
export function AiBudget({ isAdmin, budget, spent, pausedUntil, rows }: { isAdmin: boolean; budget: number; spent: number; pausedUntil: string | null;
  rows: { purpose: string; calls: number; failed: number; usd: number }[] }) {
  const router = useRouter();
  const [b, setB] = useState(String(budget));
  const [msg, setMsg] = useState('');
  const paused = pausedUntil && new Date(pausedUntil) > new Date();
  const save = async (payload: unknown, ok: string) => { const r = await api<{ error?: string }>('/api/settings/ai', 'POST', payload); setMsg(r.ok ? ok : r.data?.error ?? 'Nem sikerült.'); router.refresh(); };
  return (
    <div className="stack small" data-testid="ai-budget">
      <div>Havi AI-keret: <b>{budget.toFixed(0)} USD</b> · e hónapban elköltve (listaár): <b>{spent.toFixed(2)} USD</b> ({Math.round((spent / budget) * 100)}%)</div>
      <div className="tiny muted">100%-nál a háttérfeladatok (osztályozás, összefoglalók, adatlapok, értékelések) leállnak a hónap végéig; a kézzel indított funkciók 120%-ig mennek. Elfogyott kreditnél az AI 30 percre szünetel, és nem ostromolja az API-t; a hibás tételeket egyre ritkábban próbálja újra.</div>
      {paused && <div className="alert warn" data-testid="ai-paused">Az AI szünetel {new Date(pausedUntil!).toLocaleTimeString('hu-HU', { hour: '2-digit', minute: '2-digit' })}-ig (elfogyott kredit vagy fizetési hiba). Kredit: platform.claude.com → Settings → Billing.
        {isAdmin && <button className="btn small" style={{ marginLeft: 8 }} onClick={() => save({ resume: true }, 'Az AI újra fut.')}>Feltöltöttem – indítás most</button>}</div>}
      {isAdmin && <form className="row" style={{ gap: 6 }} onSubmit={(e) => { e.preventDefault(); save({ budget: Number(b) }, 'Keret mentve.'); }}>
        <input type="number" min={1} max={5000} value={b} onChange={(e) => setB(e.target.value)} aria-label="Havi AI-keret (USD)" style={{ width: 110 }} data-testid="ai-budget-input" />
        <button className="btn ghost small" data-testid="ai-budget-save">Keret mentése</button></form>}
      {msg && <div className="tiny" role="status">{msg}</div>}
      <details open><summary className="muted">Költés feladatonként (e hónap)</summary>
        <table className="log" data-testid="ai-by-purpose"><thead><tr><th>Feladat</th><th>Hívás</th><th>Sikertelen</th><th>USD</th></tr></thead>
          <tbody>{rows.map((r) => <tr key={r.purpose}><td>{LABEL[r.purpose] ?? r.purpose}</td><td>{r.calls}</td><td>{r.failed}</td><td>{r.usd.toFixed(2)}</td></tr>)}</tbody></table></details>
    </div>
  );
}
