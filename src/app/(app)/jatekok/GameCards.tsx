'use client';
import Link from 'next/link';
import { useState } from 'react';
import { Media } from '@/components/FeaturedGames';
import { api } from '@/components/api';
import { stageText } from '@/lib/ps-subs';
import type { GameCard } from '@/lib/game-cards';

/**
 * Játékok fül (Dani 2026-12-17): minden játék kártya, mint a Ma kiemelt lehetőségeinél – a videó hang nélkül indul, amikor a kártya látszik;
 * alatta „Mit tudunk róla”; rákattintva lenyílik a teljes levelezés (csak Admin / Csapattag).
 */
const PRE = { atment: { t: 'Előszűrés: átment', cls: 'b-ok' }, adat_kell: { t: 'Előszűrés: adat kell', cls: 'b-warn' }, nem_ment_at: { t: 'Előszűrés: nem ment át', cls: 'b-bad' } } as const;
const TONE = { ok: 'b-ok', warn: 'b-warn', bad: 'b-bad', muted: 'b-muted' } as const;
const ORIGIN: Record<string, string> = { pitch: 'pitch', scout: 'Steam-felderítés', kezi: 'kézi', csv: 'CSV', versenytars: 'versenytárs' };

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

export function GameCards({ cards }: { cards: GameCard[] }) {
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
              <span className="chip2">{ORIGIN[g.origin] ?? g.origin}</span>
            </div>
            <div className="stack ginfo" style={{ gap: 4 }} data-testid="game-card-info">
              <div className="tiny" style={{ fontWeight: 600 }}>Mit tudunk róla</div>
              {g.mail?.summary && <div className="small" data-testid="game-card-summary">{g.mail.summary}</div>}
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
