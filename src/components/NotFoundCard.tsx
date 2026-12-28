import Link from 'next/link';

/** Nem létező oldal vagy közben törölt tétel: magyarul, és van kiút (Dani 2026-12-28). A „/” a szerep szerinti kezdőoldalra visz. */
export function NotFoundCard() {
  return (
    <div className="card stack" style={{ gap: 10, margin: '24px 0' }} data-testid="not-found">
      <b style={{ fontSize: 20 }}>Ez az oldal nem található</b>
      <div className="small muted">Lehet, hogy közben törölték, vagy hibás a link.</div>
      <Link className="btn primary" href="/" data-testid="not-found-home">Vissza a kezdőoldalra</Link>
    </div>
  );
}
