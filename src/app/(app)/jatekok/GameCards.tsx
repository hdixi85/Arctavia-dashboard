'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Media } from '@/components/FeaturedGames';
import { api } from '@/components/api';
import { stageText } from '@/lib/ps-subs';
import type { GameCard, ScoutCard } from '@/lib/game-cards';

/**
 * Játékok fül (Dani 2026-12-17): minden játék kártya, mint a Ma kiemelt lehetőségeinél – a videó hang nélkül indul, amikor a kártya látszik;
 * alatta „Mit tudunk róla”; rákattintva lenyílik a teljes levelezés (csak Admin / Csapattag).
 */
const PRE = { atment: { t: 'Előszűrés: átment', cls: 'b-ok' }, adat_kell: { t: 'Előszűrés: adat kell', cls: 'b-warn' }, nem_ment_at: { t: 'Előszűrés: nem ment át', cls: 'b-bad' } } as const;
const TONE = { ok: 'b-ok', warn: 'b-warn', bad: 'b-bad', muted: 'b-muted' } as const;
const ORIGIN: Record<string, string> = { pitch: 'pitch', scout: 'Steam-felderítés', kezi: 'kézi', csv: 'CSV', versenytars: 'versenytárs' };

const POT = { nagy: { t: 'Nagy', cls: 'b-ok' }, kozepes: { t: 'Közepes', cls: 'b-warn' }, kicsi: { t: 'Kicsi', cls: 'b-bad' } } as const;
const DEV = { egyeni: 'Egyéni fejlesztő', studio: 'Stúdió', ismeretlen: 'Nem derült ki, hogy egyéni fejlesztő vagy stúdió' } as const;
const host = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return 'forrás'; } };

