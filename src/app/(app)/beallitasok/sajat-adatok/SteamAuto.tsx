'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/components/api';
import type { SteamMonth, WishlistMonth } from '@/lib/steam-financial';

export type SteamViewData = {
  noData?: boolean; configured: boolean; requestedAt: string | null; lastSuccessAt: string | null;
  runs: { kind: string; started_at: string; finished_at: string | null; ok: boolean | null; dates_queued: number; dates_loaded: number; rows_loaded: number; calls: number; error: string | null }[];
  dates: { first: string | null; last: string | null; done: number; pending: number; failed: number; rows: number } | null;
  months: SteamMonth[];
  wishlist: {
    status: { apps: number; first: string | null; last: string | null; days: number; backlog: number } | null;
    months: WishlistMonth[]; errors: { appid: string; last_error: string }[]; lastRun: { started_at: string; ok: boolean | null; error: string | null } | null;
  };
};
const when = (s: string | null) => (s ? new Intl.DateTimeFormat('hu-HU', { timeZone: 'Europe/Budapest', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(s)) : '—');
const usd = (s: string | null) => (s === null ? '—' : `${Number(s) < 0 ? '−' : ''}$${new Intl.NumberFormat('hu-HU', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Math.abs(Number(s)))}`);
const n = (x: number | null) => (x === null ? '—' : new Intl.NumberFormat('hu-HU').format(x));

/** Leírás 15.1 – a Steam saját eladási adatainak napi automatikus letöltése (csak admin). */
export function SteamAuto({ v }: { v: SteamViewData }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const post = async (action: string) => {
    setBusy(true); setMsg(null);
    const r = await api<{ ok?: boolean; message?: string; error?: string; dates?: number }>('/api/own-data/steam', 'POST', { action });
    setBusy(false);
    if (!r.ok) { setMsg({ ok: false, text: r.data?.error ?? 'Nem sikerült.' }); return; }
    setMsg({ ok: r.data.ok !== false, text: r.data.message ?? (action === 'ujraproba' ? `${r.data.dates ?? 0} nap újra sorba állítva.` : 'Kész.') });
    router.refresh();
  };
  const last = v.runs.find((r) => r.kind === 'sync');
  const d = v.dates;
  // alkalmazásonként, hónaponként: eladás (PT napok) + kívánságlista (GMT napok)
  const apps = new Map<string, { name: string | null; steamName: string | null; months: Map<string, { s?: SteamMonth; w?: WishlistMonth }> }>();
  const app = (k: string) => { if (!apps.has(k)) apps.set(k, { name: null, steamName: null, months: new Map() }); return apps.get(k)!; };
  for (const m of v.months) { const a = app(m.appid ?? '—'); a.name ??= m.game_name; a.steamName ??= m.app_name; a.months.set(m.month, { ...a.months.get(m.month), s: m }); }
  for (const m of v.wishlist.months) { const a = app(m.appid); a.months.set(m.month, { ...a.months.get(m.month), w: m }); }
  const w = v.wishlist;
  return (
    <div className="card stack" style={{ gap: 8 }} data-testid="steam-auto">
      <b>Automatikus Steam-letöltés (napi)</b>
      <div className="tiny muted">Forrás: Steamworks pénzügyi API (XREAL Games Kft.). Naponta egyszer csak az új vagy változott napokat tölti le. Levelet nem küld, nem publikál. Összegek USD-ben, ahogy a Steam adja (bruttó, visszatérítés, adó, nettó).</div>
      <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
        <span className={`badge ${v.configured ? 'b-ok' : 'b-warn'}`} data-testid="steam-key">{v.configured ? 'Kulcs beállítva (Render)' : 'Nincs kulcs a szerveren'}</span>
        <span className="badge b-muted" data-testid="steam-last">Utolsó sikeres letöltés: {when(v.lastSuccessAt)}</span>
        {v.requestedAt && (!last || new Date(v.requestedAt) > new Date(last.started_at)) && <span className="badge b-info" data-testid="steam-requested">Letöltés kérve – hamarosan indul</span>}
      </div>
      {d && d.done + d.pending + d.failed > 0 && <div className="small" data-testid="steam-range">
        Betöltött napok: {d.done}{d.first ? ` (${d.first} – ${d.last}, csendes-óceáni idő szerint)` : ''} · sorok: {n(d.rows)}
        {d.pending > 0 && <> · várakozik: {d.pending}</>}{d.failed > 0 && <span className="b-bad"> · sikertelen: {d.failed}</span>}
      </div>}
      {v.noData && <div className="alert warn small" data-testid="steam-nodata">A letöltés lefut, de a Steam egyetlen napra sem adott eladási adatot. Valószínű ok: ez nem „Financial API Group” kulcs. A Steam leírása szerint: Steamworks → Users &amp; Permissions → Manage Groups → új „Financial API Group” csoport; a kulcs az új csoport oldalán jelenik meg. Ezt írd be a Renderbe (arctavia-desk és arctavia-desk-worker → Environment) a STEAM_FINANCIAL_API_KEY helyére, majd nyomd meg lent a „Teljes újratöltés az elejétől” gombot.</div>}
      {last?.ok === false && last.error && <div className="tiny b-bad" data-testid="steam-error">Utolsó futás hibája ({when(last.started_at)}): {last.error}</div>}
      {last?.ok && last.error && <div className="tiny muted">{last.error}</div>}
      {w.status && (w.status.apps > 0 || w.status.days > 0) && <div className="small" data-testid="steam-wl-range">
        Kívánságlista: {w.status.days} nap betöltve{w.status.first ? ` (${w.status.first} – ${w.status.last}, GMT szerint)` : ''} · {w.status.apps} alkalmazás
        {w.status.backlog > 1 && <> · még letöltendő: kb. {n(w.status.backlog)} nap (10 percenként halad)</>}
      </div>}
      {w.lastRun?.ok === false && w.lastRun.error && <div className="tiny b-bad" data-testid="steam-wl-error">Kívánságlista-letöltés hibája ({when(w.lastRun.started_at)}): {w.lastRun.error}</div>}
      {w.errors.map((e) => <div key={e.appid} className="tiny b-bad">Kívánságlista, appid {e.appid}: {e.last_error}</div>)}
      <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
        <button className="btn" disabled={busy || !v.configured} onClick={() => post('ellenorzes')} data-testid="steam-check">Kapcsolat ellenőrzése</button>
        <button className="btn" disabled={busy || !v.configured} onClick={() => post('letoltes')} data-testid="steam-sync">Letöltés most</button>
        <button className="btn" disabled={busy || !v.configured} onClick={() => { if (confirm('Elölről töltsem le az összes Steam-napot? (pl. kulcscsere után; meglévő adat nem vész el)')) post('ujratoltes'); }} data-testid="steam-restart">Teljes újratöltés az elejétől</button>
        {d && d.failed > 0 && <button className="btn" disabled={busy} onClick={() => post('ujraproba')} data-testid="steam-retry">Sikertelen napok újra</button>}
      </div>
      {msg && <div className={`small ${msg.ok ? '' : 'b-bad'}`} role="status" data-testid="steam-msg">{msg.text}</div>}
      {!v.configured && <div className="tiny muted">A kulcsot a Renderben kell megadni (arctavia-desk és arctavia-desk-worker → Environment): STEAM_FINANCIAL_API_KEY. A kulcs soha nem jelenik meg itt.</div>}

      {apps.size > 0 && <div className="stack" style={{ gap: 8 }} data-testid="steam-months">
        <b className="small">Havi összesítő alkalmazásonként</b>
        {[...apps.entries()].map(([id, a]) => (
          <div key={id} className="stack" style={{ gap: 4, minWidth: 0 }} data-testid="steam-app">
            <div className="small"><b>{a.name ?? a.steamName ?? 'Ismeretlen alkalmazás'}</b> <span className="tiny muted">appid {id}{a.name && a.steamName && a.steamName !== a.name ? ` · Steamen: ${a.steamName}` : ''}</span></div>
            {[...a.months.entries()].sort((x, y) => y[0].localeCompare(x[0])).slice(0, 36).map(([month, { s: m, w: wl }]) => (
              <div key={month} className="card small stack" style={{ gap: 2, minWidth: 0 }} data-testid="steam-month">
                <div><b>{month}</b>{m && <span className="tiny muted"> · {m.days} nap eladási adata</span>}</div>
                {m ? <>
                  <div style={{ overflowWrap: 'anywhere' }}>Nettó: <b>{usd(m.net_usd)}</b> · bruttó {usd(m.gross_usd)} · visszatérítés {usd(m.returns_usd)} · adó {usd(m.tax_usd)}</div>
                  <div className="tiny" style={{ overflowWrap: 'anywhere' }}>Eladott: {n(m.units_sold)} db · visszaküldött: {n(m.units_returned)} db · nettó: {n(m.net_units)} db{m.activations ? ` · kulcs-aktiválás: ${n(m.activations)} db` : ''}</div>
                </> : <div className="tiny muted">Ebben a hónapban nincs eladási sor.</div>}
                {wl && <div className="tiny" style={{ overflowWrap: 'anywhere' }} data-testid="steam-wl-month">Kívánságlista ({wl.days} nap): {wl.adds === null ? '—' : `+${n(wl.adds)}`} új · {wl.deletes === null ? '—' : `−${n(wl.deletes)}`} törölt · {n(wl.purchases)} megvásárolta · {n(wl.gifts)} ajándék</div>}
              </div>
            ))}
          </div>
        ))}
        <div className="tiny muted">Az eladási hónap a Steam csendes-óceáni idő szerinti napjaiból áll, a kívánságlista GMT szerinti napokból (a Steam így adja). A visszaküldés a Steamnél negatív szám, változatlanul mutatjuk. Az utolsó 36 hónap látszik.</div>
      </div>}
    </div>
  );
}
