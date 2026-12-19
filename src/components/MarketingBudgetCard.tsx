'use client';
import { useCallback, useEffect, useState } from 'react';
import { api } from './api';
import { STATUSES, STATUS_LABEL, type MkStatus } from '@/lib/marketing-shared';
import type { BudgetView } from '@/lib/marketing-budget';

/** Játék adatlapja → „📣 Marketingbüdzsé” (V1.8 10.): havi keret, felhasználás, tételek, túlkeret-jóváhagyás. Csak tervezés és napló – fizetés nincs. */
const huf = (x: number | null | undefined) => (x === null || x === undefined ? '—' : `${Math.round(x).toLocaleString('hu-HU')} Ft`);
const shiftMonth = (m: string, n: number) => { const d = new Date(`${m}T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 7); };
const monthLabel = (m: string) => new Date(`${m.slice(0, 7)}-01T12:00:00Z`).toLocaleDateString('hu-HU', { year: 'numeric', month: 'long', timeZone: 'Europe/Budapest' });
const LEVEL: Record<BudgetView['level'], { t: string; c: string }> = {
  rendben: { t: 'Kereten belül', c: 'var(--ok)' }, figyelmeztetes: { t: '80% felett', c: 'var(--warn)' }, tullepve: { t: 'Túllépve', c: 'var(--bad)' }, nincs_keret: { t: 'Nincs keret', c: 'var(--muted)' },
};
/** két egyenlő oszlop, amely 360 px-en is összeszűkül (a mezők ne lógjanak ki) */
const G2 = { gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)' } as const;
const PLATFORMS = ['Steam', 'Meta Quest', 'YouTube', 'TikTok', 'Instagram', 'Facebook', 'Reddit', 'X', 'Discord', 'Twitch', 'Creator', 'Rendezvény', 'Sajtó / PR', 'Egyéb'];

function Bar({ pct, level }: { pct: number | null; level: BudgetView['level'] }) {
  const w = pct === null ? 0 : Math.min(100, Math.round(pct * 100));
  return <div style={{ height: 8, borderRadius: 4, background: 'var(--line)', overflow: 'hidden' }}><div style={{ width: `${w}%`, height: '100%', background: LEVEL[level].c }} /></div>;
}

export function MarketingBudgetCard({ gameId, admin, initial }: { gameId: string; admin: boolean; initial: BudgetView }) {
  const [v, setV] = useState(initial);
  const [month, setMonth] = useState(initial.month.slice(0, 7));
  const [msg, setMsg] = useState<{ t: 'ok' | 'warn' | 'bad'; m: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [budget, setBudget] = useState(initial.budgetHuf === null ? '' : String(initial.budgetHuf));
  const [f, setF] = useState({ status: 'tervezett' as MkStatus, platform: '', campaign: '', partner: '', amount: '', currency: 'HUF', fx: '', fxDate: '', note: '', approve: false, reason: '' });
  const load = useCallback(async (m: string) => {
    const r = await api<BudgetView>(`/api/games/${gameId}/marketing?month=${m}`, 'GET');
    if (r.ok && r.data) { setV(r.data); setBudget(r.data.budgetHuf === null ? '' : String(r.data.budgetHuf)); }
  }, [gameId]);
  useEffect(() => { if (month !== initial.month.slice(0, 7)) void load(month); }, [month, load, initial.month]);
  const num = (s: string) => { const t = s.replace(/\s/g, '').replace(',', '.'); return t === '' ? null : Number(t); };

  const saveBudget = async () => {
    const a = num(budget);
    if (a === null || !Number.isFinite(a) || a < 0) return setMsg({ t: 'bad', m: 'A keret legyen nem negatív szám.' });
    setBusy(true);
    const r = await api<{ error?: string }>(`/api/games/${gameId}/marketing/budget`, 'PUT', { month, amountHuf: a });
    setBusy(false);
    setMsg(r.ok ? { t: 'ok', m: 'Keret mentve.' } : { t: 'bad', m: r.data?.error ?? 'Nem sikerült.' });
    if (r.ok) void load(month);
  };
  const add = async () => {
    const amount = num(f.amount), fx = num(f.fx);
    if (amount === null || !(amount > 0)) return setMsg({ t: 'bad', m: 'Az összeg legyen pozitív szám.' });
    setBusy(true);
    const r = await api<{ error?: string; code?: string; approval?: string; warnings?: string[] }>(`/api/games/${gameId}/marketing`, 'POST', {
      month, status: f.status, platform: f.platform, campaign: f.campaign, partner: f.partner, amount, currency: f.currency, fxRateToHuf: f.currency.toUpperCase() === 'HUF' ? null : fx,
      fxDate: f.currency.toUpperCase() === 'HUF' ? null : f.fxDate || null, note: f.note, approveOverBudget: admin && f.approve, approvalReason: f.reason,
    });
    setBusy(false);
    if (!r.ok) return setMsg({ t: r.data?.code === 'OVER_BUDGET' ? 'warn' : 'bad', m: r.data?.error ?? 'Nem sikerült.' });
    setMsg({ t: r.data?.approval === 'var' || r.data?.warnings?.length ? 'warn' : 'ok', m: ['Tétel rögzítve.', ...(r.data?.warnings ?? [])].join(' ') });
    setF({ ...f, amount: '', campaign: '', partner: '', note: '', approve: false, reason: '' });
    void load(month);
  };
  const act = async (id: string, body: Record<string, unknown>, ok: string) => {
    setBusy(true);
    const r = await api<{ error?: string; warnings?: string[] }>(`/api/games/${gameId}/marketing/entries/${id}`, 'POST', body);
    setBusy(false);
    setMsg(r.ok ? { t: r.data?.warnings?.length ? 'warn' : 'ok', m: [ok, ...(r.data?.warnings ?? [])].join(' ') } : { t: 'bad', m: r.data?.error ?? 'Nem sikerült.' });
    if (r.ok) void load(month);
  };
  const L = LEVEL[v.level];
  return (
    <section className="stack" data-testid="mkt">
      <div className="sec">📣 Marketingbüdzsé</div>
      <div className="card stack">
        <div className="row" style={{ gap: 6 }}>
          <button className="btn ghost small" onClick={() => setMonth(shiftMonth(`${month}-01`, -1))} aria-label="Előző hónap" data-testid="mkt-prev">‹</button>
          <b className="small" data-testid="mkt-month">{monthLabel(month)}</b>
          <button className="btn ghost small" onClick={() => setMonth(shiftMonth(`${month}-01`, 1))} aria-label="Következő hónap" data-testid="mkt-next">›</button>
          <span className="spacer" /><span className="badge" style={{ color: L.c }} data-testid="mkt-level">{L.t}</span>
        </div>
        <div className="small" data-testid="mkt-usage">Felhasználva: <b>{huf(v.used)}</b> / {v.budgetHuf === null ? 'nincs keret' : huf(v.budgetHuf)}{v.pct !== null ? ` (${Math.round(v.pct * 100)}%)` : ''}</div>
        <Bar pct={v.budgetHuf === null ? (v.used > 0 ? 1 : 0) : v.pct} level={v.level} />
        <div className="tiny muted">{STATUSES.map((s) => `${STATUS_LABEL[s]}: ${huf(v.by[s])}`).join(' · ')}</div>
        {v.byPlatform.length > 0 && <div className="tiny muted" data-testid="mkt-platforms">Csatornánként: {v.byPlatform.map((p) => `${p.platform} ${huf(p.huf)}`).join(' · ')}</div>}
        {v.portfolio.capHuf !== null && (
          <div className="tiny" data-testid="mkt-portfolio">Összes játék ebben a hónapban: <b>{huf(v.portfolio.used)}</b> / {huf(v.portfolio.capHuf)} plafon
            {v.portfolio.pct !== null ? ` (${Math.round(v.portfolio.pct * 100)}%)` : ''} <span style={{ color: LEVEL[v.portfolio.level].c }}>{LEVEL[v.portfolio.level].t}</span></div>
        )}
        {v.pending > 0 && <div className="alert warn small" data-testid="mkt-pending">{v.pending} tétel túlkeret miatt jóváhagyásra vár{admin ? ' – lent döntesz.' : ' (admin dönt).'}</div>}
        {msg && <div className={`alert ${msg.t} small`} role="status" data-testid="mkt-msg">{msg.m}</div>}

        {admin && (
          <div className="row" style={{ gap: 6, alignItems: 'flex-end' }}>
            <div className="field" style={{ flex: 1 }}><label htmlFor="mkt-budget">Havi keret (Ft) – csak admin</label>
              <input id="mkt-budget" type="text" inputMode="decimal" value={budget} onChange={(e) => setBudget(e.target.value)} data-testid="mkt-budget" /></div>
            <button className="btn small" disabled={busy} onClick={saveBudget} data-testid="mkt-budget-save">Keret mentése</button>
          </div>
        )}

        <details className="box" data-testid="mkt-add"><summary className="small">+ Új tétel</summary>
          <div className="stack" style={{ marginTop: 6 }}>
            <div className="grid2" style={G2}>
              <div className="field"><label htmlFor="mkt-status">Állapot</label>
                <select id="mkt-status" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value as MkStatus })} data-testid="mkt-status">{STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}</select></div>
              <div className="field"><label htmlFor="mkt-platform">Platform / csatorna</label>
                <input id="mkt-platform" type="text" list="mkt-platform-list" value={f.platform} onChange={(e) => setF({ ...f, platform: e.target.value })} data-testid="mkt-platform" />
                <datalist id="mkt-platform-list">{PLATFORMS.map((p) => <option key={p} value={p} />)}</datalist></div>
            </div>
            <div className="grid2" style={G2}>
              <div className="field"><label htmlFor="mkt-campaign">Kampány</label><input id="mkt-campaign" type="text" value={f.campaign} onChange={(e) => setF({ ...f, campaign: e.target.value })} data-testid="mkt-campaign" /></div>
              <div className="field"><label htmlFor="mkt-partner">Partner</label><input id="mkt-partner" type="text" value={f.partner} onChange={(e) => setF({ ...f, partner: e.target.value })} /></div>
            </div>
            <div className="grid2" style={G2}>
              <div className="field"><label htmlFor="mkt-amount">Összeg</label><input id="mkt-amount" type="text" inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} data-testid="mkt-amount" /></div>
              <div className="field"><label htmlFor="mkt-cur">Deviza</label><input id="mkt-cur" type="text" maxLength={3} value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value.toUpperCase() })} data-testid="mkt-cur" /></div>
            </div>
            {f.currency.toUpperCase() !== 'HUF' && <div className="grid2" style={G2}>
              <div className="field"><label htmlFor="mkt-fx">Árfolyam (1 {f.currency} = ? Ft)</label><input id="mkt-fx" type="text" inputMode="decimal" value={f.fx} onChange={(e) => setF({ ...f, fx: e.target.value })} data-testid="mkt-fx" /></div>
              <div className="field"><label htmlFor="mkt-fxd">Árfolyam dátuma</label><input id="mkt-fxd" type="date" value={f.fxDate} onChange={(e) => setF({ ...f, fxDate: e.target.value })} data-testid="mkt-fxd" /></div></div>}
            <div className="field"><label htmlFor="mkt-note">Megjegyzés</label><input id="mkt-note" type="text" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></div>
            {admin && <label className="checkline small"><input type="checkbox" checked={f.approve} onChange={(e) => setF({ ...f, approve: e.target.checked })} data-testid="mkt-approve" />Ha túllépi a keretet, jóváhagyom (admin)</label>}
            {admin && f.approve && <div className="field"><label htmlFor="mkt-reason">Indoklás a túlkerethez</label><input id="mkt-reason" type="text" value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} data-testid="mkt-reason" /></div>}
            <button className="btn primary" disabled={busy} onClick={add} data-testid="mkt-add-save">Tétel rögzítése</button>
            <p className="tiny muted" style={{ margin: 0 }}>Csak tervezés és napló: az app nem fizet és nem költ semmilyen platformon. 80%-nál figyelmeztet; a keret túllépése csak admin jóváhagyásával kerül be.</p>
          </div>
        </details>

        {v.entries.length > 0 && (
          <div className="stack" style={{ gap: 4 }} data-testid="mkt-entries">
            {v.entries.map((e) => (
              <div key={e.id} className="box small" data-testid="mkt-entry" data-approval={e.approval} style={{ opacity: e.cancelled_at || e.approval === 'elutasitva' ? 0.55 : 1 }}>
                <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                  <span className="badge">{STATUS_LABEL[e.status]}</span><b>{e.platform}</b>{e.campaign && <span>· {e.campaign}</span>}
                  <span className="spacer" /><b>{e.status === 'visszaterites' ? '−' : ''}{huf(Number(e.amount_huf))}</b>
                </div>
                <div className="tiny muted">{e.currency !== 'HUF' ? `${Number(e.amount).toLocaleString('hu-HU')} ${e.currency} × ${e.fx_rate_to_huf} (${e.fx_date}) · ` : ''}{e.partner && `${e.partner} · `}{e.created_by_name ?? '—'}
                  {e.cancelled_at ? ' · visszavonva' : ''}{e.approval === 'var' ? ' · jóváhagyásra vár' : e.approval === 'jovahagyva' ? ` · túlkeret, jóváhagyta: ${e.approved_by_name ?? 'admin'} („${e.approval_reason}”)` : e.approval === 'elutasitva' ? ` · elutasítva („${e.approval_reason}”)` : ''}</div>
                {!e.cancelled_at && e.approval !== 'elutasitva' && (
                  <div className="row" style={{ gap: 6, marginTop: 4, flexWrap: 'wrap' }}>
                    {e.approval !== 'var' && e.status !== 'visszaterites' && (['tervezett', 'lekotott', 'elkoltott'] as const).filter((s) => s !== e.status).map((s) => (
                      <button key={s} className="btn ghost small" disabled={busy} onClick={() => act(e.id, { action: 'status', status: s }, 'Állapot módosítva.')}>→ {STATUS_LABEL[s]}</button>))}
                    {admin && e.approval === 'var' && <>
                      <button className="btn small" disabled={busy} data-testid="mkt-approve-entry" onClick={() => { const reason = prompt('Indoklás a jóváhagyáshoz:'); if (reason) void act(e.id, { action: 'approve', reason }, 'Jóváhagyva.'); }}>Jóváhagyom</button>
                      <button className="btn ghost small" disabled={busy} data-testid="mkt-reject-entry" onClick={() => { const reason = prompt('Miért utasítod el?'); if (reason) void act(e.id, { action: 'reject', reason }, 'Elutasítva.'); }}>Elutasítom</button></>}
                    <button className="btn ghost small" disabled={busy} onClick={() => confirm('Visszavonod ezt a tételt?') && act(e.id, { action: 'cancel' }, 'Visszavonva.')}>Visszavonás</button>
                  </div>)}
              </div>
            ))}
          </div>
        )}
        {v.months.length > 1 && <div className="tiny muted" data-testid="mkt-months">Korábbi hónapok: {v.months.filter((x) => x.month !== v.month).slice(0, 6).map((x) => `${x.month.slice(0, 7)}: ${huf(x.used)} / ${x.budgetHuf === null ? '—' : huf(x.budgetHuf)}`).join(' · ')}</div>}
      </div>
    </section>
  );
}
