'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { GamePicker } from '@/app/(app)/teszteles/GamePicker';
import type { MentionRow, TopicLine, WatchedGame, WatchView } from '@/lib/game-watch';
import { THEMES, TONE_LABEL, type Tone } from '@/lib/game-watch-shared';
import { api } from './api';

const day = (s: string | null) => (s ? new Intl.DateTimeFormat('hu-HU', { timeZone: 'Europe/Budapest', month: 'short', day: 'numeric' }).format(new Date(s)) : null);
const nf = new Intl.NumberFormat('hu-HU');
const wrap = { overflowWrap: 'anywhere', minWidth: 0 } as const;

/** Játékfigyelő: játékonként mi változott, mit dicsérnek, mi a baj. Minden szöveg idézet vagy a Claude egymondatos összefoglalója; a számokat az app számolja. */
export function GameWatch({ v }: { v: WatchView }) {
  return (
    <div className="stack" style={{ gap: 12 }} data-testid="watch">
      {v.games.length === 0 && <div className="card small muted" data-testid="watch-empty">Még nincs figyelt játék. A marketingprofillal rendelkező játékaink maguktól bekerülnek, a többit lent veheted fel.</div>}
      {v.games.map((g, i) => <GameCard key={g.id} g={g} open={i === 0} hasKey={v.hasYoutubeKey} />)}
      <AddGame v={v} />
      <p className="tiny muted" style={{ margin: 0 }}>Honnan jön: a Steam-értékelések mintája, a Claude heti webkeresése, a Social oldal kommentjei{v.hasYoutubeKey ? ', YouTube-videók a hivatalos API-ból' : ''} és amit kézzel veszel fel. Ez minta, nem minden játékos véleménye.
        A TikTok, a Reddit és a Meta bolti értékeléseinek szövegét az app nem töltheti le – azt kézzel lehet felvenni. Az app semmire nem válaszol, és nem posztol.</p>
    </div>
  );
}

function useAct() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ t: 'ok' | 'bad'; m: string } | null>(null);
  const act = async (b: object, ok: string) => {
    setBusy(true);
    const r = await api<{ error?: string }>('/api/games/watch', 'POST', b);
    setBusy(false);
    setMsg(r.ok ? { t: 'ok', m: ok } : { t: 'bad', m: r.data?.error ?? 'Nem sikerült.' });
    if (r.ok) router.refresh();
    return r.ok;
  };
  return { busy, msg, act };
}
const Msg = ({ m }: { m: { t: 'ok' | 'bad'; m: string } | null }) => (m ? <div className={`alert ${m.t} small`} role="status" data-testid="watch-msg">{m.m}</div> : null);

