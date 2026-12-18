import Link from 'next/link';
import type { Cmp, Money, OwnFinance, WlSum } from '@/lib/own-finance';

/**
 * 💰 Saját eladások a Ma oldalon (BIZALMAS, csak admin – a szülő oldal csak adminnak kéri le és rendereli).
 * Alapból becsukva; a fejlécben a Steam utolsó 7 napja. Csak az adatbázis számait mutatja, nem becsül.
 */
const nf = new Intl.NumberFormat('hu-HU', { maximumFractionDigits: 0 });
const uf = new Intl.NumberFormat('hu-HU', { maximumFractionDigits: 2, minimumFractionDigits: 2 });
const usd = (x: number) => `${uf.format(x)} USD`;
const day = (d: string) => new Intl.DateTimeFormat('hu-HU', { timeZone: 'UTC', month: 'short', day: 'numeric' }).format(new Date(`${d}T12:00:00Z`));
const range = (a: string, b: string) => `${day(a)} – ${day(b)}`;
const month = (m: string) => new Intl.DateTimeFormat('hu-HU', { timeZone: 'UTC', year: 'numeric', month: 'long' }).format(new Date(`${m.slice(0, 7)}-15T12:00:00Z`));
const PLATFORM: Record<string, string> = { steam: 'Steam', meta: 'Meta Quest' };

function Pct({ p }: { p: number | null | undefined }) {
  if (p === null || p === undefined) return <span className="tiny muted"> (előzőhöz: –)</span>;
  return <span className={`tiny ${p > 0 ? 'b-ok' : p < 0 ? 'b-bad' : 'muted'}`}> ({p > 0 ? '+' : ''}{p}%)</span>;
}

function SteamRow({ c }: { c: Cmp<Money> }) {
  return <div data-testid={`fin-steam-${c.len}`}>
    <b>Utolsó {c.len} nap</b> <span className="tiny muted">({range(c.cur.from, c.cur.to)})</span>: {nf.format(c.cur.units)} db<Pct p={c.unitsPct} /> · nettó {usd(c.cur.usd)}<Pct p={c.usdPct} />
    <div className="tiny muted">Előtte {c.len} nap ({range(c.prev.from, c.prev.to)}): {nf.format(c.prev.units)} db · nettó {usd(c.prev.usd)}
      {c.cur.microUsd !== 0 ? ` · a mostaniban ${usd(c.cur.microUsd)} játékon belüli vásárlás` : ''}</div>
  </div>;
}

function WlRow({ c }: { c: Cmp<WlSum> }) {
  return <div data-testid={`fin-wl-${c.len}`}>
    <b>Utolsó {c.len} nap</b> <span className="tiny muted">({range(c.cur.from, c.cur.to)})</span>: +{nf.format(c.cur.adds)} kívánságlistára<Pct p={c.unitsPct} /> · {nf.format(c.cur.deletes)} levette · {nf.format(c.cur.purchases)} megvette
    <div className="tiny muted">Előtte {c.len} nap: +{nf.format(c.prev.adds)} · {nf.format(c.prev.deletes)} levette · {nf.format(c.prev.purchases)} megvette</div>
  </div>;
}

export function OwnFinanceCard({ f }: { f: OwnFinance }) {
  const head = f.steam?.periods.find((p) => p.len === 7);
  const empty = !f.steam && !f.wishlist && !f.csv.length;
  return (
    <details className="exec" data-testid="fin-card" style={{ marginTop: 8 }}>
      <summary style={{ cursor: 'pointer' }}><b>💰 Saját eladások</b> <span className="tiny muted">· bizalmas, csak admin</span><br />
        <span data-testid="fin-headline">{head
          ? <>Steam, utolsó 7 nap: {nf.format(head.cur.units)} db · nettó {usd(head.cur.usd)}<Pct p={head.usdPct} /></>
          : empty ? 'Még nincs saját eladási adat.' : 'Steam-eladás még nincs letöltve.'}</span> <span className="tiny lnk">Megnyitom</span></summary>
      <div className="small stack" style={{ gap: 8, marginTop: 6 }} data-testid="fin-body">
        {empty && <div className="tiny muted" data-testid="fin-empty">Steam-letöltés vagy havi CSV kell hozzá: Beállítások → Saját eladási adatok.</div>}

        {f.steam && <section className="stack" style={{ gap: 6 }}>
          <div className="sec">Steam-eladás</div>
          {f.steam.periods.map((c) => <SteamRow key={c.len} c={c} />)}
          {f.steam.games.length > 0 && <div data-testid="fin-games"><b>Játékonként, utolsó 30 nap</b>
            <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
              {f.steam.games.map((g) => <li key={g.appid} data-testid="fin-game">{g.gameId ? <Link className="lnk" href={`/jatekok/${g.gameId}`}>{g.name}</Link> : g.name}: {nf.format(g.units)} db · nettó {usd(g.usd)}<Pct p={g.usdPct} /></li>)}
            </ul></div>}
          <div className="tiny muted">Adat {day(f.steam.coverage)}-ig (csendes-óceáni idő; a Steam a napot utólag zárja). Darab: nettó (visszatérítés levonva), játékon belüli vásárlás nélkül; USD: nettó, mindennel együtt.</div>
        </section>}

        {f.wishlist && <section className="stack" style={{ gap: 6 }}>
          <div className="sec">Steam-kívánságlista</div>
          {f.wishlist.periods.map((c) => <WlRow key={c.len} c={c} />)}
          <div className="tiny muted">Adat {day(f.wishlist.last)}-ig (minden saját alkalmazás közös utolsó napja). A % a kívánságlistára tételek változása.</div>
          {f.wishlist.lagging.length > 0 && <div className="tiny b-warn" data-testid="fin-wl-lagging">Kimaradt, mert régóta nem frissült: {f.wishlist.lagging.map((a) => `${a.name} (${day(a.last)}-ig)`).join(', ')} – lásd Beállítások → Saját eladási adatok.</div>}
        </section>}

        {f.csv.length > 0 && <section className="stack" style={{ gap: 6 }} data-testid="fin-csv">
          <div className="sec">Havi adat (feltöltött CSV)</div>
          {f.csv.map((r) => <div key={`${r.platform}-${r.currency}`} data-testid="fin-csv-row">
            <b>{PLATFORM[r.platform] ?? r.platform}, {month(r.month)}</b>: {r.units !== null ? `${nf.format(r.units)} db` : 'darab nincs'}<Pct p={r.unitsPct} />
            {' · '}{r.net !== null ? `nettó ${uf.format(r.net)}${r.currency ? ` ${r.currency}` : ''}` : 'nettó nincs'}<Pct p={r.netPct} />
            <div className="tiny muted">{r.prev ? `Előző hónap (${month(r.prev.month)}): ${r.prev.units !== null ? `${nf.format(r.prev.units)} db` : 'darab nincs'} · ${r.prev.net !== null ? `nettó ${uf.format(r.prev.net)}${r.currency ? ` ${r.currency}` : ''}` : 'nettó nincs'}` : 'Az előző hónap nincs feltöltve – nincs mihez mérni.'}</div>
          </div>)}
        </section>}
        <div className="tiny muted">Minden szám az adatbázisból, a mostani állapot szerint. Semmit nem becsül, levelet nem küld.</div>
      </div>
    </details>
  );
}
