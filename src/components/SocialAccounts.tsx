'use client';
import { useState } from 'react';
import { Status, Toggle } from '@/components/Toggle';
import { useRouter } from 'next/navigation';
import { api } from './api';
import { CAPS, CAP_LABEL, CAP_STATE_LABEL, PLATFORMS, PLATFORM_LABEL, PLATFORM_NEEDS, type Cap, type CapState, type SocialPlatform } from '@/lib/social-shared';

/** Social Inbox → Fiókok: saját közösségi fiókok, képesség-mátrix, AI-feldolgozás engedélye (csak admin, indoklással). Jelszót / tokent az app nem kér. */
export type AccountView = {
  id: string; platform: SocialPlatform; name: string; url: string; external_id: string | null; game_ids: string[]; owner_id: string | null; owner_name: string | null;
  language: string; ai_allowed: boolean; ai_allowed_note: string; active: boolean; last_sync_at: string | null; last_sync_error: string | null; caps: Record<Cap, CapState>;
};
const CAP_COLOR: Record<CapState, string> = { api: 'var(--ok)', kezi: 'var(--warn)', nincs: 'var(--muted)' };
const G2 = { gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)' } as const;
const when = (s: string | null) => (s ? new Intl.DateTimeFormat('hu-HU', { timeZone: 'Europe/Budapest', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(s)) : 'még nem');
type Form = { platform: SocialPlatform; name: string; url: string; externalId: string; gameIds: string[]; ownerId: string; language: string; active: boolean };
const empty: Form = { platform: 'youtube', name: '', url: '', externalId: '', gameIds: [], ownerId: '', language: 'en', active: true };

function AccountForm({ pid, initial, games, people, onSave, busy, saveLabel }: { pid: string; initial: Form; games: { id: string; name: string }[]; people: { id: string; name: string }[]; onSave: (f: Form) => unknown; busy: boolean; saveLabel: string }) {
  const [f, setF] = useState(initial);
  return (
    <div className="stack" style={{ marginTop: 6 }}>
      <div className="grid2" style={G2}>
        <div className="field"><label htmlFor={`${pid}-platform`}>Platform</label>
          <select id={`${pid}-platform`} value={f.platform} onChange={(e) => setF({ ...f, platform: e.target.value as SocialPlatform, externalId: e.target.value === 'youtube' ? f.externalId : '' })} data-testid="sacc-platform">
            {PLATFORMS.map((p) => <option key={p} value={p}>{PLATFORM_LABEL[p]}</option>)}</select></div>
        <div className="field"><label htmlFor={`${pid}-name`}>Név</label><input id={`${pid}-name`} type="text" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} data-testid="sacc-name" /></div>
      </div>
      <div className="field"><label htmlFor={`${pid}-url`}>Link (https://…)</label><input id={`${pid}-url`} type="text" inputMode="url" value={f.url} onChange={(e) => setF({ ...f, url: e.target.value })} data-testid="sacc-url" /></div>
      {f.platform === 'youtube' && <div className="field"><label htmlFor={`${pid}-ext`}>YouTube-csatorna azonosító (UC…, 24 karakter)</label>
        <input id={`${pid}-ext`} type="text" value={f.externalId} onChange={(e) => setF({ ...f, externalId: e.target.value.trim() })} data-testid="sacc-ext" />
        <span className="tiny muted">YouTube Studio → Beállítások → Csatorna → Speciális beállítások → Csatornaazonosító.</span></div>}
      <div className="grid2" style={G2}>
        <div className="field"><label htmlFor={`${pid}-owner`}>Felelős</label>
          <select id={`${pid}-owner`} value={f.ownerId} onChange={(e) => setF({ ...f, ownerId: e.target.value })}><option value="">—</option>{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div>
        <div className="field"><label htmlFor={`${pid}-lang`}>Nyelv (pl. en, hu)</label><input id={`${pid}-lang`} type="text" maxLength={10} value={f.language} onChange={(e) => setF({ ...f, language: e.target.value })} /></div>
      </div>
      <div className="field"><label htmlFor={`${pid}-games`}>Játékok (több is lehet)</label>
        <select id={`${pid}-games`} multiple size={Math.min(5, Math.max(2, games.length))} value={f.gameIds} onChange={(e) => setF({ ...f, gameIds: Array.from(e.target.selectedOptions, (o) => o.value) })} data-testid="sacc-games">
          {games.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select></div>
      {saveLabel !== 'Fiók felvétele' && <Toggle on={f.active} onChange={(n) => setF({ ...f, active: n })} label="Fiók aktív" note="A „Mentés” gombbal lép életbe." testid="sacc-active" />}
      <button className="btn primary" disabled={busy || !f.name.trim()} onClick={() => onSave(f)} data-testid="sacc-save">{saveLabel}</button>
    </div>
  );
}

export function SocialAccounts({ accounts, admin, games, people, hasYoutubeKey }: { accounts: AccountView[]; admin: boolean; games: { id: string; name: string }[]; people: { id: string; name: string }[]; hasYoutubeKey: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ t: 'ok' | 'bad'; m: string } | null>(null);
  const [edit, setEdit] = useState<string | null>(null);
  const [aiNote, setAiNote] = useState<Record<string, string>>({});
  const [addKey, setAddKey] = useState(0);   // sikeres felvétel után új (üres, becsukott) űrlap – ne lehessen véletlenül kétszer felvenni
  const call = async (url: string, body: Record<string, unknown>, ok: string) => {
    setBusy(true);
    const r = await api<{ error?: string }>(url, 'POST', body);
    setBusy(false);
    if (!r.ok) { setMsg({ t: 'bad', m: r.data?.error ?? 'Nem sikerült.' }); return false; }
    setMsg({ t: 'ok', m: ok }); setEdit(null); router.refresh(); return true;
  };
  const payload = (f: Form) => ({ platform: f.platform, name: f.name, url: f.url, externalId: f.platform === 'youtube' && f.externalId ? f.externalId : null, gameIds: f.gameIds, ownerId: f.ownerId || null, language: f.language || 'en' });
  return (
    <div className="stack" data-testid="sacc">
      {!hasYoutubeKey && <div className="alert warn small" data-testid="sacc-nokey">Nincs YOUTUBE_API_KEY a szerveren – a YouTube-kommentek letöltése addig kézi (a kulcs ugyanaz, mint a Tartalmaknál).</div>}
      {msg && <div className={`alert ${msg.t} small`} role="status" data-testid="sacc-msg">{msg.m}</div>}
      {accounts.length === 0 && <div className="card small muted" data-testid="sacc-empty">Még nincs felvett fiók.</div>}
      {accounts.map((a) => (
        <div key={a.id} className="card stack" style={{ gap: 6, opacity: a.active ? 1 : 0.6 }} data-testid="sacc-item">
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            <span className="badge">{PLATFORM_LABEL[a.platform]}</span><b>{a.name}</b>{!a.active && <span className="tiny muted">inaktív</span>}
            <span className="spacer" />{a.url && <a className="tiny" href={a.url} target="_blank" rel="noopener noreferrer">megnyitás</a>}
          </div>
          <div className="tiny muted">Felelős: {a.owner_name ?? '—'} · nyelv: {a.language}{a.external_id ? ` · ${a.external_id}` : ''}{a.platform === 'youtube' ? ` · utolsó letöltés: ${when(a.last_sync_at)}` : ''}</div>
          {a.last_sync_error && <div className="alert bad small" data-testid="sacc-error">{a.last_sync_error}</div>}
          <table className="small" style={{ width: '100%', borderCollapse: 'collapse' }} data-testid="sacc-caps"><tbody>
            {CAPS.map((c) => <tr key={c}><td style={{ padding: '2px 0' }}>{CAP_LABEL[c]}</td><td style={{ textAlign: 'right', color: CAP_COLOR[a.caps[c]] }} data-cap={c} data-state={a.caps[c]}>{CAP_STATE_LABEL[a.caps[c]]}</td></tr>)}
          </tbody></table>
          <div className="tiny muted">{PLATFORM_NEEDS[a.platform]}</div>
          <div className="box small" data-testid="sacc-ai" data-on={a.ai_allowed ? '1' : '0'}>
            <div className="row" style={{ gap: 8 }}><b>Átadás a Claude-nak (prioritás, összefoglaló, válaszjavaslat)</b>{a.ai_allowed ? <Status kind="fut">BE</Status> : <Status kind="ki">KI</Status>}</div>
            {a.ai_allowed && a.ai_allowed_note && <div className="tiny muted">Indoklás: {a.ai_allowed_note}</div>}
            {admin && (a.ai_allowed
              ? <div className="row" style={{ marginTop: 4 }}><button className="btn ghost small" disabled={busy} data-testid="sacc-ai-off" onClick={() => call(`/api/social/accounts/${a.id}`, { action: 'ai', allowed: false, note: '' }, 'Kikapcsolva – a Claude ennél a fióknál nem kap tételt.')}>Kikapcsolás</button></div>
              : <div className="row" style={{ gap: 6, marginTop: 4 }}>
                  <input type="text" aria-label="Miért adható át a Claude-nak" placeholder="Miért adható át? (pl. a platform szabályát ellenőriztem)" value={aiNote[a.id] ?? ''} onChange={(e) => setAiNote({ ...aiNote, [a.id]: e.target.value })} style={{ flex: 1, minWidth: 0 }} data-testid="sacc-ai-note" />
                  <button className="btn small" disabled={busy || (aiNote[a.id] ?? '').trim().length < 5} data-testid="sacc-ai-on" onClick={() => call(`/api/social/accounts/${a.id}`, { action: 'ai', allowed: true, note: aiNote[a.id] }, 'Engedélyezve.')}>Engedélyezem</button></div>)}
            {!admin && <div className="tiny muted">Ezt csak admin állíthatja.</div>}
          </div>
          {admin && (edit === a.id
            ? <AccountForm pid={`sae-${a.id}`} initial={{ platform: a.platform, name: a.name, url: a.url, externalId: a.external_id ?? '', gameIds: a.game_ids, ownerId: a.owner_id ?? '', language: a.language, active: a.active }}
                games={games} people={people} busy={busy} saveLabel="Mentés" onSave={(f) => call(`/api/social/accounts/${a.id}`, { action: 'update', ...payload(f), active: f.active }, 'Fiók mentve.')} />
            : <div className="row"><button className="btn ghost small" onClick={() => setEdit(a.id)} data-testid="sacc-edit">Szerkesztés</button></div>)}
        </div>
      ))}
      {admin && <details key={addKey} className="box" data-testid="sacc-add"><summary className="small">+ Új fiók (csak admin)</summary>
        <AccountForm pid="saa" initial={empty} games={games} people={people} busy={busy} saveLabel="Fiók felvétele" onSave={async (f) => { if (await call('/api/social/accounts', payload(f), 'Fiók felvéve.')) setAddKey((k) => k + 1); }} /></details>}
      <p className="tiny muted" style={{ margin: 0 }}>Az app egyik platformra sem küld és nem posztol: a válaszokat ember küldi el a platformon (kézi átadás). Jelszót vagy tokent itt nem kell megadni.</p>
    </div>
  );
}