function GameCard({ g, open, hasKey }: { g: WatchedGame; open: boolean; hasKey: boolean }) {
  const { busy, msg, act } = useAct();
  const hide = (id: string) => act({ action: 'hide', mentionId: id }, 'Elrejtve – nem jön vissza.');
  const good = g.praise.topics.length + g.praise.mentions.length, bad = g.issues.topics.length + g.issues.mentions.length + g.issues.comments.length;
  return (
    <details className="card" open={open} data-testid="watch-game" style={{ minWidth: 0 }}>
      <summary style={{ cursor: 'pointer', ...wrap }}><b style={{ fontSize: 17 }}>{g.name}</b>
        <span className="tiny muted"> · 👍 {good} · ⚠️ {bad}{g.videos.length ? ` · 🎬 ${g.videos.length}` : ''}</span></summary>
      <div className="stack" style={{ gap: 12, marginTop: 10 }}>
        <Msg m={msg} />
        <section className="stack small" style={{ gap: 4 }} data-testid="watch-changes"><b>🔄 Mi változott?</b>
          {g.changes.length ? g.changes.map((c, i) => <div key={i} style={wrap}>{c}</div>) : <div className="muted">Még nincs mihez mérni.</div>}
        </section>
        <section className="stack small" style={{ gap: 6 }} data-testid="watch-praise"><b>👍 Mit dicsérnek?</b>
          <Topics list={g.praise.topics} /><Mentions list={g.praise.mentions} hide={hide} busy={busy} />
          {!good && <div className="muted">Még nincs ilyen vélemény.</div>}
        </section>
        <section className="stack small" style={{ gap: 6 }} data-testid="watch-issues"><b>⚠️ Mi a baj?</b>
          <Topics list={g.issues.topics} /><Mentions list={g.issues.mentions} hide={hide} busy={busy} />
          {g.issues.comments.map((c) => <div key={c.id} style={wrap} data-testid="watch-comment">💬 {c.summary || c.text.slice(0, 200)} <Link href="/tartalmak/social" className="lnk tiny">Social ›</Link></div>)}
          {!bad && <div className="muted">Még nincs ilyen vélemény.</div>}
          {g.actions > 0 && <Link href={`/jatekok/${g.id}#jatekos-velemenyek`} className="lnk" data-testid="watch-actions">Mit érdemes javítani? {g.actions} javaslat ›</Link>}
        </section>
        {g.videos.length > 0 && <details className="small" data-testid="watch-videos"><summary>🎬 Videók rólunk ({g.videos.length})</summary>
          <div className="stack" style={{ gap: 8, marginTop: 6 }}>{g.videos.map((m) => <div key={m.id} style={wrap}>
            <a className="lnk" href={m.url} target="_blank" rel="noreferrer">{m.title}</a> <span className="tiny muted">{[m.place, m.views !== null && `${nf.format(m.views)} megtekintés`, day(m.published_at)].filter(Boolean).join(' · ')}</span> <Hide id={m.id} hide={hide} busy={busy} /></div>)}</div></details>}
        {g.other.length > 0 && <details className="small" data-testid="watch-other"><summary>Hírek, említések ({g.other.length})</summary>
          <div className="stack" style={{ gap: 8, marginTop: 6 }}><Mentions list={g.other} hide={hide} busy={busy} /></div></details>}
        <Manual gameId={g.id} />
        <div className="tiny muted" style={wrap} data-testid="watch-when">
          Webes keresés: {g.lastRunAt ? `${day(g.lastRunAt)} (${g.lastNote})` : 'a Claude következő futásában'} · Steam-értékelések: {g.reviewsAt ? day(g.reviewsAt) : 'még nincs elemzés'} · YouTube: {!hasKey ? 'nincs kulcs' : g.ytAt ? `${day(g.ytAt)} (${g.ytNote})` : 'hamarosan'}
          {' '}<button className="btn ghost small" disabled={busy} onClick={() => act({ action: 'stop', gameId: g.id }, 'A figyelés leállítva.')} data-testid="watch-stop">Figyelés leállítása</button>
        </div>
      </div>
    </details>
  );
}

function Topics({ list }: { list: TopicLine[] }) {
  return <>{list.map((t, i) => (
    <div key={i} style={wrap} data-testid="watch-topic"><b>{t.label}</b> <span className="tiny muted">· Steam: {t.mentions} / {t.n} értékelésben</span>{t.isNew && <span className="badge b-warn"> új</span>}
      {t.quote && <Quote text={t.quote} />}</div>))}</>;
}
const Quote = ({ text }: { text: string }) => <blockquote className="tiny muted" style={{ margin: '3px 0', paddingLeft: 8, borderLeft: '2px solid var(--line)', ...wrap }}>„{text.length > 240 ? `${text.slice(0, 240)}…` : text}”</blockquote>;
const Hide = ({ id, hide, busy }: { id: string; hide: (id: string) => void; busy: boolean }) => <button className="btn ghost small" disabled={busy} onClick={() => hide(id)} data-testid="watch-hide">Nem rólunk szól</button>;

function Mentions({ list, hide, busy }: { list: MentionRow[]; hide: (id: string) => void; busy: boolean }) {
  return <>{list.map((m) => (
    <div key={m.id} style={wrap} data-testid="watch-mention">
      {m.summary && <div>{m.summary}</div>}
      <Quote text={m.quote} />
      <div className="row tiny muted" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
        {m.url ? <a className="lnk" href={m.url} target="_blank" rel="noreferrer">{m.place || m.title}</a> : <span>{m.place}</span>}
        <span>· {THEMES[m.theme] ?? THEMES.egyeb}{m.tone === 'vegyes' ? ' · vegyes' : ''} · {day(m.first_seen_at)}</span>
        {m.source === 'kezi' ? <span>· kézi felvétel</span> : !m.verified && <span className="b-warn" data-testid="watch-unverified">· keresőből, nem ellenőrzött</span>}
        <Hide id={m.id} hide={hide} busy={busy} />
      </div>
    </div>))}</>;
}

