'use client';
import { useState } from 'react';
import Link from 'next/link';
import { type AutoShare, type HumanReason, pct, PERIODS, type PeriodKey, type ShareRow } from '@/lib/auto-share-types';
import { fmtDateTime } from '@/lib/time';

const share = (n: number, p: number) => <>{n} <span className="muted">({p}%)</span></>;

function Rows({ head, rows, testid }: { head: string; rows: ShareRow[]; testid: string }) {
  return (
    <table className="fin" data-testid={testid}>
      <thead><tr><th>{head}</th><th>Összes</th><th>Magától</th><th>Ti küldtétek</th><th>Átírva</th></tr></thead>
      <tbody>{rows.map((r) => (
        <tr key={r.key} data-key={r.key}>
          <td>{r.label}</td>
          <td style={{ textAlign: 'right' }}>{r.total}</td>
          <td style={{ textAlign: 'right' }}><b>{share(r.auto, pct(r.auto, r.total))}</b></td>
          <td style={{ textAlign: 'right' }}>{share(r.approved, 100 - pct(r.auto, r.total))}</td>
          <td style={{ textAlign: 'right' }}>{r.edited}</td>
        </tr>))}</tbody>
    </table>
  );
}

/** Mennyire automatikus a levelezés (Dani 2026-12-27). Csak kimutatás. */
export function AutoShareCard({ data, said }: { data: AutoShare; said: HumanReason[] }) {
  const [p, setP] = useState<PeriodKey>('30');
  const s = data.periods[p];
  const r = s.reasons;
  const [now] = useState(() => Date.now());
  const mine = said.filter((x) => p === 'all' || new Date(x.at).getTime() >= now - Number(p) * 86_400_000);
  const other = [[s.other.outreach, 'megkeresés, amire még nem válaszoltak'], [s.other.outside, 'nem az appból küldött levél (pl. Gmail)'], [s.other.internal, 'belső továbbítás'], [s.other.dryRun, 'próbaüzem (nem ment ki)']]
    .filter(([n]) => n) as [number, string][];
  return (
    <section className="card stack small" style={{ gap: 10 }} data-testid="auto-share">
      <div className="row" style={{ gap: 6, flexWrap: 'wrap' }} role="group" aria-label="Időszak">
        {PERIODS.map(([k, l]) => <button key={k} className={`tbtn${k === p ? '' : ' sub'}`} aria-pressed={k === p} onClick={() => setP(k)} data-testid={`share-${k}`}>{l}</button>)}
      </div>
      {s.all.total === 0 ? <div className="muted" data-testid="share-empty">Ebben az időszakban nem ment ki levél az appból.</div> : <>
        <div data-testid="share-sum"><b>{s.all.total} levélből {s.all.auto} ment ki magától ({pct(s.all.auto, s.all.total)}%).</b> {s.all.approved} levelet ti küldtetek el{s.all.edited ? `, ebből ${s.all.edited} szövegét át is írtátok` : ''}.</div>
        <Rows head="Hányadik" rows={s.byOrdinal} testid="share-ordinal" />
        <Rows head="Fajta" rows={s.byKind} testid="share-kind" />
        <details><summary>Témánként</summary><Rows head="Téma" rows={s.byCategory} testid="share-category" /></details>
        {s.all.approved > 0 && <div className="stack" style={{ gap: 4 }} data-testid="share-reasons">
          <b>Miért nektek kellett elküldeni?</b>
          {r.items.length > 0 && <><ul style={{ margin: 0, paddingLeft: 18 }}>{r.items.map((i) => <li key={i.code} data-code={i.code}>{i.label}: <b>{i.n}</b></li>)}</ul>
            <div className="tiny muted">{r.letters} levél alapján. Egy levélnek több oka is lehet.</div></>}
          {mine.length > 0 && <details data-testid="share-said"><summary>A Claude indoklása levelenként ({mine.length})</summary>
            <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>{mine.map((x) => <li key={x.id} style={{ overflowWrap: 'anywhere' }}><Link className="lnk" href={`/levelek/${x.threadId}`}>{x.subject}</Link>: {x.reason}</li>)}</ul></details>}
          {r.unknown > 0 && <div className="tiny muted">{r.unknown} levélnél nem volt megállapítható az ok.</div>}
          {r.noData > 0 && <div className="tiny muted" data-testid="share-nodata">{r.noData} levélnél nincs adat: az okot {data.reasonsSince ? `${fmtDateTime(data.reasonsSince)} óta` : 'csak mostantól'} mentjük.</div>}
        </div>}
      </>}
      {other.length > 0 && <div className="tiny muted" data-testid="share-other">Nem számít bele: {other.map(([n, l]) => `${n} ${l}`).join(' · ')}.</div>}
      {data.firstLetter && p === 'all' && <div className="tiny muted">Az első ide számított levél: {fmtDateTime(data.firstLetter)}.</div>}
    </section>
  );
}
