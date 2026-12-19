import Link from 'next/link';
import type { WeeklyData, WeeklyReport, WeeklySecret } from '@/lib/weekly-report';

/**
 * 📅 Heti játékriport a Ma oldalon (Dani 2026-12-18): alapból becsukva; az értesítésből (/ma?heti=1) nyitva jön.
 * Csak a mentett adatot mutatja – semmit nem számol újra. A „Saját eladás” rész csak akkor van, ha a szerver átadta (csak adminnak adja).
 */
const day = (d: string) => new Intl.DateTimeFormat('hu-HU', { timeZone: 'UTC', month: 'short', day: 'numeric' }).format(new Date(`${d}T12:00:00Z`));
const nf = new Intl.NumberFormat('hu-HU', { maximumFractionDigits: 0 });
const uf = new Intl.NumberFormat('hu-HU', { maximumFractionDigits: 2, minimumFractionDigits: 2 });

function Score({ b, a }: { b: number | null; a: number | null }) {
  if (a === null) return null;
  if (b === null) return <span> · Publisher Score: {a} (új)</span>;
  if (a === b) return <span> · Publisher Score: {a} (nem változott)</span>;
  return <span> · Publisher Score: {b} → <b className={a > b ? 'b-ok' : 'b-bad'}>{a}</b></span>;
}

