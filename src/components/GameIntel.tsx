import type { Advice, GameIntelView } from '@/lib/game-intel';

const HK: Record<string, string> = { megjelenes: 'Megjelenés', frissites: 'Frissítés', ertekeles: 'Értékelések', sajto: 'Sajtó', kozosseg: 'Közösség', studio: 'Stúdió', egyeb: 'Egyéb' };
const day = (s: string) => new Intl.DateTimeFormat('hu-HU', { timeZone: 'Europe/Budapest', month: 'short', day: 'numeric' }).format(new Date(s));
const host = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return 'forrás'; } };

/** Tanács az Asztalon lévő játékhoz (Dani 2026-12-29: „valami tanacs esetleg melle ha mar az asztalra kerul”). A Claude írja a már összegyűjtött adatokból; a döntés az emberé. */
export function AdviceCard({ a, at, waiting }: { a: Advice | null; at: string | null; waiting?: boolean }) {
  if (!a) return waiting ? <div className="card small muted" data-testid="game-advice-wait">💡 A Claude a következő futáskor írja meg az elemzést és a tanácsot ehhez a játékhoz.</div> : null;
  const list = (t: string, xs: string[]) => xs.length > 0 && <div><b>{t}</b><ul style={{ margin: '2px 0 0 18px' }}>{xs.map((x) => <li key={x}>{x}</li>)}</ul></div>;
  return (
    <div className="card small stack" style={{ gap: 8 }} data-testid="game-advice">
      <div><b>💡 {a.games?.length ? 'Átfogó elemzés' : 'Tanács'}:</b> {a.summary}</div>
      {a.comparison && <div data-testid="advice-comparison"><b>Melyik játék?</b> {a.comparison}</div>}
      {(a.games ?? []).map((g) => <details key={g.name} data-testid="advice-game"><summary><b>{g.name}</b> – {g.summary}</summary><div className="stack" style={{ gap: 6, marginTop: 6 }}>
        {list('Amit tudunk', g.known)}{list('Ami hiányzik', g.missing)}{g.test && <div><b>A teszt szerint:</b> {g.test}</div>}{g.developer && <div><b>A fejlesztő szerint:</b> {g.developer}</div>}
        {(a.competitors ?? []).some((c) => c.game === g.name) && <div><b>Versenytársak</b><ul style={{ margin: '2px 0 0 18px' }}>{(a.competitors ?? []).filter((c) => c.game === g.name).map((c) => <li key={c.name} style={{ overflowWrap: 'anywhere' }}><b>{c.name}:</b> {c.compare}{c.url && <> <a href={c.url} target="_blank" rel="noreferrer">{host(c.url)} ›</a></>}</li>)}</ul></div>}
      </div></details>)}
      <div><b>Következő lépések</b><ol style={{ margin: '2px 0 0 18px' }}>{a.steps.map((s) => <li key={s.text}>{s.text}{s.why && <span className="muted"> – {s.why}</span>}</li>)}</ol></div>
      <details><summary>Erősségek, kockázatok, kérdések</summary><div className="stack" style={{ gap: 8, marginTop: 6 }}>{list('Erősségek', a.strengths)}{list('Kockázatok', a.risks)}{list('Kérdések a fejlesztőnek', a.questions)}</div></details>
      <div className="tiny muted">A Claude írta{at ? `, ${day(at)}` : ''}, az eddig összegyűjtött adatokból. Új levél vagy teszt után frissül. Te döntesz.</div>
    </div>
  );
}

export const mailFile = (messageId: string, idx: number) => `/api/mail-files/${messageId}:${idx}`;

/** Képek a levelekből: mi látszik rajtuk. A képről leolvasott számot az app nem tudja ellenőrizni, ezért a kép mellette van. */
export function IntelImages({ v }: { v: GameIntelView }) {
  if (!v.images.length) return null;
  return (
    <div className="stack" style={{ gap: 8 }} data-testid="game-images">
      <div className="sec">Képek a levelekből ({v.images.length})</div>
      {v.images.map((i) => (
        <div key={`${i.messageId}:${i.idx}`} className="card small stack" style={{ gap: 6 }} data-testid="game-image">
          {i.pdf ? <a className="btn small" href={mailFile(i.messageId, i.idx)} target="_blank" rel="noreferrer">PDF megnyitása ›</a>
            // eslint-disable-next-line @next/next/no-img-element
            : <a href={mailFile(i.messageId, i.idx)} target="_blank" rel="noreferrer"><img src={mailFile(i.messageId, i.idx)} alt={i.reading} loading="lazy" style={{ maxWidth: '100%', maxHeight: 320, borderRadius: 10, display: 'block' }} /></a>}
          <div>{i.reading}</div>
          <div className="tiny muted">Levélben kaptuk ({day(i.at)}). A Claude olvasta le, nézd meg a képet is.</div>
        </div>
      ))}
    </div>
  );
}

/** Mi történt a játékkal eddig – csak az app által a forrásoldalon megtalált idézetek. */
export function IntelHistory({ v }: { v: GameIntelView }) {
  if (!v.historyAt) return null;
  return (
    <div className="stack" style={{ gap: 8 }} data-testid="game-history">
      <div className="sec">Mi történt a játékkal eddig?</div>
      <div className="card small stack" style={{ gap: 8 }}>
        {!v.history.length && <div className="muted">A neten most nem találtunk róla igazolható adatot ({day(v.historyAt)}).</div>}
        {v.history.map((h) => (
          <div key={h.url + h.text} data-testid="game-history-item" style={{ overflowWrap: 'anywhere' }}>
            <div>{h.when && <b>{h.when} – </b>}{h.text} <span className="ktag">{HK[h.kind] ?? h.kind}</span></div>
            <div className="tiny muted">„{h.quote}” <a href={h.url} target="_blank" rel="noreferrer">{host(h.url)} ›</a></div>
          </div>
        ))}
        {v.history.length > 0 && <div className="tiny muted">A Claude kereste a neten, az app a forrásoldalon ellenőrizte. Utoljára: {day(v.historyAt)}</div>}
      </div>
    </div>
  );
}
