'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/components/api';

const MSG: Record<string, [string, string]> = {
  ok: ['ok', 'A Gmail csatlakoztatva.'], nincs_kliens: ['bad', 'Hiányzik a GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET a szerver beállításaiból.'],
  nem_admin: ['bad', 'Csak admin csatlakoztathatja a Gmailt.'], megszakitva: ['warn', 'A Google-jóváhagyás megszakadt – próbáld újra.'],
  ervenytelen: ['bad', 'Érvénytelen vagy lejárt kérés – indítsd újra a csatlakoztatást.'], nincs_refresh: ['bad', 'A Google nem adott tartós hozzáférést – próbáld újra.'],
  rossz_fiok: ['bad', 'Nem az info@ fiókkal léptél be. Jelentkezz ki a Google-ből (vagy válaszd a fiókváltást), és az info@arctavia.games fiókkal próbáld újra.'],
  hiba: ['bad', 'A csatlakoztatás nem sikerült – nézd meg, hogy a Google Cloudban jó-e az átirányítási cím.'],
};
export function GmailConnect({ provider, connected, account, redirect, result, isAdmin, clientSet, missing = [] }: {
  provider: string; connected: boolean; account: string | null; redirect: string; result?: string; isAdmin: boolean; clientSet: boolean; missing?: string[];
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const m = result ? MSG[result] : null;
  if (provider !== 'gmail') return <p className="small muted" style={{ margin: 0 }}>Most a demó postafiók fut (MAIL_PROVIDER=demo).</p>;
  return (
    <div className="stack small">
      {m && <div className={`alert ${m[0]}`} role="status">{m[1]}</div>}
      <div>{connected ? <>Csatlakoztatva: <b>{account}</b></> : 'A Gmail még nincs csatlakoztatva.'}</div>
      {connected && missing.length > 0 && <div className="alert warn" data-testid="gmail-missing-scopes">Új jogosultság kell ehhez: <b>{missing.join(', ')}</b>. Nyomd meg az „Újracsatlakoztatás” gombot, és a Google-ablakban engedélyezd (előtte a Google Cloudban kapcsold be a Google Calendar API-t).</div>}
      {isAdmin && (
        <div className="row">
          <a className={`btn ${connected ? '' : 'primary'}`} href="/api/gmail/connect" aria-disabled={!clientSet} data-testid="gmail-connect">{connected ? 'Újracsatlakoztatás' : 'Gmail csatlakoztatása'}</a>
          {connected && <button className="btn ghost" disabled={busy} onClick={async () => { if (!confirm('Leválasztod a Gmailt? A levelek szinkronja és a küldés leáll, amíg újra nem csatlakoztatod.')) return; setBusy(true); await api('/api/gmail/disconnect', 'POST', {}); setBusy(false); router.refresh(); }}>Leválasztás</button>}
        </div>
      )}
      {!clientSet && <div className="alert warn">Előbb a Google Cloudban létrehozott OAuth-kliens azonosítóját és titkát kell beírni a tárhely beállításaiba (GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET).</div>}
      <div className="muted">A Google Cloudban ezt az átirányítási címet kell megadni: <code data-testid="redirect-uri" style={{ overflowWrap: 'anywhere' }}>{redirect}</code></div>
      <div className="tiny muted">Belépéskor az <b>info@arctavia.games</b> fiókot válaszd. A hozzáférés titkosítva tárolódik; más fiókot a rendszer nem fogad el.</div>
    </div>
  );
}
