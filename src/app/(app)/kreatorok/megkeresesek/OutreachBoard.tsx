'use client';
import { FOLLOWUP_DAYS, GOAL_LABEL } from '@/lib/outreach-goals';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/components/api';
import { Icon } from '@/components/Icon';
import { Toggle } from '@/components/Toggle';
import type { OutreachDraft } from '@/lib/outreach';

const GOAL: Record<string, string> = GOAL_LABEL;
export const STATUS: Record<string, [string, string]> = {
  piszkozat: ['Piszkozat', 'b-info'], jovahagyva: ['Jóváhagyva', 'b-ok'], kezi_atvetel: ['Kézi átvétel (nincs nyilvános kontakt)', 'b-warn'], sorban: ['Sorban – küldésre vár', 'b-info'],
  kuldes_alatt: ['Küldés alatt', 'b-info'], elkuldve: ['Elküldve', 'b-ok'], sikertelen: ['Sikertelen', 'b-bad'], ellenorizendo: ['Ellenőrizendő', 'b-warn'], valaszolt: ['Válaszolt', 'b-ok'], visszapattant: ['Visszapattant (kézbesíthetetlen cím)', 'b-bad'],
};
const BRAND: Record<string, string> = { arctavia: 'Arctavia', xreal: 'XREAL Games' };
const CH: Record<string, string> = { email: 'E-mail', x: 'X (Twitter)', instagram: 'Instagram', discord: 'Discord', tiktok: 'TikTok', egyeb: 'Egyéb' };
const FILTERS: [string, string][] = [['', 'Mind'], ['teendo', 'Rád vár'], ['piszkozat', 'Piszkozat'], ['jovahagyva', 'Jóváhagyva'], ['sorban', 'Sorban'], ['elkuldve', 'Elküldve'], ['valaszolt', 'Válaszolt'],
  ['gond', 'Gond'], ['kezi_atvetel', 'Kézi átvétel']];
const LOCKED = ['sorban', 'kuldes_alatt', 'elkuldve', 'ellenorizendo', 'valaszolt', 'visszapattant'];
const MISSING = '[[HIÁNYZIK: ';
const dt = (s: string | null) => (s ? new Date(s).toLocaleString('hu-HU', { dateStyle: 'short', timeStyle: 'short' }) : '');

