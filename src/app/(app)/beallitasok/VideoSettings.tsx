'use client';
import { useState } from 'react';
import { Note, useAct } from '@/components/MarketingPlan';

const YT: Record<string, ['ok' | 'warn' | 'bad', string]> = {
  ok: ['ok', 'A YouTube-csatorna összekapcsolva.'], nincs_kliens: ['bad', 'Hiányzik a GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET a szerver beállításaiból.'], nem_admin: ['bad', 'Csak admin kapcsolhatja össze a csatornát.'],
  megszakitva: ['warn', 'A Google-jóváhagyás megszakadt. Próbáld újra.'], ervenytelen: ['bad', 'Lejárt kérés. Indítsd újra az összekapcsolást.'], nincs_refresh: ['bad', 'A Google nem adott tartós hozzáférést. Próbáld újra.'],
  nincs_jog: ['bad', 'A Google-ablakban mindkét jogot engedélyezd (feltöltés és megtekintés).'], nincs_csatorna: ['bad', 'Ehhez a Google-fiókhoz nem tartozik YouTube-csatorna. Válaszd azt a fiókot, amelyiké a csatorna.'],
  hiba: ['bad', 'Nem sikerült. Nézd meg, hogy a Google Cloudban be van-e kapcsolva a „YouTube Data API v3”, és jó-e az átirányítási cím.'],
};
/** Videótár (Cloudflare R2) és a saját YouTube-csatorna. Titkot nem mutat és nem kér: a kulcsok a Renderbe kerülnek. */
export function VideoSettings({ missing, cors, yt, ytClient, redirect, result, daily, max }: { missing: string[]; cors: string; yt: { title: string; connectedAt: string; broken: boolean } | null; ytClient: boolean; redirect: string; result?: string; daily: number; max: number }) {
  const { busy, msg, setMsg, act } = useAct(), y = useAct();
  const [n, setN] = useState(daily);
  const m = result ? YT[result] : null;
  return (
    <>
      <div className="card stack small" id="videotar" data-testid="vs"><b>Videótár</b>
        {missing.length > 0 ? <div data-testid="vs-missing">Még nincs bekötve. A Renderben (web és worker) ezek hiányoznak vagy hibásak: <b>{missing.join(', ')}</b></div>
          : <div className="row"><span>A kulcsok megvannak.</span><span className="spacer" /><button className="btn small" disabled={busy} onClick={() => act('/api/settings/video', 'POST', { action: 'check' }, 'Működik: írni, olvasni és törölni is tudok.')} data-testid="vs-check">Kapcsolat ellenőrzése</button></div>}
        <details className="box"><summary>Engedély a böngészős feltöltéshez (CORS)</summary><div className="stack" style={{ marginTop: 6 }}>
          <div className="muted">Cloudflare → R2 → a vödör → Settings → CORS Policy → Add CORS policy → JSON fül: ezt másold be, és Save.</div>
          <textarea readOnly rows={9} value={cors} aria-label="CORS-beállítás" style={{ fontFamily: 'monospace' }} data-testid="vs-cors" />
          <div><button className="btn small" onClick={async () => { try { await navigator.clipboard.writeText(cors); setMsg({ t: 'ok', m: 'Kimásolva.' }); } catch { setMsg({ t: 'bad', m: 'Nem tudtam kimásolni, jelöld ki a szöveget.' }); } }}>Másolás</button></div></div></details>
        <Note msg={msg} id="vs-msg" />
      </div>
      <div className="card stack small" data-testid="vs-yt"><b>YouTube-csatorna</b>
        {m && <div className={`alert ${m[0]}`} role="status">{m[1]}</div>}
        <div>{yt ? <>Összekapcsolva: <b>{yt.title}</b></> : 'Még nincs összekapcsolva, ezért az app nem tud videót kitenni.'}</div>
        {yt?.broken && <div className="alert bad">A kapcsolat lejárt, addig egyetlen videó sem megy ki. Kapcsold össze újra. Ha hetente lejár: a Google Cloudban az alkalmazás állapota legyen „In production”.</div>}
        <div className="row"><a className={`btn small ${yt && !yt.broken ? '' : 'primary'}`} href="/api/settings/video/youtube/connect" data-testid="vs-yt-connect">{yt ? 'Újra összekapcsolom' : 'Összekapcsolom'}</a>
          {yt && <button className="btn ghost small" disabled={y.busy} onClick={() => confirm('Leválasztod a YouTube-csatornát? Addig egyetlen videó sem megy ki.') && y.act('/api/settings/video', 'POST', { action: 'disconnect' }, 'Leválasztva.')}>Leválasztás</button>}</div>
        {!ytClient && <div className="alert warn">Hiányzik a Google-kliens (GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET) a Renderből.</div>}
        {!yt && <div className="muted">A Google Cloudban ezt az átirányítási címet kell felvenni: <code style={{ overflowWrap: 'anywhere' }} data-testid="vs-yt-redirect">{redirect}</code></div>}
        <div className="field"><label htmlFor="vs-d">Legfeljebb ennyi videó mehet ki naponta (összesen)</label><div className="row"><input id="vs-d" type="number" min={0} max={max} value={n} onChange={(e) => setN(Number(e.target.value))} style={{ maxWidth: 100 }} data-testid="vs-daily" /><button className="btn small" disabled={y.busy || n === daily || !Number.isInteger(n) || n < 0 || n > max} onClick={() => y.act('/api/settings/video', 'POST', { action: 'daily', n }, 'Mentve.')} data-testid="vs-daily-save">Mentés</button></div></div>
        <Note msg={y.msg} id="vs-yt-msg" />
      </div>
    </>
  );
}