/** Felderített VR-játék: potenciál, ki fejleszti (csak forrással igazolt állítás), Érdekel / Nem érdekel, levélterv. */
function Scout({ gameId, s, canDecide }: { gameId: string; s: ScoutCard; canDecide: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const decide = async (decision: 'erdekel' | 'nem_erdekel') => {
    if (decision === 'nem_erdekel' && !confirm('Nem érdekel? A játék lekerül az új vizsgált játékok közül, és nem jön vissza.')) return;
    setBusy(true); setMsg('');
    const r = await api(`/api/games/${gameId}/scout`, 'POST', { decision });
    setBusy(false);
    if (!r.ok) { setMsg((r.data as { error?: string })?.error ?? 'Nem sikerült.'); return; }
    setMsg(decision === 'erdekel' ? 'Felvettem a feladatot; a levéltervet a chat írja meg a következő feldolgozáskor.' : 'Lekerült a listáról.');
    router.refresh();
  };
  const copy = async () => {
    if (!s.outreach) return;
    const t = `${s.outreach.to ? `To: ${s.outreach.to}\n` : ''}Subject: ${s.outreach.subject}\n\n${s.outreach.body}`;
    try { await navigator.clipboard.writeText(t); setMsg('Kimásolva.'); } catch { setMsg('A másolás nem sikerült – jelöld ki a szöveget.'); }
  };
  return (
    <div className="stack" style={{ gap: 4 }} data-testid="scout-info">
      <div className="tiny" data-testid="scout-potential">
        <b>Potenciál:</b> {s.potential ? <span className={`badge ${POT[s.potential].cls}`}>{POT[s.potential].t}</span> : <span className="muted">{s.open ? 'még nincs pontozva – a chat a következő feldolgozáskor pontozza' : 'nincs Publisher Score'}</span>}
        {s.potentialText ? <> – {s.potentialText}</> : null}
      </div>
      <div className="tiny" data-testid="scout-dev">
        <b>Ki fejleszti:</b> {s.researched ? DEV[s.devType] : <span className="muted">még nem néztünk utána</span>}{s.devName ? ` – ${s.devName}` : ''}
        {s.typeEvidence && <> (<a className="lnk" href={s.typeEvidence.url} target="_blank" rel="noopener noreferrer" title={s.typeEvidence.quote}>{host(s.typeEvidence.url)}</a>)</>}
      </div>
      {s.facts.length > 0 && (
        <ul className="tiny" style={{ margin: 0, paddingLeft: 18 }} data-testid="scout-facts">
          {s.facts.map((f, i) => <li key={i}>{f.text} (<a className="lnk" href={f.url} target="_blank" rel="noopener noreferrer" title={f.quote}>{host(f.url)}</a>)</li>)}
        </ul>
      )}
      {s.contact && <div className="tiny"><b>Kapcsolat:</b> {s.contact.email ?? ''}{s.contact.email ? ' · ' : ''}<a className="lnk" href={s.contact.url} target="_blank" rel="noopener noreferrer">{host(s.contact.url)}</a></div>}
      {s.open && canDecide && (
        <div className="row" style={{ gap: 6, flexWrap: 'wrap', marginTop: 4 }}>
          <button type="button" className="btn small" disabled={busy} onClick={() => decide('erdekel')} data-testid="scout-yes">Érdekel</button>
          <button type="button" className="btn ghost small" disabled={busy} onClick={() => decide('nem_erdekel')} data-testid="scout-no">Nem érdekel</button>
        </div>
      )}
      {s.decision === 'erdekel' && (
        s.outreach ? (
          <details className="card small" data-testid="scout-outreach"><summary>Levélterv (az app nem küldi el – másold ki)</summary>
            <div className="stack" style={{ gap: 4, marginTop: 6 }}>
              <div className="tiny"><b>Címzett:</b> {s.outreach.to ?? <span className="muted">nincs igazolt nyilvános cím – keresd meg a fejlesztő oldalán</span>}</div>
              <div className="tiny"><b>Tárgy:</b> {s.outreach.subject}</div>
              <div className="small" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{s.outreach.body}</div>
              <button type="button" className="btn ghost small" onClick={copy} data-testid="scout-copy">Másolás</button>
            </div>
          </details>
        ) : <div className="tiny muted" data-testid="scout-outreach-wait">Érdekel – a levéltervet a chat írja meg a következő feldolgozáskor.</div>
      )}
      {msg && <div className="tiny" role="status" data-testid="scout-msg">{msg}</div>}
    </div>
  );
}

type Msg = { threadId: string; subject: string; id: string; direction: 'in' | 'out'; from: string; at: string; body: string };

function Mail({ gameId, count }: { gameId: string; count: number }) {
  const [open, setOpen] = useState(false);
  const [msgs, setMsgs] = useState<Msg[] | null>(null);
  const [err, setErr] = useState('');
  const toggle = async () => {
    const next = !open;
    setOpen(next);
    if (next && !msgs) {
      const r = await api(`/api/games/${gameId}/mail`, 'GET');
      if (r.ok) setMsgs((r.data as { messages: Msg[] }).messages); else setErr((r.data as { error?: string })?.error ?? 'Nem sikerült betölteni.');
    }
  };
  return (
    <div className="stack" style={{ gap: 6 }}>
      <button type="button" className="btn ghost small" onClick={toggle} aria-expanded={open} data-testid="game-mail-toggle">
        {open ? '▾' : '▸'} Teljes levelezés ({count} levél)
      </button>
      {open && (
        <div className="stack" style={{ gap: 6 }} data-testid="game-mail">
          {err && <div className="tiny bad">{err}</div>}
          {!msgs && !err && <div className="tiny muted">Betöltés…</div>}
          {msgs?.map((m, i) => (
            <div key={m.id} className={`card small stack gmsg ${m.direction === 'out' ? 'gmsg-out' : ''}`} style={{ gap: 4 }} data-testid="game-mail-msg">
              {(i === 0 || msgs[i - 1].threadId !== m.threadId) && <div className="tiny"><b>{m.subject}</b></div>}
              <div className="tiny muted">{m.direction === 'out' ? '↗ Mi' : `↘ ${m.from}`} · {m.at}</div>
              <div className="small" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{m.body.trim()}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function GameCards({ cards, canDecide = false }: { cards: GameCard[]; canDecide?: boolean }) {
  return (
    <div className="gfeat" data-testid="game-cards">
      {cards.map((g) => (
        <article key={g.id} className="fcard gfcard" data-testid="game-card">
          <Media g={g} />
          <div className="stack" style={{ gap: 6, padding: '10px 12px' }}>
            <Link href={`/jatekok/${g.id}`} style={{ textDecoration: 'none', color: 'inherit' }}><b style={{ fontSize: 16, overflowWrap: 'anywhere' }}>{g.name}</b></Link>
            {g.meta && <div className="tiny muted">{g.meta}</div>}
            {g.stage && g.stage.stage < 3 && <div className="tiny muted" data-testid="game-card-stage">{stageText(g.stage)}</div>}
            <div className="chips2">
              {g.prescreen && <span className={`chip2 ${PRE[g.prescreen].cls}`}>{PRE[g.prescreen].t}</span>}
              {g.hasDemo && <span className="chip2">demó</span>}
              {g.steam && <span className="chip2" title="Az értékelés nem eladás">Steam: {g.steam}</span>}
              {g.scout?.vr && <span className="chip2" data-testid="scout-vr">{g.scout.vr === 'vr_only' ? 'VR Only' : 'VR Supported'}</span>}
              <span className="chip2">{ORIGIN[g.origin] ?? g.origin}</span>
            </div>
            <div className="stack ginfo" style={{ gap: 4 }} data-testid="game-card-info">
              <div className="tiny" style={{ fontWeight: 600 }}>Mit tudunk róla</div>
              {g.mail?.summary && <div className="small" data-testid="game-card-summary">{g.mail.summary}</div>}
              {g.scout && <Scout gameId={g.id} s={g.scout} canDecide={canDecide} />}
              {g.mail && (
                <div className="tiny" data-testid="game-card-mailcount">
                  <b>Levélváltás:</b> {g.mail.messages} levél (tőlük {g.mail.inbound}, tőlünk {g.mail.outbound}){g.mail.threads > 1 ? `, ${g.mail.threads} levelezésben` : ''}{g.mail.lastAt ? ` · utolsó: ${g.mail.lastAt}` : ''}
                </div>
              )}
              <div className="tiny" data-testid="game-card-where">
                <b>Hol tartunk:</b> {g.stageLabel}{g.ballLabel && g.ballLabel !== '—' ? ` · ${g.ballLabel}` : ''}
                {g.nextStep ? ` · Következő lépés: ${g.nextStep}` : g.mail?.waitingFor ? ` · Mire várunk: ${g.mail.waitingFor}` : ''}
              </div>
              <div className="tiny" data-testid="game-card-verdict"><b>Menjünk tovább?</b> <span className={`badge gverdict ${TONE[g.verdict.tone]}`}>{g.verdict.text}</span></div>
            </div>
            {g.mail && g.mail.messages > 0 && <Mail gameId={g.id} count={g.mail.messages} />}
            <Link className="lnk small" href={`/jatekok/${g.id}`}>Adatlap</Link>
          </div>
        </article>
      ))}
    </div>
  );
}
