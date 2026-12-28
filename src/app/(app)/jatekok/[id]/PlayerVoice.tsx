'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/components/api';
import type { VoiceView } from '@/lib/games/review-analysis';
import { trendKey } from '@/lib/games/topic-trend';

/**
 * Versenytársak 2. rész (leírás 7.1): mit írnak a játékosok a Steam-értékelésekben.
 * A témákat a chat (AI) sorolja be, de minden darabszámot és arányt az app számol a hivatkozott értékelésekből.
 */
const KIND: Record<string, string> = {
  erosseg: 'erősség', gyengeseg: 'gyengeség', igeny: 'játékosigény', hiba: 'hibajelzés (nem igazolt)', vasarlasi_akadaly: 'vásárlási akadály', dicseret: 'dicséret', marketing: 'marketingtéma',
};
const ACT_KIND: Record<string, string> = { fejlesztes: 'fejlesztés', qa: 'teszt', marketing: 'marketing' };
const LVL: Record<string, string> = { magas: 'magas', kozepes: 'közepes', alacsony: 'alacsony', kicsi: 'kicsi', nagy: 'nagy', ismeretlen: 'ismeretlen' };
const FV: Record<string, string> = { van: 'van', reszleges: 'részleges', nincs: 'nincs', nem_ismert: 'nem ismert' };
const day = (s: string | null) => (s ? new Intl.DateTimeFormat('hu-HU', { timeZone: 'Europe/Budapest', year: 'numeric', month: 'short', day: 'numeric' }).format(new Date(s)) : '—');

type L = NonNullable<VoiceView['latest']>;
function Evidence({ ids, l }: { ids: string[]; l: L }) {
  const ev = ids.map((id) => l.evidence[id] && { id, ...l.evidence[id] }).filter(Boolean).slice(0, 2) as { id: string; text: string; lang: string; votedUp: boolean; date: string }[];
  if (!ev.length) return null;
  return <details className="tiny" data-testid="voice-evidence"><summary className="muted">Idézet az értékelésekből ({ev.length})</summary>
    {ev.map((e) => <blockquote key={e.id} className="muted" style={{ margin: '4px 0', paddingLeft: 8, borderLeft: '2px solid var(--line, #ccc)', overflowWrap: 'anywhere' }}>
      „{e.text}{e.text.length >= 280 ? '…' : ''}” <span>({e.votedUp ? 'ajánlja' : 'nem ajánlja'}, {e.date}, {e.lang})</span>
    </blockquote>)}
  </details>;
}

