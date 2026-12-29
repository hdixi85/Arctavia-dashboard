'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/components/api';
import type { DevOutreach } from '@/lib/dev-outreach';
import { Toggle } from '@/components/Toggle';

/**
 * Fejlesztő-megkeresések (Dani 2026-12-20: „Egyelore csak admin”): a Claude által írt első levél átírása, „Elküldöm” (sorba áll, a worker küldi), „Nem érdekel”
 * (lekerül, nem tiltólista); visszapattant címnél új cím; kézbesíthetetlen címek levétele. 12 órás automatikus küldés (migráció 107): ha senki nem nyúl hozzá.
 */
const LABEL: Record<string, [string, string]> = {
  chatre_var: ['A Claude írja', 'b-info'], piszkozat: ['Jóváhagyásra vár', 'b-warn'], nincs_cim: ['Nincs cím – add meg', 'b-warn'], sorban: ['Sorban – küldésre vár', 'b-info'],
  kuldes_alatt: ['Küldés alatt', 'b-info'], elkuldve: ['Elküldve', 'b-ok'], ellenorizendo: ['Ellenőrizendő', 'b-warn'], sikertelen: ['Sikertelen', 'b-bad'],
  valaszolt: ['Válaszolt', 'b-ok'], visszapattant: ['Visszapattant (kézbesíthetetlen cím)', 'b-bad'], kihagyva: ['Nem készült levél', 'b-warn'],
};
const SOURCE: Record<string, string> = { felderites: 'a felderítés ellenőrizte', claude: 'a Claude találta, az app ellenőrizte', kezi: 'kézzel megadva' };
const EDITABLE = ['piszkozat', 'nincs_cim', 'sikertelen'];
const fmt = (s: string | null) => (s ? new Date(s).toLocaleString('hu-HU', { timeZone: 'Europe/Budapest', dateStyle: 'short', timeStyle: 'short' }) : '');
const host = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return 'forrás'; } };

