'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { api } from './api';
import { KIND_LABEL, PLATFORM_LABEL, PRIORITY_LABEL, STATUS_LABEL, replyProblems, type SocialPriority } from '@/lib/social-shared';
import type { ItemRow } from '@/lib/social';

/** Social Inbox (V1.8 14.3) – kártyák: összefoglaló, prioritás, eredeti szöveg, válaszjavaslat. Az app SEMMIT nem küld: másolás → a platformon elküldöd → „Elküldtem kézzel”. */
const PRIO_COLOR: Record<SocialPriority, string> = { surgos: 'var(--bad)', magas: 'var(--warn)', normal: 'var(--text)', alacsony: 'var(--muted)', nincs: 'var(--muted)' };
const when = (s: string | null) => (s ? new Intl.DateTimeFormat('hu-HU', { timeZone: 'Europe/Budapest', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(s)) : '—');

function Item({ it, assignees }: { it: ItemRow; assignees: { id: string; name: string }[] }) {
  const router = useRouter();
  const [text, setText] = useState(it.draft_text);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ t: 'ok' | 'warn' | 'bad'; m: string } | null>(null);
  const [mode, setMode] = useState<'' | 'rewrite' | 'task' | 'no'>('');
  const [extra, setExtra] = useState({ instruction: '', title: '', kind: it.suggested_task === 'bug' ? 'bug' : 'feladat', owner: '', reason: '' });
  const open = it.status === 'uj' || it.status === 'valaszra_var';
  const problems = text.trim() ? replyProblems(text) : [];
  const act = async (body: Record<string, unknown>, ok: string) => {
    setBusy(true);
    const r = await api<{ error?: string }>(`/api/social/items/${it.id}`, 'POST', body);
    setBusy(false);
    if (!r.ok) return setMsg({ t: 'bad', m: r.data?.error ?? 'Nem sikerült.' });
    setMsg({ t: 'ok', m: ok });
    setMode('');
    router.refresh();
  };
  // a másolás és a megnyitás külön: iPhone-on (Safari) a késleltetett window.open-t a böngésző letilthatja
  const copy = async () => {
    try { await navigator.clipboard.writeText(text.trim()); setMsg({ t: 'ok', m: 'A válasz a vágólapon. Nyisd meg az eredetit, illeszd be és küldd el, majd nyomd meg: „Elküldtem kézzel”.' }); }
    catch { setMsg({ t: 'warn', m: 'A vágólapra másolás nem sikerült – jelöld ki és másold ki kézzel.' }); }
  };
  return (
    <div className="card stack" data-testid="social-item" data-status={it.status} data-priority={it.priority ?? ''} style={{ gap: 6 }}>
      <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
        <span className="badge">{PLATFORM_LABEL[it.platform]}</span>
        <span className="badge">{KIND_LABEL[it.kind]}{it.visibility === 'privat' ? ' · privát' : ''}</span>
        {it.priority && <span className="badge" style={{ color: PRIO_COLOR[it.priority] }} data-testid="social-prio">{PRIORITY_LABEL[it.priority]}</span>}
        <span className="spacer" /><span className="tiny muted">{STATUS_LABEL[it.status]}</span>
      </div>
      {it.summary && <div className="small" data-testid="social-summary"><b>{it.summary}</b>{it.priority_reason && <span className="muted"> – {it.priority_reason}</span>}</div>}
      <div className="tiny muted">{it.account_name}{it.game_name ? ` · ${it.game_name}` : ''}{it.post_title ? ` · ${it.post_title}` : ''} · {it.author_name || 'ismeretlen'} · {when(it.published_at ?? it.created_at)}</div>
      <blockquote className="small" style={{ margin: 0, padding: '6px 8px', borderLeft: '3px solid var(--line)', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }} data-testid="social-text">{it.text}</blockquote>
      {it.source === 'youtube_api' && <div className="tiny muted" data-testid="social-yt-attr">Forrás: YouTube{it.permalink && <> · <a href={it.permalink} target="_blank" rel="noopener noreferrer">megnyitás a YouTube-on</a></>}</div>}
      {it.source === 'kezi' && <div className="tiny muted">Kézzel felvéve{!open && it.permalink && <> · <a href={it.permalink} target="_blank" rel="noopener noreferrer">eredeti</a></>}</div>}
      {it.suggested_task && open && <div className="alert warn small" data-testid="social-suggest-task">A Claude szerint {it.suggested_task === 'bug' ? 'hibajelzés' : 'érdemi üzleti megkeresés'} – érdemes feladatot csinálni belőle.</div>}
      {it.status_reason && <div className="tiny muted" data-testid="social-reason">{it.status_reason}{it.handled_by_name ? ` (${it.handled_by_name}, ${when(it.handled_at)})` : ''}</div>}
      {it.ai_pending && <div className="tiny muted" data-testid="social-ai-wait">A Claude a következő ütemezett futásban nézi át.</div>}
      {msg && <div className={`alert ${msg.t} small`} role="status" data-testid="social-msg">{msg.m}</div>}

      {open && (
        <>
          <div className="field"><label htmlFor={`sr-${it.id}`}>Válasz{it.draft_by_ai ? ' (a Claude javaslata – átírhatod)' : ''}</label>
            <textarea id={`sr-${it.id}`} rows={3} value={text} onChange={(e) => setText(e.target.value)} data-testid="social-draft" /></div>
          {problems.length > 0 && <div className="alert bad small" data-testid="social-problems">Így nem mehet: {problems.join(', ')}.</div>}
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            <button className="btn small" disabled={busy || !text.trim() || problems.length > 0} onClick={copy} data-testid="social-copy">Válasz másolása</button>
            {it.permalink && <a className="btn ghost small" href={it.permalink} target="_blank" rel="noopener noreferrer" data-testid="social-open">Eredeti megnyitása ↗</a>}
            <button className="btn primary small" disabled={busy || !text.trim() || problems.length > 0} data-testid="social-sent"
              onClick={() => confirm('Elküldted ezt a választ a platformon? (Az app nem küld – csak feljegyzi, hogy kézzel elküldted.)') && act({ action: 'sent', text }, 'Feljegyezve: kézzel elküldve.')}>Elküldtem kézzel</button>
            {text.trim() !== it.draft_text.trim() && <button className="btn ghost small" disabled={busy || !text.trim() || problems.length > 0} onClick={() => act({ action: 'draft', text }, 'Válasz mentve.')} data-testid="social-save">Mentés</button>}
          </div>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            <button className="btn ghost small" disabled={busy} onClick={() => setMode(mode === 'no' ? '' : 'no')} data-testid="social-no">Nem kell válasz</button>
            {it.ai_allowed && <button className="btn ghost small" disabled={busy} onClick={() => setMode(mode === 'rewrite' ? '' : 'rewrite')} data-testid="social-rewrite">Átírás kérése a Claude-tól</button>}
            <button className="btn ghost small" disabled={busy} onClick={() => setMode(mode === 'task' ? '' : 'task')} data-testid="social-task">Feladat</button>
          </div>
          {mode === 'no' && <div className="row" style={{ gap: 6 }}>
            <input type="text" aria-label="Miért nem kell válasz" placeholder="Miért nem kell? (nem kötelező)" value={extra.reason} onChange={(e) => setExtra({ ...extra, reason: e.target.value })} style={{ flex: 1, minWidth: 0 }} data-testid="social-no-reason" />
            <button className="btn small" disabled={busy} onClick={() => act({ action: 'no_reply', reason: extra.reason }, 'Lezárva: nem kell válasz.')} data-testid="social-no-ok">Lezárom</button></div>}
          {mode === 'rewrite' && <div className="row" style={{ gap: 6 }}>
            <input type="text" aria-label="Mit változtasson a Claude" placeholder="Mit változtasson? (pl. rövidebb, kérdezze meg a headset típusát)" value={extra.instruction} onChange={(e) => setExtra({ ...extra, instruction: e.target.value })} style={{ flex: 1, minWidth: 0 }} data-testid="social-instr" />
            <button className="btn small" disabled={busy || extra.instruction.trim().length < 3} onClick={() => act({ action: 'rewrite', instruction: extra.instruction }, 'Elküldve a Claude-nak – a következő ütemezett futásban írja át.')} data-testid="social-instr-ok">Kérem</button></div>}
        </>
      )}
      {(open || it.status === 'nem_kell') && mode === 'task' && (
        <div className="stack box" style={{ gap: 6 }} data-testid="social-task-form">
          <div className="grid2" style={{ gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)' }}>
            <div className="field"><label htmlFor={`stk-${it.id}`}>Típus</label>
              <select id={`stk-${it.id}`} value={extra.kind} onChange={(e) => setExtra({ ...extra, kind: e.target.value })}><option value="bug">Hiba (bug)</option><option value="feladat">Feladat</option></select></div>
            <div className="field"><label htmlFor={`sto-${it.id}`}>Felelős</label>
              <select id={`sto-${it.id}`} value={extra.owner} onChange={(e) => setExtra({ ...extra, owner: e.target.value })}><option value="">—</option>{assignees.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></div>
          </div>
          <div className="field"><label htmlFor={`stt-${it.id}`}>Feladat címe</label>
            <input id={`stt-${it.id}`} type="text" value={extra.title} onChange={(e) => setExtra({ ...extra, title: e.target.value })} data-testid="social-task-title" /></div>
          <button className="btn small" disabled={busy || extra.title.trim().length < 3} data-testid="social-task-ok"
            onClick={() => act({ action: 'task', kind: extra.kind, title: extra.title, ownerId: extra.owner || null }, 'Feladat létrehozva (Feladatok fül).')}>Feladat létrehozása</button>
        </div>
      )}
      {!open && (
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          {it.status === 'elkuldve_kezzel' && it.draft_text && <div className="tiny muted" style={{ flex: '1 1 100%', whiteSpace: 'pre-wrap' }} data-testid="social-sent-text">Elküldött válasz: {it.draft_text}</div>}
          {it.status !== 'feladat' && <button className="btn ghost small" disabled={busy} onClick={() => act({ action: 'reopen' }, 'Visszanyitva.')} data-testid="social-reopen">Visszanyitás</button>}
          {it.status === 'nem_kell' && <button className="btn ghost small" disabled={busy} onClick={() => setMode(mode === 'task' ? '' : 'task')}>Feladat</button>}
          {it.task_id && <a className="btn ghost small" href="/feladatok?n=csapat">Feladatok fül</a>}
        </div>
      )}
      <div className="row"><span className="spacer" />
        <button className="btn ghost small" disabled={busy} style={{ color: 'var(--muted)' }} onClick={() => confirm('Törlöd az appból? (A platformon nem töröl semmit.)') && act({ action: 'delete' }, 'Törölve az appból.')} data-testid="social-delete">Törlés innen</button></div>
    </div>
  );
}

export function SocialItems({ items, assignees }: { items: ItemRow[]; assignees: { id: string; name: string }[] }) {
  if (!items.length) return <div className="card small muted" data-testid="social-empty">Nincs itt tétel.</div>;
  return <div className="stack" data-testid="social-list">{items.map((it) => <Item key={`${it.id}-${it.status}-${it.draft_version}`} it={it} assignees={assignees} />)}</div>;
}

type Acc = { id: string; name: string; platform: string; game_ids: string[] };
export function SocialManualAdd({ accounts, games }: { accounts: Acc[]; games: { id: string; name: string }[] }) {
  const router = useRouter();
  const [f, setF] = useState({ accountId: accounts[0]?.id ?? '', kind: 'komment', visibility: 'nyilvanos', authorName: '', text: '', permalink: '', postTitle: '', gameId: '' });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ t: 'ok' | 'bad'; m: string } | null>(null);
  if (!accounts.length) return <div className="tiny muted" data-testid="social-add-noacc">Kézi felvételhez előbb egy fiókot kell felvenni (Fiókok – admin).</div>;
  const save = async () => {
    setBusy(true);
    const r = await api<{ error?: string }>('/api/social/items', 'POST', { ...f, gameId: f.gameId || null, publishedAt: null });
    setBusy(false);
    if (!r.ok) return setMsg({ t: 'bad', m: r.data?.error ?? 'Nem sikerült.' });
    setMsg({ t: 'ok', m: 'Felvéve.' });
    setF({ ...f, authorName: '', text: '', permalink: '', postTitle: '' });
    router.refresh();
  };
  const G2 = { gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)' } as const;
  return (
    <details className="box" data-testid="social-add"><summary className="small">+ Kézi felvétel (bemásolt komment / üzenet)</summary>
      <div className="stack" style={{ marginTop: 6 }}>
        <div className="grid2" style={G2}>
          <div className="field"><label htmlFor="sa-acc">Fiók</label>
            <select id="sa-acc" value={f.accountId} onChange={(e) => setF({ ...f, accountId: e.target.value })} data-testid="social-add-acc">{accounts.map((a) => <option key={a.id} value={a.id}>{a.name} ({PLATFORM_LABEL[a.platform as keyof typeof PLATFORM_LABEL]})</option>)}</select></div>
          <div className="field"><label htmlFor="sa-kind">Típus</label>
            <select id="sa-kind" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value, visibility: e.target.value === 'uzenet' ? 'privat' : 'nyilvanos' })} data-testid="social-add-kind">
              {Object.entries(KIND_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div>
        </div>
        <div className="grid2" style={G2}>
          <div className="field"><label htmlFor="sa-author">Ki írta</label><input id="sa-author" type="text" value={f.authorName} onChange={(e) => setF({ ...f, authorName: e.target.value })} data-testid="social-add-author" /></div>
          <div className="field"><label htmlFor="sa-game">Játék</label>
            <select id="sa-game" value={f.gameId} onChange={(e) => setF({ ...f, gameId: e.target.value })}><option value="">—</option>{games.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select></div>
        </div>
        <div className="field"><label htmlFor="sa-text">Szöveg</label><textarea id="sa-text" rows={3} value={f.text} onChange={(e) => setF({ ...f, text: e.target.value })} data-testid="social-add-text" /></div>
        <div className="field"><label htmlFor="sa-link">Link (https://…)</label><input id="sa-link" type="text" inputMode="url" value={f.permalink} onChange={(e) => setF({ ...f, permalink: e.target.value })} data-testid="social-add-link" /></div>
        <div className="field"><label htmlFor="sa-post">Poszt / videó címe</label><input id="sa-post" type="text" value={f.postTitle} onChange={(e) => setF({ ...f, postTitle: e.target.value })} /></div>
        {msg && <div className={`alert ${msg.t} small`} role="status" data-testid="social-add-msg">{msg.m}</div>}
        <button className="btn primary" disabled={busy || !f.text.trim()} onClick={save} data-testid="social-add-save">Felvétel</button>
      </div>
    </details>
  );
}

export function SocialSyncButton() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ t: 'ok' | 'bad'; m: string } | null>(null);
  return (
    <div className="stack" style={{ gap: 4 }}>
      <button className="btn ghost small" disabled={busy} data-testid="social-sync" onClick={async () => {
        setBusy(true);
        const r = await api<{ error?: string; added?: number; accounts?: number; errors?: string[] }>('/api/social/sync', 'POST', {});
        setBusy(false);
        if (!r.ok) return setMsg({ t: 'bad', m: r.data?.error ?? 'Nem sikerült.' });
        setMsg(r.data?.errors?.length ? { t: 'bad', m: r.data.errors.join(' ') } : { t: 'ok', m: `${r.data?.accounts ?? 0} csatorna, ${r.data?.added ?? 0} új komment.` });
        router.refresh();
      }}>YouTube-kommentek frissítése most</button>
      {msg && <div className={`alert ${msg.t} small`} role="status" data-testid="social-sync-msg">{msg.m}</div>}
    </div>
  );
}
