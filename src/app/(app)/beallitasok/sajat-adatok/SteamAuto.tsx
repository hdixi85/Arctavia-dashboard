'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/components/api';
import type { SteamMonth } from '@/lib/steam-financial';

export type SteamViewData = {
  configured: boolean; requestedAt: string | null; lastSuccessAt: string | null;
  runs: { kind: string; started_at: string; finished_at: string | null; ok: boolean | null; dates_queued: number; dates_loaded: number; rows_loaded: number; calls: number; error: string | null }[];
  dates: { first: string | null; last: string | null; done: number; pending: number; failed: number; rows: number } | null;
  months: SteamMonth[];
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
  const byApp = new Map<string, SteamMonth[]>();
  for (const m of v.months) { const k = m.appid ?? '—'; byApp.set(k, [...(byApp.get(k) ?? []), m]); }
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
      {last?.ok === false && last.error && <div className="tiny b-bad" data-testid="steam-error">Utolsó futás hibája ({when(last.started_at)}): {last.error}</div>}
      {last?.ok && last.error && <div className="tiny muted">{last.error}</div>}
      <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
        <button className="btn" disabled={busy || !v.configured} onClick={() => post('ellenorzes')} data-testid="steam-check">Kapcsolat ellenőrzése</button>
        <button className="btn" disabled={busy || !v.configured} onClick={() => post('letoltes')} data-testid="steam-sync">Letöltés most</button>
        {d && d.failed > 0 && <button className="btn" disabled={busy} onClick={() => post('ujraproba')} data-testid="steam-retry">Sikertelen napok újra</button>}
      </div>
      {msg && <div className={`small ${msg.ok ? '' : 'b-bad'}`} role="status" data-testid="steam-msg">{msg.text}</div>}
      {!v.configured && <div className="tiny muted">A kulcsot a Renderben kell megadni (arctavia-desk és arctavia-desk-worker → Environment): STEAM_FINANCIAL_API_KEY. A kulcs soha nem jelenik meg itt.</div>}

      {byApp.size > 0 && <div className="stack" style={{ gap: 8 }} data-testid="steam-months">
        <b className="small">Havi összesítő alkalmazásonként</b>
        {[...byApp.entries()].map(([app, ms]) => (
          <div key={app} className="stack" style={{ gap: 4, minWidth: 0 }} data-testid="steam-app">
            <div className="small"><b>{ms[0].game_name ?? ms[0].app_name ?? 'Ismeretlen alkalmazás'}</b> <span className="tiny muted">appid {app}{ms[0].game_name && ms[0].app_name && ms[0].app_name !== ms[0].game_name ? ` · Steamen: ${ms[0].app_name}` : ''}</span></div>
            {ms.map((m) => (
              <div key={m.month} className="card small stack" style={{ gap: 2, minWidth: 0 }} data-testid="steam-month">
                <div><b>{m.month}</b> <span className="tiny muted">· {m.days} nap adata</span></div>
                <div style={{ overflowWrap: 'anywhere' }}>Nettó: <b>{usd(m.net_usd)}</b> · bruttó {usd(m.gross_usd)} · visszatérítés {usd(m.returns_usd)} · adó {usd(m.tax_usd)}</div>
                <div className="tiny" style={{ overflowWrap: 'anywhere' }}>Eladott: {n(m.units_sold)} db · visszaküldött: {n(m.units_returned)} db · nettó: {n(m.net_units)} db{m.activations ? ` · kulcs-aktiválás: ${n(m.activations)} db` : ''}</div>
              </div>
            ))}
          </div>
        ))}
        <div className="tiny muted">A hónap a Steam csendes-óceáni idő szerinti napjaiból áll. A „nap adata” azt mutatja, hány napra van eladási sor a hónapban. A visszaküldés a Steamnél negatív szám, változatlanul mutatjuk.</div>
      </div>}
    </div>
  );
}