function Body({ d, s }: { d: WeeklyData; s?: WeeklySecret }) {
  const dec = d.decisions;
  return <div className="small" style={{ marginTop: 6 }} data-testid="weekly-body">
    <div data-testid="weekly-mail"><b>Levelek:</b> {d.mail.inbound} jött, {d.mail.outbound} ment ki ({d.mail.auto} magától){d.mail.pitches ? `; ${d.mail.pitches} új játékbeküldés` : ''}.</div>
    {(dec.kell + dec.nemKell + dec.tovabbiAdat + dec.erdekel + dec.nemErdekel) > 0 && <div data-testid="weekly-decisions"><b>Döntések:</b> {[
      dec.kell ? `${dec.kell} Kell` : '', dec.nemKell ? `${dec.nemKell} Nem kell` : '', dec.tovabbiAdat ? `${dec.tovabbiAdat} További adat` : '',
      dec.erdekel ? `${dec.erdekel} felderített játék Érdekel` : '', dec.nemErdekel ? `${dec.nemErdekel} Nem érdekel` : ''].filter(Boolean).join(', ')}.</div>}

    <div style={{ marginTop: 8 }}><b>Játékonként</b>{d.gamesTotal > d.games.length ? <span className="tiny muted"> (a legaktívabb {d.games.length} / {d.gamesTotal})</span> : null}</div>
    {d.games.length ? <ul style={{ margin: '4px 0 0', paddingLeft: 18 }} data-testid="weekly-games">
      {d.games.map((g) => <li key={g.gameId} data-testid="weekly-game"><Link className="lnk" href={`/jatekok/${g.gameId}`}>{g.name}</Link>
        <span className="tiny"> – {g.inbound || g.outbound ? `${g.inbound} be / ${g.outbound} ki levél` : 'levél nem volt'}<Score b={g.scoreBefore} a={g.scoreAfter} />{g.decisions.length ? ` · ${g.decisions.join(', ')}` : ''}</span></li>)}
    </ul> : <div className="tiny muted">Egy játéknál sem történt semmi.</div>}

    {d.competitors.length > 0 && <>
      <div style={{ marginTop: 8 }}><b>Versenytársak – Steam-értékelések</b>{d.competitorsTotal > d.competitors.length ? <span className="tiny muted"> ({d.competitors.length} / {d.competitorsTotal})</span> : null}</div>
      <ul style={{ margin: '4px 0 0', paddingLeft: 18 }} data-testid="weekly-competitors">
        {d.competitors.map((c) => <li key={c.gameId}><Link className="lnk" href={`/jatekok/${c.gameId}`}>{c.name}</Link>
          <span className="tiny"> – {nf.format(c.reviewsFrom)} → {nf.format(c.reviewsTo)} ({c.delta > 0 ? '+' : ''}{nf.format(c.delta)}; {day(c.fromDay)} – {day(c.toDay)}){c.pctFrom !== null && c.pctTo !== null && c.pctFrom !== c.pctTo ? ` · pozitív ${c.pctFrom}% → ${c.pctTo}%` : ''}</span></li>)}
      </ul>
      <div className="tiny muted">Bolti pillanatképek különbsége (azonos szűréssel); nem feltétlenül az új értékelések száma (törlés, szűrésváltozás).</div>
    </>}

    {d.competitorPrices && d.competitorPrices.length > 0 && <>
      <div style={{ marginTop: 8 }}><b>Versenytársak – árváltozás (Steam)</b></div>
      <ul style={{ margin: '4px 0 0', paddingLeft: 18 }} data-testid="weekly-prices">
        {d.competitorPrices.map((c) => <li key={c.gameId}><Link className="lnk" href={`/jatekok/${c.gameId}`}>{c.name}</Link>
          <span className="tiny"> – {uf.format(c.priceFrom)} → {uf.format(c.priceTo)} {c.currency}{(c.discountFrom ?? 0) !== (c.discountTo ?? 0) ? ` · akció ${c.discountFrom ?? 0}% → ${c.discountTo ?? 0}%` : ''} ({day(c.fromDay)} – {day(c.toDay)})</span></li>)}
      </ul>
    </>}
    {d.competitorNews && d.competitorNews.length > 0 && <>
      <div style={{ marginTop: 8 }}><b>Versenytársak – bejelentések</b>{(d.competitorNewsTotal ?? 0) > d.competitorNews.length ? <span className="tiny muted"> ({d.competitorNews.length} / {d.competitorNewsTotal})</span> : null}</div>
      <ul style={{ margin: '4px 0 0', paddingLeft: 18 }} data-testid="weekly-news">
        {d.competitorNews.map((n) => <li key={n.url}><Link className="lnk" href={`/jatekok/${n.gameId}`}>{n.name}</Link>
          <span className="tiny"> – <a className="lnk" href={n.url} target="_blank" rel="noopener noreferrer">{n.title}</a> ({day(String(n.publishedAt).slice(0, 10))})</span></li>)}
      </ul>
    </>}
    {d.marketing && (d.marketing.games.length > 0 || d.marketing.waiting > 0) && <div style={{ marginTop: 8 }} data-testid="weekly-marketing">
      <b>Marketing (napló)</b>: a héten rögzítve {nf.format(d.marketing.totalHuf)} Ft
      <span className="tiny"> ({[d.marketing.byStatus.tervezett ? `tervezett ${nf.format(d.marketing.byStatus.tervezett)}` : '', d.marketing.byStatus.lekotott ? `lekötött ${nf.format(d.marketing.byStatus.lekotott)}` : '',
        d.marketing.byStatus.elkoltott ? `elköltött ${nf.format(d.marketing.byStatus.elkoltott)}` : '', d.marketing.byStatus.visszaterites ? `visszatérítés −${nf.format(d.marketing.byStatus.visszaterites)}` : ''].filter(Boolean).join(', ') || 'nincs tétel'})</span>
      {d.marketing.games.length > 0 && <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>{d.marketing.games.map((g) => <li key={g.gameId}><Link className="lnk" href={`/jatekok/${g.gameId}`}>{g.name}</Link><span className="tiny">: {nf.format(g.netHuf)} Ft ({g.entries} tétel)</span></li>)}</ul>}
      {d.marketing.waiting > 0 && <div className="tiny b-warn">{d.marketing.waiting} túlkeretes tétel admin-jóváhagyásra vár (nincs benne az összegben).</div>}
    </div>}

    {s && <div style={{ marginTop: 8 }} data-testid="weekly-sales"><b>Saját Steam-eladás</b> <span className="tiny muted">· bizalmas, csak admin</span>
      {s.sales.rows.length ? <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
        {s.sales.rows.map((r) => <li key={r.appid}>{r.gameId ? <Link className="lnk" href={`/jatekok/${r.gameId}`}>{r.name}</Link> : r.name}
          <span className="tiny">: {nf.format(r.units)} db · nettó {uf.format(r.usd)} USD (előző hét: {nf.format(r.prevUnits)} db · {uf.format(r.prevUsd)} USD)</span></li>)}
      </ul> : <div className="tiny muted">{s.sales.coverage ? 'A héten és az előtte lévő héten nem volt eladás.' : 'Még nincs letöltött Steam-eladás.'}</div>}
      {s.sales.coverage && !s.sales.complete && <div className="tiny b-warn">A hét még nincs teljesen letöltve (adat {day(s.sales.coverage)}-ig) – a szám frissül, amint a Steam-adat megérkezik.</div>}
    </div>}
    {s?.wishlist && <div style={{ marginTop: 8 }} data-testid="weekly-wishlist"><b>Saját Steam-kívánságlista</b> <span className="tiny muted">· bizalmas, csak admin</span>
      <div className="tiny">+{nf.format(s.wishlist.adds)} hozzáadás, −{nf.format(s.wishlist.deletes)} törlés, {nf.format(s.wishlist.purchases)} vásárlás, {nf.format(s.wishlist.gifts)} ajándék
        (előző hét: +{nf.format(s.wishlist.prev.adds)}, −{nf.format(s.wishlist.prev.deletes)}, {nf.format(s.wishlist.prev.purchases)} vásárlás, {nf.format(s.wishlist.prev.gifts)} ajándék) · nettó {s.wishlist.adds - s.wishlist.deletes >= 0 ? '+' : ''}{nf.format(s.wishlist.adds - s.wishlist.deletes)}</div>
      {!s.wishlist.complete && <div className="tiny b-warn">A hét kívánságlista-adata még nincs meg teljesen{s.wishlist.coverage ? ` (adat ${day(s.wishlist.coverage)}-ig, GMT nap)` : ''} – frissül.</div>}
    </div>}
    <div className="tiny muted" style={{ marginTop: 6 }}>Minden szám az adatbázisból, a riport készítésekor{s ? ' (a saját eladás a hét teljes letöltéséig frissül)' : ''}. Levelet nem küld, semmit nem dönt el.</div>
  </div>;
}

export function WeeklyReportCard({ reports, open }: { reports: WeeklyReport[]; open?: boolean }) {
  if (!reports.length) return <div className="exec tiny muted" data-testid="weekly-card">📅 Heti játékriport: hétfőnként 8:30-kor készül az előző hétről – még nincs.</div>;
  const [last, ...older] = reports;
  return (
    <details className="exec" data-testid="weekly-card" open={open} style={{ marginTop: 8 }}>
      <summary style={{ cursor: 'pointer' }}><b>📅 Heti játékriport · {day(last.data.weekStart)} – {day(last.data.weekEnd)}</b><br /><span data-testid="weekly-headline">{last.headline}</span> <span className="tiny lnk">Megnyitom</span></summary>
      <Body d={last.data} s={last.secret} />
      {older.length > 0 && <details className="small" style={{ marginTop: 8 }} data-testid="weekly-older">
        <summary className="lnk">Előző hetek ({older.length})</summary>
        {older.map((r) => <details key={r.week_start} style={{ marginTop: 6 }}>
          <summary className="lnk">{day(r.data.weekStart)} – {day(r.data.weekEnd)}: {r.headline}</summary>
          <Body d={r.data} s={r.secret} />
        </details>)}
      </details>}
    </details>
  );
}