function Row({ d }: { d: DevOutreach }) {
  const router = useRouter();
  const [to, setTo] = useState(d.to_email ?? '');
  const [subject, setSubject] = useState(d.subject);
  const [body, setBody] = useState(d.body);
  const [retryTo, setRetryTo] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const editable = EDITABLE.includes(d.status);
  const dirty = to.trim() !== (d.to_email ?? '') || subject !== d.subject || body !== d.body;
  const call = async (fn: () => Promise<{ ok: boolean; data: unknown }>, ok: string) => {
    setBusy(true); setMsg('');
    const r = await fn();
    setBusy(false);
    if (!r.ok) { setMsg((r.data as { error?: string })?.error ?? 'Nem sikerült.'); return false; }
    setMsg(ok); router.refresh(); return true;
  };
  const save = () => call(() => api(`/api/dev-outreach/${d.id}`, 'PUT', { expectedVersion: d.version, subject, body, toEmail: to.trim() || null }), 'Mentve – nézd át, és utána küldheted.');
  const send = () => { if (confirm(`Elküldöd a levelet ide: ${d.to_email}${d.cc.length ? ` (CC: ${d.cc.join(', ')})` : ''}?`)) call(() => api(`/api/dev-outreach/${d.id}`, 'POST', { action: 'send', version: d.version }), 'Sorba állítva – a worker pár percen belül elküldi (napi keret szerint).'); };
  const notInterested = () => { if (confirm('Nem érdekel? A megkeresés lekerül, és a játék a Keresőben „Nem érdekel” lesz (bármikor visszaállítható).')) call(() => api(`/api/dev-outreach/${d.id}`, 'POST', { action: 'nem_erdekel' }), 'Levéve a listáról.'); };
  const autoStop = () => call(() => api(`/api/dev-outreach/${d.id}`, 'POST', { action: 'auto_stop' }), 'Nem megy ki magától – csak az „Elküldöm” gombbal.');
  const again = () => call(() => api(`/api/games/${d.game_id}/dev-outreach`, 'POST', {}), 'Újra kérve – a Claude megírja, és szólok, ha kész.');
  const unqueue = () => call(() => api(`/api/dev-outreach/${d.id}`, 'POST', { action: 'unqueue' }), 'Kivéve a sorból – újra jóváhagyásra vár.');
  const retry = () => call(() => api(`/api/dev-outreach/${d.id}`, 'POST', { action: 'retry', toEmail: retryTo.trim() }), 'Új piszkozat készült erre a címre – küldeni az „Elküldöm” gombbal kell.');
  const [label, cls] = LABEL[d.status] ?? [d.status, 'b-muted'];
  return (
    <div id={`m-${d.game_id}`} className="card stack small" style={{ gap: 6, scrollMarginTop: 60 }} data-testid="devout-row" data-status={d.status}>
      <div className="row" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
        <b data-testid="devout-game">{d.game_name}</b>{d.developer ? <span className="muted tiny">· {d.developer}</span> : null}
        <span className={`badge ${cls}`} data-testid="devout-status">{label}</span>
        {d.sent_at ? <span className="tiny muted">elküldve: {fmt(d.sent_at)}</span> : null}
        {d.auto_queued_at ? <span className="tiny muted" data-testid="devout-auto-sent">· magától ment (12 óra után)</span> : null}
      </div>
      {d.status === 'piszkozat' && d.auto_send_at && <div className="tiny" data-testid="devout-auto" suppressHydrationWarning>⏱ Ha nem nyúlsz hozzá, magától elküldöm: <b>{fmt(d.auto_send_at)}</b> (átírás, „Ne küldd magától” vagy „Nem érdekel” megállítja).</div>}
      {d.status === 'chatre_var' && <div className="tiny muted">A Claude a következő futásakor megírja (kb. 2 órán belül, munkanapon 8–18 között; ha az indító be van állítva, hamarabb).</div>}
      {editable && <>
        <label className="tiny"><b>Címzett</b>
          <input type="email" value={to} onChange={(e) => setTo(e.target.value)} placeholder="a fejlesztő nyilvános üzleti címe" aria-label="Címzett" data-testid="devout-to" />
        </label>
        {d.to_email && d.email_source && <div className="tiny muted" data-testid="devout-source">Cím: {SOURCE[d.email_source] ?? d.email_source}{d.email_url ? <> (<a className="lnk" href={d.email_url} target="_blank" rel="noopener noreferrer">{host(d.email_url)}</a>)</> : null}</div>}
        <div className="tiny muted">CC: {d.cc.length ? d.cc.join(', ') : 'nincs'}</div>
        <label className="tiny" style={{ display: 'block' }}><b>Tárgy</b><input style={{ display: 'block', width: '100%', boxSizing: 'border-box' }} value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={140} aria-label="Tárgy" data-testid="devout-subject" /></label>
        <textarea value={body} onChange={(e) => setBody(e.target.value)} rows={10} aria-label="Levél szövege" data-testid="devout-body" />
      </>}
      {!editable && d.subject && (
        <details className="tiny"><summary>Levél: {d.subject}</summary>
          <div className="muted">Címzett: {d.to_email ?? '—'}{d.cc.length ? ` · CC: ${d.cc.join(', ')}` : ''}</div>
          <pre style={{ whiteSpace: 'pre-wrap', margin: '4px 0 0', fontFamily: 'inherit' }}>{d.body}</pre>
        </details>
      )}
      {d.note && <div className="tiny" data-testid="devout-note">{d.note}</div>}
      {d.last_error && <div className="tiny" data-testid="devout-error">⚠ {d.last_error}</div>}
      {d.status === 'visszapattant' && <>
        <div className="tiny" data-testid="devout-bounce">⚠ {d.to_email}: kézbesíthetetlen{d.bounce_note ? ` („${d.bounce_note}”)` : ''}. Erre a címre több megkeresés nem megy.</div>
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <input type="email" value={retryTo} onChange={(e) => setRetryTo(e.target.value)} placeholder="másik cím" aria-label="Másik cím" data-testid="devout-retry-to" />
          <button type="button" className="btn small ghost" disabled={busy || !retryTo.trim()} onClick={retry} data-testid="devout-retry">Új piszkozat erre a címre</button>
        </div>
      </>}
      {d.status === 'valaszolt' && d.reply_thread_id && <div className="tiny">Válaszoltak – <Link className="lnk" href={`/levelek/${d.reply_thread_id}`} data-testid="devout-reply">a levelezés megnyitása</Link></div>}
      <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
        {editable && dirty && <button type="button" className="btn small" disabled={busy} onClick={save} data-testid="devout-save">Mentés</button>}
        {editable && <button type="button" className="btn small primary" disabled={busy || dirty || !d.to_email} onClick={send} title={dirty ? 'Előbb mentsd a változást.' : !d.to_email ? 'Előbb adj meg címet.' : ''} data-testid="devout-send">Elküldöm</button>}
        {d.status === 'piszkozat' && d.auto_send_at && <button type="button" className="btn small ghost" disabled={busy} onClick={autoStop} data-testid="devout-auto-stop">Ne küldd magától</button>}
        {d.status === 'kihagyva' && <button type="button" className="btn small" disabled={busy} onClick={again} data-testid="devout-again">Kérem újra</button>}
        {d.status === 'sorban' && <button type="button" className="btn small ghost" disabled={busy} onClick={unqueue} data-testid="devout-unqueue">Kivétel a sorból</button>}
        {['chatre_var', 'piszkozat', 'nincs_cim', 'sikertelen', 'sorban', 'visszapattant', 'kihagyva'].includes(d.status) && (
          <button type="button" className="btn small ghost" disabled={busy} onClick={notInterested} data-testid="devout-no">Nem érdekel</button>
        )}
      </div>
      {msg && <div className="tiny" role="status" data-testid="devout-msg">{msg}</div>}
    </div>
  );
}

