'use client';
import Link from 'next/link';
import { GameWhenLine } from './PublisherInfo';
import { useEffect, useRef, useState } from 'react';
import type { DeckCard, Dropped } from '@/lib/deck';
import { api } from './api';
import { Media } from './FeaturedGames';
import { GamePicker, type PickGame } from './GamePicker';
import { Swipe } from './Swipe';

type Choice = 'erdekel' | 'nem_erdekel';
type Reply = { error?: string; text?: string; needsRun?: boolean } | null;
type Done = { card: DeckCard; choice: Choice; job: Promise<boolean> };
const STORE = 'valogatas.jatek';

/** Melyik játékhoz keressük meg a creatorokat – egyszer kell kiválasztani, utána megmarad. */
function useGame(games: PickGame[], first: string | null | undefined): [string, (id: string) => void] {
  const [id, setId] = useState('');
  useEffect(() => {
    let s = ''; try { s = localStorage.getItem(STORE) ?? ''; } catch { /* privát mód */ }
    setId([s, first ?? ''].find((x) => x && games.some((g) => g.id === x)) ?? '');
  }, [games, first]);
  return [id, (x) => { setId(x); try { if (x) localStorage.setItem(STORE, x); else localStorage.removeItem(STORE); } catch { /* privát mód */ } }];
}

/**
 * Húzogatós válogatás (Dani 2026-12-31): egyszerre egy nagy kártya. A következő kártya rögtön jön, a mentés a háttérben, sorban megy;
 * ha nem sikerül, a kártya visszajön az okkal. „Vissza”: az utolsó döntést vonja vissza (a még ki nem ment levelet is).
 */
export function Deck({ cards, games, creators, more, note }: { cards: DeckCard[]; games: PickGame[]; creators: boolean; more: number; note: string }) {
  const [left, setLeft] = useState(cards);
  const [done, setDone] = useState<Done[]>([]);
  const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>(null);
  const [undoing, setUndoing] = useState(false);
  const [game, setGame] = useGame(games, cards.find((c) => c.gameId)?.gameId);
  const chain = useRef<Promise<unknown>>(Promise.resolve()), run = useRef(false);
  const card = left[0];
  // a Claude-ot egyszer indítjuk, a válogatás végén – így a visszavonásra is marad idő
  const flush = () => { if (!run.current) return; run.current = false; void chain.current.then(() => api('/api/deck', 'POST', { run: true })).catch(() => null); };
  useEffect(() => flush, []);
  useEffect(() => { if (!left.length) flush(); }, [left.length]);

  const choose = (choice: Choice) => {
    if (!card || undoing) return;
    if (card.kind === 'creator' && choice === 'erdekel' && !game) { setMsg({ text: 'Előbb válaszd ki fent, melyik játékhoz keressük meg.', bad: true }); return; }
    setMsg(null);
    const job = chain.current.then(async () => {
      const r = await api<Reply>('/api/deck', 'POST', { kind: card.kind, id: card.id, choice, ...(card.kind === 'creator' && choice === 'erdekel' ? { gameId: game } : {}) }).catch(() => null);
      if (r?.ok) { if (r.data?.needsRun) run.current = true; setMsg((m) => (m?.bad ? m : { text: `${card.name}: ${r.data?.text ?? 'elmentve.'}` })); return true; }
      setMsg({ text: `${card.name}: ${r?.data?.error ?? 'nem sikerült menteni – próbáld újra.'}`, bad: true });
      setDone((d) => d.filter((x) => x.card.key !== card.key)); setLeft((l) => (l.some((x) => x.key === card.key) ? l : [card, ...l]));
      return false;
    });
    chain.current = job;
    setDone((d) => [...d, { card, choice, job }]); setLeft((l) => l.filter((x) => x.key !== card.key));
  };
  const undo = async () => {
    const last = done.at(-1);
    if (!last || undoing) return;
    setUndoing(true); setMsg(null);
    if (await last.job) {
      const r = await api<Reply>('/api/deck', 'POST', { kind: last.card.kind, id: last.card.id, choice: null }).catch(() => null);
      if (r?.ok) { setDone((d) => d.filter((x) => x !== last)); setLeft((l) => [last.card, ...l.filter((x) => x.key !== last.card.key)]); setMsg({ text: `${last.card.name}: visszavonva.` }); }
      else setMsg({ text: `${last.card.name}: ${r?.data?.error ?? 'nem sikerült visszavonni – próbáld újra.'}`, bad: true });
    }
    setUndoing(false);
  };
  const out = card?.href.startsWith('http');
  return (
    <div className="stack deck" data-testid="deck" data-left={left.length}>
      {creators && <div className="card small stack deckpick" style={{ gap: 4 }}><span className="tiny muted">Ehhez a játékhoz keressük meg:</span><GamePicker games={games} value={game} onChange={setGame} testid="deck-game" /></div>}
      {card ? (
        <Swipe key={card.key} fly right="✓ Érdekel" left="✕ Nem" busy={undoing} onSwipe={(s) => choose(s === 'right' ? 'erdekel' : 'nem_erdekel')}>
          <article className="fcard deckcard" data-testid="deck-card" data-kind={card.kind} data-key={card.key}>
            <div className="rbox"><Media g={{ name: card.name, image: card.image, videos: card.videos, mainStore: card.mainStore, score: null, noImage: card.noImage }} />
              {out ? <a href={card.href} target="_blank" rel="noopener noreferrer" className="fopen" aria-label={`${card.name} – megnyitás`} /> : <Link href={card.href} className="fopen" aria-label={`${card.name} – részletek`} data-testid="deck-open" />}</div>
            <div className="stack" style={{ gap: 6, padding: '12px 14px' }}>
              <b className="deckname">{card.name}</b>
              {card.line && <div className="small muted">{card.line}</div>}
              <div className="chips2">{card.badges.map((b) => <span key={b} className="chip2">{b}</span>)}</div>
              {card.info && <div className="whenline" data-testid="deck-when"><GameWhenLine i={card.info} /></div>}
              {card.about && <div className="deckabout">{card.about}</div>}
              {card.links.length > 0 && <div className="row tiny" style={{ gap: 10, flexWrap: 'wrap' }}>{card.links.map((l) => <a key={l.url} className="lnk" href={l.url} target="_blank" rel="noopener noreferrer">{l.label}</a>)}</div>}
              <div className="deckhint tiny" data-testid="deck-hint"><div><b>→ Érdekel:</b> {card.right}</div><div><b>← Nem:</b> {card.left}</div></div>
            </div>
          </article>
        </Swipe>
      ) : (
        <div className="card stack" data-testid="deck-empty"><b>{done.length ? 'Végigértél ✓' : creators ? 'Most nincs új creator, akiről dönteni kell.' : 'Most nincs új játék, amiről dönteni kell.'}</b>
          {done.length > 0 && <div className="small muted">Érdekel: {done.filter((d) => d.choice === 'erdekel').length} · Eldobva: {done.filter((d) => d.choice === 'nem_erdekel').length}</div>}
          {more > 0 && <button type="button" className="btn" onClick={() => { void chain.current.then(() => location.reload()); }} data-testid="deck-more">Jöjjön a következő adag (még {more})</button>}</div>
      )}
      {msg && <div className={`small ${msg.bad ? 'alert bad' : 'muted'}`} role="status" data-testid="deck-msg">{msg.text}</div>}
      {note && <div className="tiny muted" data-testid="deck-note">{note}</div>}
      <div className="deckbar">
        <button type="button" className="btn" disabled={!card || undoing} onClick={() => choose('nem_erdekel')} data-testid="deck-no">✕ Nem</button>
        <button type="button" className="btn ghost" disabled={!done.length || undoing} onClick={undo} data-testid="deck-undo">↶ Vissza</button>
        <button type="button" className="btn primary" disabled={!card || undoing} onClick={() => choose('erdekel')} data-testid="deck-yes">✓ Érdekel</button>
      </div>
      {card && <div className="tiny muted" style={{ textAlign: 'center' }} data-testid="deck-count">{left.length + more} van hátra</div>}
    </div>
  );
}