function OutreachCard({ d, games, from, selected, onSelect, canSend }: { canSend: boolean; d: OutreachDraft; games: { id: string; name: string }[]; from: string; selected: boolean; onSelect: (v: boolean) => void }) {
  const router = useRouter();
  const [subject, setSubject] = useState(d.subject);
  const [body, setBody] = useState(d.body);
  const [keyNote, setKeyNote] = useState(d.key_note);
  const [cc, setCc] = useState(d.cc.join(', '));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const locked = LOCKED.includes(d.status);
  const dirty = subject !== d.subject || body !== d.body || keyNote !== d.key_note || cc !== d.cc.join(', ');
  const missing = subject.includes(MISSING) || body.includes(MISSING);
  const call = async (url: string, method: 'POST' | 'PUT', b: unknown, ok: string) => { setBusy(true); const r = await api<{ error?: string }>(url, method, b); setBusy(false); setMsg(r.ok ? ok : r.data?.error ?? 'Nem sikerült.'); router.refresh(); return r.ok; };
  // „Elküldöm” (Dani 2026-12-18): jóváhagyás + sorba állítás egy lépésben; ha kimarad (pl. leiratkozott), az okot mutatja
  const sendNow = async () => {
    setBusy(true);
    const r = await api<{ queued?: string[]; skipped?: { reason: string }[]; error?: string }>('/api/outreach/queue', 'POST', { items: [{ id: d.id, version: d.version }], confirm: true });
    setBusy(false);
    setMsg(!r.ok ? r.data?.error ?? 'Nem sikerült.' : r.data.queued?.length ? 'Jóváhagyva és sorba állítva – hamarosan kimegy (napi limit szerint).' : `Nem ment ki: ${r.data.skipped?.map((x) => x.reason).join(' ') || 'ismeretlen ok'}`);
    router.refresh();
  };
  // egy gomb: „Elküldöm” (jóváhagyás + küldés); a külön jóváhagyás, a másolás és az elvetés a ⋯ alatt (Dani 2026-12-27)
  const [more, setMore] = useState(false);
  const oneTap = canSend && !dirty && d.status === 'piszkozat' && !missing && d.channel === 'email' && !!d.to_email;
  const canApprove = !dirty && d.status === 'piszkozat' && !missing;
  const [label, cls] = STATUS[d.status] ?? [d.status, 'b-info'];
  const canSelect = canSend && !locked && d.channel === 'email' && (d.status === 'piszkozat' || d.status === 'jovahagyva' || d.status === 'sikertelen');
  return (
    <article className="card stack" style={{ gap: 6 }} data-testid="outreach-card">
      <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
        {canSelect && <input type="checkbox" checked={selected} onChange={(e) => onSelect(e.target.checked)} aria-label={`${d.creator_name} kijelölése küldéshez`} data-testid="ob-select" />}
        <Link href={`/kreatorok/${d.creator_id}`} style={{ flex: 1, overflowWrap: 'anywhere' }}><b>{d.creator_name}</b></Link>
        <span className={`badge ${cls}`} data-testid="outreach-status">{label}</span>
        {d.reminder_due && <span className="badge b-warn" data-testid="reminder-due">{FOLLOWUP_DAYS[0]} napja nincs válasz</span>}
        <span className="tiny muted">v{d.version}</span>
      </div>
      {d.status === 'piszkozat' && d.auto_send_at && <div className="row small" style={{ gap: 8, flexWrap: 'wrap' }} data-testid="outreach-auto"><span suppressHydrationWarning>⏱ Ha nem nyúlsz hozzá, magától kimegy: <b>{dt(d.auto_send_at)}</b></span>
        <button type="button" className="btn ghost small" disabled={busy} onClick={() => call(`/api/outreach/${d.id}/auto-stop`, 'POST', {}, 'Nem megy ki magától – csak az „Elküldöm” gombbal.')} data-testid="outreach-auto-stop">Ne küldd magától</button></div>}
      <div className="tiny muted">{CH[d.channel] ?? d.channel} · {GOAL[d.goal]} · {BRAND[d.brand]} · {d.mode === 'sablon' ? 'sablonból, szó szerint' : d.mode === 'sablon_ai' ? 'sablonból, AI-val személyre szabva' : 'AI-tervezet'}
        {d.recent_outreach > 0 && !locked ? ` · ⚠ az elmúlt 30 napban ${d.recent_outreach} elküldött megkeresés` : ''}{d.creator_blocked ? ' · ⚠ tiltólistán' : ''}</div>
      <dl className="kv small" data-testid="outreach-preview">
        {d.channel === 'email' && d.status !== 'kezi_atvetel' ? <>
          <dt>Feladó</dt><dd>{from} ({BRAND[d.brand]})</dd>
          <dt>Címzett</dt><dd>{d.to_email ?? 'nincs nyilvános üzleti cím → kézi átvétel'}</dd>
          <dt>Másolat (CC)</dt><dd>{locked ? (d.cc.join(', ') || 'nincs') : <input type="text" value={cc} onChange={(e) => setCc(e.target.value)} placeholder="nincs" aria-label="Másolat (CC)" data-testid="outreach-cc" />}</dd>
        </> : d.channel === 'email' ? <>
          <dt>Címzett</dt><dd>nincs nyilvános üzleti e-mail → kézi átvétel (a creator adatlapján felvehetsz más kontaktot)</dd>
        </> : <>
          <dt>Címzett</dt><dd>{d.to_contact}{d.contact_url && <> · <a className="lnk" href={d.contact_url} target="_blank" rel="noopener noreferrer">profil megnyitása</a></>}</dd>
        </>}
        <dt>Játék</dt><dd>{locked ? d.game_name : <select value={d.game_id} aria-label="Játék" disabled={busy} onChange={(e) => call(`/api/outreach/${d.id}`, 'PUT', { expectedVersion: d.version, gameId: e.target.value }, 'A piszkozat frissült az új játékkal (új verzió).')} data-testid="outreach-game">
          {!games.some((g) => g.id === d.game_id) && <option value={d.game_id}>{d.game_name}</option>}{games.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select>}</dd>
        <dt>Hivatkozott videó</dt><dd>{d.example_url ? <a className="lnk" href={d.example_url} target="_blank" rel="noopener noreferrer">{d.example_title || 'videó'}</a> : 'nincs címmel mért videó – a szöveg nem hivatkozik videóra'}</dd>
        {d.embargo_at && <><dt>Embargo</dt><dd>{new Date(d.embargo_at).toLocaleString('hu-HU')}</dd></>}
        {d.queued_at && d.status === 'sorban' && <><dt>Sorba állítva</dt><dd>{dt(d.queued_at)}</dd></>}
        {d.sent_at && <><dt>Elküldve</dt><dd>{dt(d.sent_at)}{d.sent_manually ? ' (kézzel)' : d.auto_queued_at ? ' (magától, 12 óra után)' : ''}</dd></>}
        {d.replied_at && <><dt>Válasz</dt><dd>{dt(d.replied_at)}{d.reply_thread_id && <> · <Link className="lnk" href={`/levelek/${d.reply_thread_id}`}>levél megnyitása</Link></>}</dd></>}
        {d.last_error && <><dt>Hiba</dt><dd className="b-bad">{d.last_error}</dd></>}
      </dl>
      {d.channel === 'email' && <input type="text" value={subject} onChange={(e) => setSubject(e.target.value)} aria-label="Tárgy" readOnly={locked} data-testid="outreach-subject" />}
      <textarea value={body} onChange={(e) => setBody(e.target.value)} rows={8} aria-label="Üzenet szövege" readOnly={locked} data-testid="outreach-body" />
      {!locked && <input type="text" value={keyNote} onChange={(e) => setKeyNote(e.target.value)} placeholder="Belső megjegyzés (pl. tesztkulcs – a kulcsot az admin adja ki külön)" aria-label="Belső megjegyzés" />}
      {missing && <div className="tiny b-warn" data-testid="outreach-missing">Hiányzó adat van a szövegben ([[HIÁNYZIK: …]]) – pótold vagy töröld, és mentsd. Addig nem hagyható jóvá.</div>}
      {msg && <div className="tiny" role="status">{msg}</div>}
      <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
        {!locked && dirty && <button className="btn" disabled={busy} onClick={() => call(`/api/outreach/${d.id}`, 'PUT', { expectedVersion: d.version, subject, body, keyNote, cc: cc.split(/[,;\s]+/).filter(Boolean) }, 'Mentve új verzióként – a jóváhagyás elvész.')} data-testid="outreach-save">Mentés</button>}
        {oneTap && <button className="btn primary" disabled={busy} data-testid="outreach-send-now"
          onClick={() => confirm(`Elküldöm ezt a levelet?\n\nFeladó: ${from}\nCímzett: ${d.to_email}${d.cc.length ? `\nMásolat: ${d.cc.join(', ')}` : ''}\nTárgy: ${d.subject}\n\nEzzel jóváhagyod ezt a verziót (v${d.version}); sorba kerül, és a napi limit szerint megy ki.`)
            && sendNow()}>Elküldöm</button>}
        {canApprove && (!oneTap || more) && <button className={d.channel === 'email' && d.to_email ? 'btn ghost small' : 'btn'} disabled={busy} onClick={() => confirm(`Jóváhagyod ezt a verziót (v${d.version})? Ezzel még nem megy ki.`) && call(`/api/outreach/${d.id}/approve`, 'POST', { version: d.version }, 'Jóváhagyva. Még nem ment ki.')} data-testid="outreach-approve">Jóváhagyás (v{d.version})</button>}
        {canSend && !dirty && d.channel === 'email' && (d.status === 'jovahagyva' || d.status === 'sikertelen') && d.approved_version === d.version && <button className="btn" disabled={busy} data-testid="outreach-send"
          onClick={() => confirm(`Elküldöd ezt a levelet?\n\nFeladó: ${from}\nCímzett: ${d.to_email}${d.cc.length ? `\nMásolat: ${d.cc.join(', ')}` : ''}\nTárgy: ${d.subject}\n\nSorba kerül, és a napi limit szerint megy ki.`)
            && call('/api/outreach/queue', 'POST', { items: [{ id: d.id, version: d.version }], confirm: true }, 'Sorba állítva – hamarosan kimegy.')}>{d.status === 'sikertelen' ? 'Újra sorba' : 'Küldés'}</button>}
        {d.status === 'sorban' && <button className="btn ghost small" disabled={busy} onClick={() => call(`/api/outreach/${d.id}/unqueue`, 'POST', {}, 'Kivéve a sorból.')} data-testid="outreach-unqueue">Kivétel a sorból</button>}
        {d.channel !== 'email' && d.status === 'jovahagyva' && <>
          <button className="btn ghost small" onClick={() => { navigator.clipboard?.writeText(body); setMsg('Kimásolva.'); }} data-testid="outreach-copy">Szöveg másolása</button>
          {d.contact_url && <a className="btn ghost small" href={d.contact_url} target="_blank" rel="noopener noreferrer">Profil megnyitása</a>}
          <button className="btn" disabled={busy} onClick={() => confirm('Elküldted kézzel ezt az üzenetet?') && call(`/api/outreach/${d.id}/manual`, 'POST', { version: d.version }, 'Megjelölve: elküldve (kézzel).')} data-testid="outreach-manual">Elküldtem kézzel</button>
        </>}
        {d.status === 'ellenorizendo' && <button className="btn" disabled={busy} onClick={() => call(`/api/outreach/${d.id}/reconcile`, 'POST', {}, 'Visszaellenőrizve.')} data-testid="outreach-reconcile">Visszaellenőrzés</button>}
        {d.reminder_due && <button className="btn ghost small" disabled={busy} onClick={() => call(`/api/outreach/${d.id}/reminder`, 'POST', {}, 'Emlékeztető-piszkozat készült (lent, piszkozatként).')} data-testid="outreach-reminder">Emlékeztető-piszkozat</button>}
        {more && (d.status === 'piszkozat' || d.status === 'kezi_atvetel') && <button className="btn ghost small" disabled={busy} onClick={() => { navigator.clipboard?.writeText(`${subject}\n\n${body}`); setMsg('Kimásolva.'); }}>Másolás</button>}
        {!locked && !more && <button type="button" className="btn ghost small" aria-label="További műveletek" aria-expanded={false} style={{ marginLeft: 'auto' }} onClick={() => setMore(true)} data-testid="outreach-more"><Icon name="more" size={20} /></button>}
        {!locked && more && <button className="btn ghost small" disabled={busy} onClick={() => confirm('Elveted ezt a megkeresést?') && call(`/api/outreach/${d.id}/discard`, 'POST', {}, 'Elvetve.')}>Elvetés</button>}
      </div>
    </article>
  );
}

/** Creator-megkeresés 12 óra után magától (Dani 2026-12-30) – állítani csak admin tudja. */
function AutoSend({ auto }: { auto: { enabled: boolean; dailyMax: number } }) {
  const router = useRouter(), [busy, setBusy] = useState(false), [msg, setMsg] = useState('');
  const put = async (enabled: boolean) => { setBusy(true); const r = await api<{ error?: string }>('/api/settings/outreach-auto', 'PUT', { enabled }); setBusy(false); setMsg(r.ok ? 'Mentve.' : r.data?.error ?? 'Nem sikerült.'); router.refresh(); };
  return <div className="card small stack" style={{ gap: 6 }}>
    <Toggle on={auto.enabled} busy={busy} onChange={(v) => { if (v || confirm('Kikapcsolod? A várakozó levelek csak az „Elküldöm” gombbal mennek ki.')) put(v); }} label="Elküldés 12 óra után magától" testid="outreach-auto-toggle" />
    <div className="tiny muted">Csak annak, akit leokéztál, naponta legfeljebb {auto.dailyMax}. Fizetett és embargós anyagot mindig te küldesz.</div>
    {msg && <div className="tiny" role="status">{msg}</div>}</div>;
}

export function OutreachBoard({ items, games, stats, from, filter, writing = 0, canSend, auto, admin }: { auto: { enabled: boolean; dailyMax: number }; admin: boolean; canSend: boolean; items: OutreachDraft[]; games: { id: string; name: string }[]; from: string; filter: string;
  stats: { sent24: number; queued: number; limit: number; last: string | null }; writing?: number }) {
  const router = useRouter();
  const [sel, setSel] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const sendable = items.filter((d) => d.channel === 'email' && ['piszkozat', 'jovahagyva', 'sikertelen'].includes(d.status) && !d.subject.includes(MISSING) && !d.body.includes(MISSING) && d.to_email);
  const chosen = items.filter((d) => sel.includes(d.id));
  const sendAll = async () => {
    if (!chosen.length) return;
    const ccs = [...new Set(chosen.flatMap((d) => d.cc))];
    if (!confirm(`${chosen.length} levél jóváhagyása és küldése – mindenki külön levelet kap, a saját szövegével.\n\nFeladó: ${from}\nMásolat (CC): ${ccs.join(', ') || 'nincs'}\nCímzettek:\n${chosen.slice(0, 15).map((d) => `• ${d.creator_name} <${d.to_email}>`).join('\n')}${chosen.length > 15 ? `\n… és még ${chosen.length - 15}` : ''}\n\nNapi legfeljebb ${stats.limit} megy ki, 2–4 perc szünettel; ami ma nem fér bele, holnap megy.`)) return;
    setBusy(true);
    const r = await api<{ queued?: string[]; skipped?: { reason: string }[]; error?: string }>('/api/outreach/queue', 'POST', { items: chosen.map((d) => ({ id: d.id, version: d.version })), confirm: true });
    setBusy(false); setSel([]);
    setMsg(r.ok ? `${r.data.queued?.length ?? 0} levél sorba állítva.${r.data.skipped?.length ? ` Kimaradt: ${r.data.skipped.map((s) => s.reason).join(' ')}` : ''}` : r.data?.error ?? 'Nem sikerült.');
    router.refresh();
  };
  return (
    <div className="stack" data-testid="outreach-board">
      <div className="card small" data-testid="outreach-stats">Elmúlt 24 órában elküldve: <b>{stats.sent24} / {stats.limit}</b> · sorban: <b>{stats.queued}</b>
        {writing > 0 && <> · <span data-testid="outreach-writing">a Claude írja: <b>{writing}</b></span></>}
        <div className="tiny muted">E-mail: {from} címről, minden creatornak külön levél (nincs közös címzettlista). X / Instagram / Discord / TikTok: kézi küldés – a szöveget kimásolod, a profilt megnyitod, utána „Elküldtem kézzel”.</div></div>
      {admin && <AutoSend auto={auto} />}
      <nav className="chips2" aria-label="Állapot">
        {FILTERS.map(([k, l]) => <Link key={k} href={k ? `/kreatorok/megkeresesek?s=${k}` : '/kreatorok/megkeresesek'} className={`chip2 ${filter === k ? 'on' : ''}`} data-testid={`of-${k || 'mind'}`}>{l}</Link>)}
      </nav>
      {msg && <div className="card small" role="status" data-testid="outreach-msg">{msg}</div>}
      {!canSend && sendable.length > 0 && <div className="tiny muted" data-testid="outreach-nosend">E-mailt csak Admin vagy Csapattag küldhet – te a piszkozatot írhatod és javíthatod.</div>}
      {canSend && sendable.length > 0 && (
        <div className="card small row" style={{ gap: 8, flexWrap: 'wrap' }} data-testid="outreach-bulk">
          <label className="row" style={{ gap: 6 }}><input type="checkbox" checked={sendable.every((d) => sel.includes(d.id))} onChange={(e) => setSel(e.target.checked ? sendable.map((d) => d.id) : [])} data-testid="ob-all" />
            Mind ({sendable.length} küldhető e-mail)</label>
          <button className="btn" disabled={busy || !chosen.length} onClick={sendAll} data-testid="ob-send">Kijelöltek jóváhagyása és küldése ({chosen.length})</button>
        </div>
      )}
      {items.length === 0 && <p className="empty">Nincs ilyen megkeresés. A Lista fülön szűrj, jelöld ki a creatorokat, és készíts piszkozatot.</p>}
      {items.map((d) => <OutreachCard key={`${d.id}-${d.version}-${d.status}`} canSend={canSend} d={d} games={games} from={from} selected={sel.includes(d.id)} onSelect={(v) => setSel(v ? [...sel, d.id] : sel.filter((x) => x !== d.id))} />)}
    </div>
  );
}
