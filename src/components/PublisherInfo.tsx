import type { GameInfo, PubView } from '@/lib/publisher-info-util';
import { Fold } from './Fold';

/** A kiadó neve színnel és szóval: zöld = a fejlesztő maga adja ki, narancs = kis kiadó, piros = nagy kiadó, szürke = nem tudjuk (Dani 2027-01-01). */
export function PubTag({ p }: { p: PubView }) {
  return <span className={`pub pub-${p.color}`} data-testid="pub-tag" data-color={p.color} title={p.forUs}><i aria-hidden />{p.name} · {p.word}</span>;
}
const Out = ({ r }: { r: GameInfo['releases'][number] }) => <><b>{r.platform}</b>: {r.text}</>;

/** A játék oldalának elején: mikor és melyik platformra jelent meg, hol találtuk, mi a bolti értékelése, ki adja ki. */
export function GameWhen({ i }: { i: GameInfo }) {
  return (
    <div className="card small stack" style={{ gap: 6 }} data-testid="game-when">
      {i.releases.length ? i.releases.map((r) => <div key={r.platform} data-testid="game-release">{r.url ? <a className="lnk" href={r.url} target="_blank" rel="noopener noreferrer"><Out r={r} /></a> : <Out r={r} />}</div>)
        : <div data-testid="game-release"><b>Megjelenés:</b> <span className="muted">nem ismert, nincs bolti adat</span></div>}
      <div data-testid="game-found"><b>Hol találtuk:</b> {i.foundAt}</div>
      {i.ratings.length > 0 && <div data-testid="game-ratings"><b>Bolti értékelés:</b> {i.ratings.join(' · ')}</div>}
      <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}><b>Kiadó:</b> <PubTag p={i.publisher} /></div>
    </div>
  );
}

/** Ugyanez a listákban, rövid sorokban. */
export function GameWhenLine({ i }: { i: GameInfo }) {
  return <>
    <small data-testid="list-release">{i.releases.length ? i.releases.map((r) => `${r.platform}: ${r.text}`).join(' · ') : 'Megjelenés nem ismert'}</small>
    <small data-testid="list-found">Hol találtuk: {i.foundAt}</small>
    {i.ratings.length > 0 && <small data-testid="list-rating">{i.ratings.join(' · ')}</small>}
    <small><PubTag p={i.publisher} /></small>
  </>;
}

/** Lenyíló rész a kiadóról: ki ő, hány játéka van, mekkora, és mit jelent ez nekünk. */
export function PublisherFold({ p }: { p: PubView }) {
  return (
    <Fold id="g-kiado" title="Kiadó" note={`${p.name} · ${p.word}`}>
      <div className="card small stack" style={{ gap: 8 }} data-testid="publisher-card">
        <div><PubTag p={p} /></div>
        <div data-testid="publisher-for-us"><b>{p.forUs}</b></div>
        {p.lines.map((l) => <div key={l}>{l}</div>)}
        {p.games.length > 0 && <div><b>Legismertebb játékai</b><ul style={{ margin: '4px 0 0', paddingLeft: 18 }} data-testid="publisher-games">{p.games.map((g) => <li key={g}>{g}</li>)}</ul></div>}
        {p.company.length > 0 && <div data-testid="publisher-company"><b>Hivatalos cégadatok</b>{p.company.map((c) => <div key={c.label} style={{ overflowWrap: 'anywhere' }}>{c.label}: {c.text} <a className="lnk" href={c.url!} target="_blank" rel="noopener noreferrer" title={c.quote}>(forrás)</a></div>)}</div>}
        {p.sources.length > 0 && <div className="tiny">Forrás: {p.sources.map((s, i) => <span key={s.url}>{i ? ' · ' : ''}<a className="lnk" href={s.url} target="_blank" rel="noopener noreferrer">{s.label}</a></span>)}{p.checkedAt && <span className="muted"> ({p.checkedAt.slice(0, 10)})</span>}</div>}
        <div className="tiny muted">Zöld: a fejlesztő maga adja ki. Narancs: kis kiadó. Piros: nagy kiadó. Szürke: nem tudjuk. A szín csak tájékoztat, a pontot nem változtatja.</div>
      </div>
    </Fold>
  );
}