function Manual({ gameId }: { gameId: string }) {
  const { busy, msg, act } = useAct();
  const empty = { place: '', url: '', text: '', tone: 'negativ' as Tone, theme: 'egyeb' };
  const [f, setF] = useState(empty);
  const id = `wm-${gameId}`;
  return (
    <details className="box" data-testid="watch-manual"><summary className="small">+ Vélemény felvétele kézzel (TikTok, Reddit, Meta bolt…)</summary>
      <div className="stack" style={{ marginTop: 6 }}>
        <div className="field"><label htmlFor={`${id}-t`}>Mit írtak? (bemásolva)</label><textarea id={`${id}-t`} rows={3} style={{ minHeight: 90 }} value={f.text} onChange={(e) => setF({ ...f, text: e.target.value })} data-testid="watch-manual-text" /></div>
        <div className="field"><label htmlFor={`${id}-p`}>Hol olvastad?</label><input id={`${id}-p`} type="text" placeholder="pl. Meta bolt" value={f.place} onChange={(e) => setF({ ...f, place: e.target.value })} data-testid="watch-manual-place" /></div>
        <div className="field"><label htmlFor={`${id}-u`}>Link (nem kötelező)</label><input id={`${id}-u`} type="text" inputMode="url" placeholder="https://…" value={f.url} onChange={(e) => setF({ ...f, url: e.target.value })} /></div>
        <div className="grid2" style={{ gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)' }}>
          <div className="field"><label htmlFor={`${id}-o`}>Milyen?</label><select id={`${id}-o`} value={f.tone} onChange={(e) => setF({ ...f, tone: e.target.value as Tone })} data-testid="watch-manual-tone">
            {(Object.keys(TONE_LABEL) as Tone[]).map((k) => <option key={k} value={k}>{TONE_LABEL[k]}</option>)}</select></div>
          <div className="field"><label htmlFor={`${id}-h`}>Miről szól?</label><select id={`${id}-h`} value={f.theme} onChange={(e) => setF({ ...f, theme: e.target.value })}>
            {Object.entries(THEMES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div>
        </div>
        <Msg m={msg} />
        <button className="btn primary" disabled={busy || f.text.trim().length < 3 || f.place.trim().length < 2} data-testid="watch-manual-save"
          onClick={async () => { if (await act({ action: 'manual', gameId, ...f }, 'Felvéve.')) setF(empty); }}>Felvétel</button>
      </div>
    </details>
  );
}

function AddGame({ v }: { v: WatchView }) {
  const { busy, msg, act } = useAct();
  const [id, setId] = useState('');
  const add = (gameId: string) => act({ action: 'add', gameId }, 'Felvéve – a következő futásban jönnek róla az első adatok.');
  return (
    <details className="card small" data-testid="watch-add"><summary>+ Másik játékunk figyelése</summary>
      <div className="stack" style={{ gap: 8, marginTop: 8 }}>
        {v.ownSold.length > 0 && <div className="stack" style={{ gap: 6 }} data-testid="watch-ownsold"><div className="tiny muted">Van saját eladásunk belőle (bizalmas, csak admin látja):</div>
          {v.ownSold.map((g) => <button key={g.id} className="btn ghost small" disabled={busy} style={{ justifyContent: 'flex-start', whiteSpace: 'normal', textAlign: 'left' }} onClick={() => add(g.id)}>+ {g.name}</button>)}</div>}
        <GamePicker games={v.pick.map((g) => ({ ...g, hint: '', first: false, url: '' }))} value={id} onChange={setId} testid="watch-pick" />
        <Msg m={msg} />
        <button className="btn primary" disabled={busy || !id} onClick={async () => { if (await add(id)) setId(''); }} data-testid="watch-add-save">Figyelés indítása</button>
      </div>
    </details>
  );
}
