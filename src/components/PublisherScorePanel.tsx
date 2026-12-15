import type { PublisherScore } from '@/lib/publisher-score';

/** V1.8 9. Publisher Score (előzetes) – a levél oldalán. A számot a szerver számolja; hiányzó szempont „nincs adat”, nem nulla. */
export type PublisherScoreView = PublisherScore & { thresholds: { prescreen: number; final: number }; dimsMeta: { key: string; label: string; weight: number }[] };

const PRESCREEN: Record<PublisherScore['prescreen'], { t: string; cls: string; help: string }> = {
  atment: { t: 'Előszűrés: átment', cls: 'b-ok', help: 'A legrosszabb esetben is eléri az előszűrési küszöböt – érdemes a részletes adatbekérésre.' },
  nem_ment_at: { t: 'Előszűrés: nem ment át', cls: 'b-bad', help: 'A legjobb esetben sem éri el a küszöböt – udvarias elutasító választerv készül (te hagyod jóvá).' },
  adat_kell: { t: 'Előszűrés: adat kell', cls: 'b-warn', help: 'A hiányzó adatoktól függ – a válasz bekéri a hiányzó anyagot.' },
};
const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1).replace('.', ','));

export function scoreText(s: Pick<PublisherScore, 'scoreMin' | 'scoreMax' | 'complete'>) {
  return s.complete ? `${fmt(s.scoreMin)}/100` : `${fmt(s.scoreMin)}–${fmt(s.scoreMax)}/100`;
}

export function PublisherScorePanel({ s }: { s: PublisherScoreView }) {
  const p = PRESCREEN[s.prescreen];
  return (
    <details className="card" data-testid="publisher-score" open={s.prescreen !== 'atment'}>
      <summary className="small">
        <b>Publisher Score</b> <span className="badge" data-testid="ps-value">{scoreText(s)}</span> <span className="tiny muted">előzetes</span>{' '}
        <span className={`badge ${p.cls}`} data-testid="ps-prescreen">{p.t}</span>
      </summary>
      <div className="stack" style={{ gap: 8, marginTop: 8 }}>
        <div className="tiny muted">{p.help} Küszöb: előszűrés {s.thresholds.prescreen}, végleges {s.thresholds.final}.
          {!s.complete && ' A sáv azért széles, mert néhány szempontra nincs adat (nem nulla pontként számoljuk, hanem nyitottként).'}</div>
        <div className="tiny" data-testid="ps-trust"><b>Adatbizalom:</b> {s.trust}/100 <span className="muted">(mennyire megbízható az adat – nem azonos a pontszámmal)</span></div>
        <table className="tiny" style={{ width: '100%', borderCollapse: 'collapse' }}>
          <tbody>
            {s.dimsMeta.map((m) => {
              const d = s.dims[m.key as keyof typeof s.dims];
              return (
                <tr key={m.key} style={{ borderTop: '1px solid var(--line, #eee)', verticalAlign: 'top' }} data-testid="ps-dim">
                  <td style={{ padding: '4px 6px 4px 0', width: '42%' }}>{m.label} <span className="muted">({m.weight})</span></td>
                  <td style={{ padding: '4px 8px 4px 0', width: '20%', whiteSpace: 'nowrap' }}><b>{d?.rating === null || d?.rating === undefined ? <span className="muted">nincs adat</span> : `${d.rating}/10`}</b></td>
                  <td style={{ padding: '4px 0', overflowWrap: 'anywhere' }}>
                    {d?.quote && <div><i>„{d.quote}”</i> <span className="muted">({d.source === 'store' ? 'store' : 'levél / deck'})</span></div>}
                    {d?.note && <div className="muted">{d.note}</div>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {s.pros.length > 0 && <div className="tiny"><b>Mellette:</b><ul style={{ margin: '2px 0 0 18px' }}>{s.pros.map((x, i) => <li key={i}>{x}</li>)}</ul></div>}
        {s.risks.length > 0 && <div className="tiny"><b>Kockázat:</b><ul style={{ margin: '2px 0 0 18px' }}>{s.risks.map((x, i) => <li key={i}>{x}</li>)}</ul></div>}
        {s.conflicts.length > 0 && <div className="tiny"><b>Ellentmondó források:</b><ul style={{ margin: '2px 0 0 18px' }}>{s.conflicts.map((x, i) => <li key={i}>{x}</li>)}</ul></div>}
        <div className="tiny muted">Végleges pontszámhoz emberi tesztelés (QA), összehasonlító adat és 3 pénzügyi forgatókönyv kell – ez a következő lépés. A pontozás levelet nem küld.</div>
      </div>
    </details>
  );
}