function AutoSettings({ enabled, dailyMax }: { enabled: boolean; dailyMax: number }) {
  const router = useRouter();
  const [on, setOn] = useState(enabled);
  const [max, setMax] = useState(dailyMax);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const put = async (p: { enabled?: boolean; dailyMax?: number }) => {
    setBusy(true);
    const r = await api<{ error?: string; enabled?: boolean; dailyMax?: number }>('/api/settings/dev-outreach-auto', 'PUT', p);
    setBusy(false);
    if (r.ok) { setOn(!!r.data?.enabled); setMax(r.data?.dailyMax ?? max); router.refresh(); }
    setMsg(r.ok ? 'Mentve.' : r.data?.error ?? 'Nem sikerült.');
  };
  return (
    <div className="card small stack" style={{ gap: 6 }} data-testid="devout-auto-settings">
      <Toggle on={on} busy={busy} onChange={(v) => { if (v || confirm('Kikapcsolod? A várakozó levelek csak az „Elküldöm” gombbal mennek ki.')) put({ enabled: v }); }} label="Elküldés 12 óra után magától" testid="devout-auto-toggle" />
      <div className="tiny muted">Bekapcsolva: a Claude által írt és az app által ellenőrzött levél – ha a cím igazolt forrásból van – 12 óra múlva magától sorba áll, ha addig nem nyúlsz hozzá. Kézzel megadott címre csak az „Elküldöm” gombbal megy. A „Levélküldés” vészleállítás megállítja.</div>
      <label className="row small" style={{ gap: 6 }}>Naponta legfeljebb
        <input type="number" min={1} max={25} value={max} disabled={busy} style={{ width: 70 }} onChange={(e) => setMax(Math.max(1, Math.min(25, Number(e.target.value) || 1)))} data-testid="devout-auto-max" />
        megy magától{max !== dailyMax && <button type="button" className="btn small" disabled={busy} onClick={() => put({ dailyMax: max })} data-testid="devout-auto-max-save">Mentés</button>}</label>
      {msg && <div className="tiny" role="status" data-testid="devout-auto-msg">{msg}</div>}
    </div>
  );
}

export function DevOutreachBoard({ items, undeliverable, waiting, writing, auto }: { items: DevOutreach[]; undeliverable: { email: string; last_at: string; hits: number; source: string; note: string }[]; waiting: number; writing: number; auto: { enabled: boolean; dailyMax: number } }) {
  const router = useRouter();
  const [msg, setMsg] = useState('');
  const todo = items.filter((d) => ['piszkozat', 'nincs_cim', 'sikertelen', 'ellenorizendo'].includes(d.status));
  const doing = items.filter((d) => ['chatre_var', 'sorban', 'kuldes_alatt'].includes(d.status));
  const done = items.filter((d) => ['elkuldve', 'valaszolt', 'visszapattant'].includes(d.status));
  const clear = async (email: string) => {
    if (!confirm(`Leveszed a kézbesíthetetlenek közül: ${email}? Utána újra kaphat megkeresést.`)) return;
    const r = await api('/api/dev-outreach/undeliverable', 'POST', { email });
    setMsg(r.ok ? `${email} levéve.` : (r.data as { error?: string })?.error ?? 'Nem sikerült.');
    if (r.ok) router.refresh();
  };
  return (
    <div className="stack" style={{ gap: 10 }} data-testid="devout-board">
      <h3 style={{ margin: 0 }}>Jóváhagyásra vár ({waiting})</h3>
      {todo.length ? todo.map((d) => <Row key={`${d.id}-${d.version}`} d={d} />) : <div className="card small tiny muted" data-testid="devout-empty">Nincs jóváhagyásra váró levél.{writing ? ` A Claude most ${writing} levelet ír.` : ''}</div>}
      {doing.length > 0 && <><h3 style={{ margin: 0 }}>Folyamatban ({doing.length})</h3>{doing.map((d) => <Row key={`${d.id}-${d.version}`} d={d} />)}</>}
      {done.length > 0 && <><h3 style={{ margin: 0 }}>Elküldve – utolsó 60 nap ({done.length})</h3>{done.map((d) => <Row key={`${d.id}-${d.version}`} d={d} />)}</>}
      <AutoSettings enabled={auto.enabled} dailyMax={auto.dailyMax} />
      <details className="card small" data-testid="devout-undeliverable"><summary>Kézbesíthetetlen címek ({undeliverable.length})</summary>
        {undeliverable.length ? (
          <ul className="tiny" style={{ margin: '6px 0 0', paddingLeft: 18 }}>
            {undeliverable.map((x) => (
              <li key={x.email} data-testid="devout-undeliverable-row">{x.email} <span className="muted">– {x.source === 'outreach' ? 'creator' : 'fejlesztő'}, {fmt(x.last_at)}{x.hits > 1 ? `, ${x.hits}×` : ''}</span>{' '}
                <button type="button" className="btn ghost small" onClick={() => clear(x.email)} data-testid="devout-undeliverable-clear">Levétel</button></li>
            ))}
          </ul>
        ) : <div className="tiny muted">Nincs.</div>}
      </details>
      {msg && <div className="tiny" role="status">{msg}</div>}
    </div>
  );
}