/** Amit eldobtunk – innen bármi újra választható; ha az elutasító levél már kiment, azt előre kiírja. */
export function DroppedList({ items, games, creators }: { items: Dropped[]; games: PickGame[]; creators: boolean }) {
  const [state, setState] = useState<Record<string, { busy?: boolean; text?: string; bad?: boolean }>>({});
  const [game, setGame] = useGame(games, null);
  const again = async (d: Dropped) => {
    if (creators && !game) { setState((s) => ({ ...s, [d.key]: { text: 'Előbb válaszd ki fent, melyik játékhoz keressük meg.', bad: true } })); return; }
    setState((s) => ({ ...s, [d.key]: { busy: true } }));
    const r = await api<Reply>('/api/deck', 'POST', { kind: d.kind, id: d.id, choice: 'erdekel', again: true, ...(creators ? { gameId: game } : {}) }).catch(() => null);
    setState((s) => ({ ...s, [d.key]: r?.ok ? { text: `✓ ${r.data?.text ?? 'Visszavéve.'}` } : { text: r?.data?.error ?? 'Nem sikerült – próbáld újra.', bad: true } }));
    if (r?.ok && r.data?.needsRun) void api('/api/deck', 'POST', { run: true }).catch(() => null);
  };
  return (
    <div className="stack" data-testid="dropped">
      <p className="small muted" style={{ margin: 0 }}>{creators ? 'Akiket eldobtál. Ők nincsenek tiltólistán. A „Mégis érdekel” után a Claude megírja a levelet.' : 'Amiket eldobtál. A „Mégis érdekel” ugyanaz, mintha jobbra húztad volna.'}</p>
      {creators && items.length > 0 && <div className="card small stack deckpick" style={{ gap: 4 }}><span className="tiny muted">Ehhez a játékhoz keressük meg:</span><GamePicker games={games} value={game} onChange={setGame} testid="deck-game" /></div>}
      {!items.length && <p className="empty">Még nem dobtál el semmit.</p>}
      {items.map((d) => { const s = state[d.key], ok = s?.text && !s.bad; return (
        <div key={d.key} className="card droprow" data-testid="drop-row" data-kind={d.kind}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {!creators && (d.image ? <img src={d.image} alt="" loading="lazy" /> : <span className="noimg" aria-hidden>🎮</span>)}
          <span style={{ flex: 1, minWidth: 0 }}>{d.href ? <a className="lnk" href={d.href} {...(creators ? { target: '_blank', rel: 'noopener noreferrer' } : {})}><b>{d.name}</b></a> : <b>{d.name}</b>}
            <br /><span className={`tiny ${d.sent ? 'b-warn' : 'muted'}`} data-testid="drop-text">{d.text}</span>
            {s?.text && <><br /><span className={`small ${s.bad ? 'bad' : ''}`} role="status" data-testid="drop-msg">{s.text}</span></>}</span>
          {d.id && !ok && <button type="button" className="btn small" disabled={s?.busy} onClick={() => again(d)} data-testid="drop-again">Mégis érdekel</button>}
        </div>); })}
    </div>
  );
}
