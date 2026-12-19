'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/components/api';
import type { Deal } from '@/lib/creators/deals';
import { DEAL_STATUS_LABEL } from '@/lib/creators/deals-shared';

const fmt = (n: number, cur: string) => `${n.toLocaleString('hu-HU', { maximumFractionDigits: 2 })} ${cur}`;
const EMPTY = { gameId: '', platform: 'YouTube', deliverable: '', dueDate: '', trackingUrl: '', note: '', amount: '', currency: 'HUF', fx: '', fxDate: '', over: false, reason: '' };

/** Fizetett együttműködések (V1.8 11. + 20.) – napló: az app nem fizet, nem küld; a költség a marketingbüdzsébe kerül. Csak Admin és Csapattag látja. */
export function CreatorDeals({ creatorId, deals, games, isAdmin }: { creatorId: string; deals: Deal[]; games: { id: string; name: string }[]; isAdmin: boolean }) {
  const router = useRouter();
  const [f, setF] = useState({ ...EMPTY, gameId: games[0]?.id ?? '' });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [done, setDone] = useState<Record<string, { url: string; ok: boolean }>>({});
  const cost = () => f.amount ? { amount: Number(f.amount.replace(',', '.')), currency: f.currency.toUpperCase(), fxRateToHuf: f.fx ? Number(f.fx.replace(',', '.')) : null, fxDate: f.fxDate || null,
    approveOverBudget: f.over || undefined, approvalReason: f.over ? f.reason : undefined } : null;
  const show = (r: { ok: boolean; data: { error?: string; warnings?: string[] } | null }, okText: string) => {
    setMsg(r.ok ? [okText, ...(r.data?.warnings ?? [])].join(' ') : r.data?.error ?? 'Nem sikerült.');
    if (r.ok) router.refresh();
    return r.ok;
  };
  const act = async (id: string, payload: object, okText: string) => {
    setBusy(true);
    const r = await api<{ error?: string; warnings?: string[] }>(`/api/creators/${creatorId}/deals/${id}`, 'POST', payload);
    setBusy(false); show(r, okText);
  };
  const open = deals.filter((d) => d.status === 'egyeztetes' || d.status === 'megallapodva').length;
  return (
    <details className="card" open={deals.length > 0} data-testid="creator-deals">
      <summary><b>💰 Fizetett együttműködések</b> <span className="tiny muted">({deals.length}{open ? `, ${open} folyamatban` : ''})</span></summary>
      <div className="stack" style={{ gap: 8, marginTop: 8 }}>
        <div className="tiny muted">Csak napló: az app nem fizet, nem köt szerződést és nem ír senkinek. A fizetett tartalmat a platformon hirdetésként kell jelölni – teljesítettnek csak akkor jelölhető, ha ezt megnézted.</div>
        {msg && <div className="card small" role="status" data-testid="deal-msg">{msg}</div>}
        {deals.length === 0 && <p className="empty">Még nincs fizetett együttműködés.</p>}
        {deals.map((d) => (
          <div key={d.id} className="card small stack" style={{ gap: 4 }} data-testid="deal-card">
            <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
              <b style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>{d.game_name} · {d.platform}</b>
              <span className={`badge ${d.status === 'teljesitve' ? 'b-ok' : d.status === 'elmaradt' ? 'b-muted' : d.late ? 'b-warn' : ''}`} data-testid="deal-status">
                {DEAL_STATUS_LABEL[d.status]}{d.late ? ' · késik' : ''}</span>
            </div>
            <div style={{ overflowWrap: 'anywhere' }}>{d.deliverable}</div>
            <div className="tiny muted">
              {d.due_date && <>Határidő: {d.due_date} · </>}
              {d.cost ? <span data-testid="deal-cost">Költség: {fmt(d.cost.amount, d.cost.currency)}{d.cost.currency !== 'HUF' ? ` (${fmt(d.cost.amount_huf, 'Ft')})` : ''}{d.cost.cancelled ? ' · visszavonva' : d.cost.approval === 'var' ? ' · túlkeret, admin-jóváhagyásra vár' : d.cost.approval === 'elutasitva' ? ' · túlkeret elutasítva' : ''}</span> : 'Költség nincs rögzítve'}
            </div>
            {d.tracking_url && <div className="tiny" style={{ overflowWrap: 'anywhere' }}>Követő link: <a href={d.tracking_url} target="_blank" rel="noopener noreferrer" data-testid="deal-tracking">{d.tracking_url}</a></div>}
            {d.content_url && <div className="tiny" style={{ overflowWrap: 'anywhere' }}>Megjelent: <a href={d.content_url} target="_blank" rel="noopener noreferrer">{d.content_url}</a>
              {d.disclosure_checked_at && <> · hirdetésjelölés ellenőrizve{d.disclosure_checked_by_name ? ` (${d.disclosure_checked_by_name})` : ''}</>}</div>}
            {d.note && <div className="tiny muted" style={{ overflowWrap: 'anywhere' }}>{d.note}</div>}
            {d.status === 'egyeztetes' && <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
              <button className="btn small" disabled={busy} onClick={() => act(d.id, { action: 'status', status: 'megallapodva' }, 'Megállapodva.')} data-testid="deal-agree">Megállapodtunk</button>
              <button className="btn ghost small" disabled={busy} onClick={() => confirm('Elmaradt? Ezután nem nyitható újra.') && act(d.id, { action: 'status', status: 'elmaradt' }, 'Elmaradtnak jelölve.')}>Elmaradt</button></div>}
            {d.status === 'megallapodva' && <div className="stack" style={{ gap: 4 }}>
              <input type="url" placeholder="A megjelent tartalom linkje (https://…)" aria-label="Megjelent tartalom linkje" value={done[d.id]?.url ?? ''}
                onChange={(e) => setDone({ ...done, [d.id]: { url: e.target.value, ok: done[d.id]?.ok ?? false } })} data-testid="deal-content" />
              <label className="tiny row" style={{ gap: 6, alignItems: 'flex-start' }}>
                <input type="checkbox" checked={done[d.id]?.ok ?? false} onChange={(e) => setDone({ ...done, [d.id]: { url: done[d.id]?.url ?? '', ok: e.target.checked } })} data-testid="deal-disclosure" />
                <span>Megnéztem: a tartalomban látszik a hirdetésjelölés (pl. YouTube „Fizetett promóciót tartalmaz”, TikTok „Fizetett partnerség”, #ad).</span></label>
              <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                <button className="btn small" disabled={busy || !done[d.id]?.url || !done[d.id]?.ok} data-testid="deal-done"
                  onClick={() => act(d.id, { action: 'teljesitve', contentUrl: done[d.id].url, disclosureOk: done[d.id].ok }, 'Teljesítettnek jelölve.')}>Teljesítve</button>
                <button className="btn ghost small" disabled={busy} onClick={() => confirm('Elmaradt? Ezután nem nyitható újra.') && act(d.id, { action: 'status', status: 'elmaradt' }, 'Elmaradtnak jelölve.')}>Elmaradt</button>
              </div></div>}
          </div>
        ))}

        <details className="small" data-testid="deal-new">
          <summary>+ Új fizetett együttműködés</summary>
          <form className="stack" style={{ gap: 6, marginTop: 6 }} onSubmit={async (e) => {
            e.preventDefault(); setBusy(true);
            const r = await api<{ error?: string; warnings?: string[] }>(`/api/creators/${creatorId}/deals`, 'POST', { gameId: f.gameId, platform: f.platform, deliverable: f.deliverable,
              dueDate: f.dueDate || null, trackingUrl: f.trackingUrl || null, note: f.note, cost: cost() });
            setBusy(false);
            if (show(r, 'Rögzítve.')) setF({ ...EMPTY, gameId: f.gameId });
          }}>
            <div className="grid2">
              <select value={f.gameId} onChange={(e) => setF({ ...f, gameId: e.target.value })} aria-label="Játék" required data-testid="deal-game">
                {games.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select>
              <input type="text" value={f.platform} onChange={(e) => setF({ ...f, platform: e.target.value })} placeholder="Platform (pl. YouTube)" aria-label="Platform" required maxLength={60} />
            </div>
            <input type="text" value={f.deliverable} onChange={(e) => setF({ ...f, deliverable: e.target.value })} placeholder="Mit vállalt? (pl. 1 hosszú videó + 1 Shorts)" aria-label="Vállalás" required minLength={3} maxLength={500} data-testid="deal-deliverable" />
            <label className="tiny">Határidő (nem kötelező)<input type="date" value={f.dueDate} onChange={(e) => setF({ ...f, dueDate: e.target.value })} aria-label="Határidő" /></label>
            <input type="url" value={f.trackingUrl} onChange={(e) => setF({ ...f, trackingUrl: e.target.value })} placeholder="Affiliate-link (üresen: UTM-link a bolti oldalból)" aria-label="Affiliate-link" maxLength={500} />
            <div className="grid2">
              <input type="text" inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} placeholder="Költség (nem kötelező)" aria-label="Költség" data-testid="deal-amount" />
              <input type="text" value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value })} placeholder="Deviza (HUF, EUR, USD)" aria-label="Deviza" maxLength={3} />
            </div>
            {f.amount && f.currency.toUpperCase() !== 'HUF' && <div className="grid2">
              <input type="text" inputMode="decimal" value={f.fx} onChange={(e) => setF({ ...f, fx: e.target.value })} placeholder={`1 ${f.currency.toUpperCase()} = ? Ft`} aria-label="Árfolyam" />
              <input type="date" value={f.fxDate} onChange={(e) => setF({ ...f, fxDate: e.target.value })} aria-label="Árfolyam dátuma" /></div>}
            {f.amount && isAdmin && <label className="tiny row" style={{ gap: 6 }}><input type="checkbox" checked={f.over} onChange={(e) => setF({ ...f, over: e.target.checked })} />Ha túllépi a keretet, jóváhagyom (indoklással)</label>}
            {f.over && <input type="text" value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} placeholder="Indoklás (legalább 5 karakter)" aria-label="Túlkeret indoklása" maxLength={500} />}
            <textarea value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} rows={2} placeholder="Megjegyzés (nem kötelező)" aria-label="Megjegyzés" maxLength={1000} />
            <div className="tiny muted">A költség „tervezett” tételként a játék marketingbüdzséjébe kerül (a határidő hónapjára): 80%-nál figyelmeztet, a keret túllépése admin-jóváhagyást kér.</div>
            <button className="btn" disabled={busy || !f.gameId} data-testid="deal-save">Rögzítés</button>
          </form>
        </details>
      </div>
    </details>
  );
}