export function PlayerVoice({ gameId, v, hasCompetitors: comps }: { gameId: string; v: VoiceView; hasCompetitors: boolean }) {
  const hasCompetitors = comps || v.watched;   // figyelt saját játéknál versenytárs nélkül is (Játékfigyelő)
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const url = `/api/games/${gameId}/competitors`;
  const post = async (b: object, ok: string) => {
    setBusy(true);
    const r = await api<{ error?: string; status?: string }>(url, 'POST', b);
    setBusy(false);
    setMsg(r.ok ? (r.data?.status === 'hiba' ? r.data?.error ?? 'Nem sikerült mintát gyűjteni.' : ok) : r.data?.error ?? 'Nem sikerült.');
    if (r.ok) router.refresh();
  };
  const l = v.latest;
  const name = (id: string) => l?.sample.find((g) => g.gameId === id)?.name ?? '?';
  return (
    <>
      <div className="sec" id="jatekos-velemenyek">Mit mondanak a játékosok?</div>
      <div className="card stack" style={{ gap: 8, minWidth: 0 }} data-testid="voice">
        {v.open
          ? <div className="small" data-testid="voice-open">Minta összegyűjtve ({v.open.n} Steam-értékelés, {day(v.open.requestedAt)}). Az elemzést a chat (Claude) készíti el a következő futásakor – nem kell tenned semmit.</div>
          : <div className="row" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
            <button className="btn small" disabled={busy || !hasCompetitors} onClick={() => post({ action: 'szoveges_elemzes' }, 'Minta összegyűjtve – a chat a következő futásakor elemzi.')} data-testid="voice-request">
              {busy ? 'Értékelések gyűjtése…' : l ? 'Új elemzés kérése' : 'Szöveges elemzés kérése'}</button>
            <span className="tiny muted">{hasCompetitors ? 'Hetente magától is kér egyet.' : 'Előbb vegyél fel versenytársat.'}</span>
          </div>}
        {msg && <div className="tiny" role="status" data-testid="voice-msg">{msg}</div>}
        {v.failed && !v.open && <div className="tiny muted" data-testid="voice-failed">Az utolsó kérés nem sikerült ({day(v.failed.at)}): {v.failed.error}</div>}
        {!l && !v.open && <div className="small muted">Még nincs elkészült elemzés.</div>}
      </div>

      {l && <>
        <div className="card stack small" style={{ gap: 6, minWidth: 0 }} data-testid="voice-summary">
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}><span className="badge b-info">AI-összefoglaló</span><span className="tiny muted">a chat készítette, {day(l.finishedAt)}</span></div>
          <div style={{ overflowWrap: 'anywhere' }}>{l.summary}</div>
          {l.better.length > 0 && <div><b>Miben vagyunk jobbak?</b><ul style={{ margin: '2px 0', paddingLeft: 18 }}>{l.better.map((x, i) => <li key={i}>{x}</li>)}</ul></div>}
          {l.worse.length > 0 && <div><b>Miben vagyunk gyengébbek?</b><ul style={{ margin: '2px 0', paddingLeft: 18 }}>{l.worse.map((x, i) => <li key={i}>{x}</li>)}</ul></div>}
        </div>

        {l.actions.length > 0 && <div className="card stack small" style={{ gap: 8, minWidth: 0 }} data-testid="voice-actions">
          <b>Javaslatok (legfeljebb 5)</b>
          {l.actions.map((a, i) => {
            const d = l.decisions[i];
            return <div key={i} className="stack" style={{ gap: 3, borderTop: i ? '1px solid var(--line, #ddd)' : undefined, paddingTop: i ? 6 : 0 }} data-testid="voice-action">
              <div style={{ overflowWrap: 'anywhere' }}><b>{i + 1}. {a.title}</b> <span className="badge">{ACT_KIND[a.kind] ?? a.kind}</span></div>
              <div className="tiny muted">hatás: {LVL[a.impact]} · biztosság: {LVL[a.certainty]} · sürgősség: {LVL[a.urgency]} · ráfordítás: {LVL[a.effort]} · {a.reviewIds.length} értékelés alapján</div>
              <div style={{ overflowWrap: 'anywhere' }}>{a.reason}</div>
              <Evidence ids={a.reviewIds} l={l} />
              <div className="row" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                {d && <span className={`badge ${d === 'elfogadva' ? 'b-ok' : 'b-warn'}`} data-testid="voice-decision">{d === 'elfogadva' ? 'Elfogadva' : 'Elutasítva'}</span>}
                <button className="btn ghost small" disabled={busy || d === 'elfogadva'} onClick={() => post({ action: 'javaslat', analysisId: l.id, idx: i, status: 'elfogadva' }, 'Javaslat elfogadva.')} data-testid="voice-accept">Elfogad</button>
                <button className="btn ghost small" disabled={busy || d === 'elutasitva'} onClick={() => post({ action: 'javaslat', analysisId: l.id, idx: i, status: 'elutasitva' }, 'Javaslat elutasítva.')} data-testid="voice-reject">Elutasít</button>
                {d === 'elfogadva' && (l.todos[i] && v.project
                  ? <a className="lnk tiny" href={`/${v.project.kind === 'asztalon' ? 'asztalon' : 'projektek'}/${v.project.id}`} data-testid="voice-todo-link">Feladat a projektben ›</a>
                  : <button className="btn ghost small" disabled={busy || !v.project} title={v.project ? undefined : 'Ehhez a játékhoz még nincs projekt'}
                      onClick={() => post({ action: 'feladat', analysisId: l.id, idx: i }, 'Feladat felvéve a projekt teendői közé.')} data-testid="voice-todo">Feladat a projektbe</button>)}
              </div>
              {d === 'elfogadva' && !v.project && <div className="tiny muted">Feladat akkor vehető fel, ha a játékhoz tartozik projekt.</div>}
            </div>;
          })}
          <div className="tiny muted">Belső javaslat, nem elfogadott fejlesztési terv. Az elfogadás csak rögzíti a döntésedet – az app semmit nem küld ki.</div>
        </div>}

        {l.topics.length > 0 && <div className="card stack small" style={{ gap: 8, minWidth: 0 }} data-testid="voice-topics">
          <b>Témák</b>
          {l.topics.map((t, i) => <div key={i} className="stack" style={{ gap: 2 }} data-testid="voice-topic">
            <div style={{ overflowWrap: 'anywhere' }}><b>{t.label}</b> <span className="tiny muted">({KIND[t.kind] ?? t.kind})</span></div>
            {t.perGame.map((p) => { const m = l.trend?.marks[trendKey(p.gameId, t.category, t.kind)]; return <div key={p.gameId} className="tiny" data-testid="voice-topic-game">
              {name(p.gameId)}: {p.mentions} / {p.n} értékelés említi ({p.n ? Math.round((p.mentions / p.n) * 100) : 0}%)
              {m && p.mentions > 0 && <span data-testid="voice-topic-trend" className={m.status === 'uj' ? 'b-warn' : 'muted'}> · {m.status === 'uj' ? 'új' : `visszatérő (előző: ${m.prevMentions} / ${m.prevN}${m.prevN ? `, ${Math.round(((m.prevMentions ?? 0) / m.prevN) * 100)}%` : ''})`}</span>}
            </div>; })}
            <Evidence ids={t.perGame.flatMap((p) => p.reviewIds.slice(0, 1))} l={l} />
          </div>)}
          {l.trend && l.trend.gone.length > 0 && <details className="tiny" data-testid="voice-gone"><summary>Az előző elemzésben szerepelt, most nem ({l.trend.gone.length})</summary>
            {l.trend.gone.map((g, i) => <div key={i} style={{ overflowWrap: 'anywhere' }}>{name(g.gameId)}: {g.label} ({KIND[g.kind] ?? g.kind}) – előző: {g.mentions} / {g.n}</div>)}
          </details>}
          {l.trend && <div className="tiny muted">Új / visszatérő: az előző elemzéshez ({new Intl.DateTimeFormat('hu-HU', { timeZone: 'Europe/Budapest', month: 'short', day: 'numeric' }).format(new Date(l.trend.prevAt))}) képest, témakör és fajta szerint. A minta mindkétszer korlátozott – a változás jelzés, nem bizonyíték.</div>}
        </div>}

        {(l.unmetNeeds.length > 0 || l.featureMatrix.length > 0) && <div className="card stack small" style={{ gap: 6, minWidth: 0 }} data-testid="voice-needs">
          {l.unmetNeeds.length > 0 && <><b>Kielégítetlen játékosigények</b>
            {l.unmetNeeds.map((u, i) => <div key={i}><div style={{ overflowWrap: 'anywhere' }}>{u.text} <span className="tiny muted">({u.reviewIds.length} értékelés)</span></div><Evidence ids={u.reviewIds} l={l} /></div>)}</>}
          {l.featureMatrix.length > 0 && <><b>Funkciók</b>
            {l.featureMatrix.map((f, i) => <div key={i} data-testid="voice-feature"><span style={{ overflowWrap: 'anywhere' }}>{f.feature}:</span>{' '}
              <span className="tiny">{f.perGame.map((p) => `${name(p.gameId)} – ${FV[p.value]}`).join(' · ')}</span></div>)}
            <div className="tiny muted">„Nem ismert”: az értékelésekből nem derül ki (a hallgatás nem bizonyítja a hiányt).</div></>}
        </div>}

        <details className="card small" data-testid="voice-coverage"><summary>Miből készült? (minta és korlátok)</summary>
          <div className="stack" style={{ gap: 3, marginTop: 6 }}>
            {l.sample.map((g) => <div key={g.gameId} className="tiny">
              <b>{g.name}</b>{g.own ? ' (saját)' : ''}: {g.n ? `${g.n} értékelés (${g.pos} ajánló, ${g.neg} nem ajánló), ${day(g.from)} – ${day(g.to)}` : 'nincs szöveges értékelés'}
              {Object.keys(g.langs).length > 0 && ` · nyelvek: ${Object.entries(g.langs).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([k, c]) => `${k} ${c}`).join(', ')}`}
              {g.freeShare !== null && ` · ingyen kapta: ${g.freeShare}%`}{g.note && ` · ${g.note}`}
            </div>)}
            <div className="tiny muted">Forrás: Steam nyilvános értékelés-API; játékonként legfeljebb 20 friss ajánló, 20 friss nem ajánló és 10 „hasznos” értékelés – ez minta, nem az összes játékos, és a pozitív/negatív arány itt szándékosan kiegyensúlyozott. A Meta Questhez nincs engedélyezett szöveges forrás, ezért abból nem készül elemzés. Egy értékelés több témában is szerepelhet, ezért az arányok összege lehet 100% fölött. Az említés nem bizonyított tény (pl. egy hibajelzés nincs igazolva).{l.droppedIds ? ` A chat ${l.droppedIds} olyan hivatkozást is adott, ami nem volt a mintában – ezeket az app kihagyta.` : ''}</div>
          </div>
        </details>
      </>}
    </>
  );
}
