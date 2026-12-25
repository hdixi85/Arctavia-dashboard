'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/components/api';

type Key = { id: string; label: string; created_at: string; last_used_at: string | null; revoked_at: string | null };
const dt = (s: string | null) => (s ? new Date(s).toLocaleString('hu-HU', { timeZone: 'Europe/Budapest', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');

/** Külső AI mód (chat) + betöltési kulcsok – csak admin. A kulcs csak egyszer látszik. */
export function ExternalAi({ mode, keys }: { mode: 'kulso' | 'api'; keys: Key[] }) {
  const router = useRouter();
  const [shown, setShown] = useState('');
  const [msg, setMsg] = useState('');
  const call = async (payload: unknown, ok: string) => {
    const r = await api<{ error?: string; key?: string }>('/api/settings/ai', 'POST', payload);
    setMsg(r.ok ? ok : r.data?.error ?? 'Nem sikerült.');
    if (r.ok && r.data.key) setShown(r.data.key);
    router.refresh();
  };
  const active = keys.filter((k) => !k.revoked_at);
  return (
    <div className="stack small" data-testid="external-ai">
      <div><b>AI-mód: {mode === 'kulso' ? 'Külső (chat) – az app nem hív API-t' : 'Az app hívja az API-t (költségkerettel)'}</b></div>
      <div className="tiny muted">Külső módban az összefoglalót, a választerveket és a creator-keresést a chat (Claude) készíti a Claude-előfizetésed keretéből, és a betöltési kulccsal tölti be ide.
        Az app ilyenkor szabályalapon sorolja be a leveleket; API-költség nincs. Levelet a chat nem küld – az app küldi: a bekapcsolt önálló témákban magától, minden mást a te jóváhagyásoddal.</div>
      <div className="row" style={{ gap: 6 }}>
        {mode === 'api'
          ? <button className="btn small" onClick={() => call({ mode: 'kulso' }, 'Külső mód bekapcsolva – az app nem hív AI-t.')} data-testid="mode-kulso">Átváltás külső (chat) módra</button>
          : <button className="btn ghost small" onClick={() => confirm('Visszaváltasz? Az app újra hívja az Anthropic API-t (költséggel, a havi keretig).') && call({ mode: 'api' }, 'Az app újra az API-t használja.')} data-testid="mode-api">Vissza az API-ra</button>}
      </div>
      <div className="sec">Betöltési kulcs (a chatnek)</div>
      <div className="tiny muted">Csak betöltésre jó: a chat lekérheti, mire vár az app, és betöltheti az eredményt. Levelet küldeni, beállítást módosítani nem tud. Ha kiszivárogna, vond vissza, és készíts újat.</div>
      {shown && <div className="alert warn" data-testid="ingest-key-shown">Ez a kulcs <b>csak most</b> látszik – másold ki, és add meg a chatben (utána ezt az ablakot zárd be):
        <div style={{ fontFamily: 'monospace', overflowWrap: 'anywhere', marginTop: 6, userSelect: 'all' }} data-testid="ingest-key">{shown}</div>
        <button className="btn small" style={{ marginTop: 6 }} onClick={() => navigator.clipboard?.writeText(shown).then(() => setMsg('Kimásolva.'))}>Másolás</button></div>}
      {active.map((k) => <div key={k.id} className="row" style={{ gap: 6 }} data-testid="ingest-key-row"><span style={{ flex: 1 }}>{k.label} · létrehozva {dt(k.created_at)} · utoljára használva {dt(k.last_used_at)}</span>
        <button className="btn ghost small" onClick={() => confirm('Visszavonod a kulcsot? A chat ezután nem tud betölteni, amíg nem adsz újat.') && call({ revokeKey: k.id }, 'Kulcs visszavonva.')}>Visszavonás</button></div>)}
      <button className="btn small" onClick={() => call({ newKey: 'Chat (Claude)' }, 'Új kulcs elkészült.')} data-testid="ingest-key-new">{active.length ? 'Új kulcs (a régi is marad, amíg vissza nem vonod)' : 'Betöltési kulcs létrehozása'}</button>
      {msg && <div className="tiny" role="status">{msg}</div>}
    </div>
  );
}
