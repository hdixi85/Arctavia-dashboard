'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/components/api';
import type { MPoint, ReleaseRow } from '@/lib/release-tracking';
import type { FCheck } from '@/lib/forecast-error';
import { VERDICT_LABEL } from '@/lib/release-util';

/**
 * Megjelenés utáni mérés (V1.8 7. és 15.) – egy játék +7 / +30 / +90 / +365. napja.
 * Az értékelésszám nyilvános adat; az eladás, a kívánságlista és az előrejelzés BIZALMAS – csak admin kapja meg (a szerver nem is küldi másnak).
 */
const nf = new Intl.NumberFormat('hu-HU', { maximumFractionDigits: 1 });
const n = (x: number) => nf.format(x);
const PRESCREEN: Record<string, string> = { atment: 'átment', nem_ment_at: 'nem ment át', adat_kell: 'adat kellett még' };

function steamText(p: MPoint) {
  if (!p.steam) return null;
  return `Steam: ${n(p.steam.total)} értékelés${p.steam.pct !== null ? `, ${n(p.steam.pct)}% pozitív` : ''}`;
}
function questText(p: MPoint) {
  if (!p.quest) return null;
  return `Meta Quest: ${p.quest.rating !== null ? `${n(p.quest.rating)}★` : '–'}${p.quest.count !== null ? ` · ${n(p.quest.count)} értékelés` : ''}`;
}

const pctTxt = (x: number) => `${nf.format(Math.round(x * 1000) / 10)}%`;
/** Egy ellenőrzési pont: becslés (az első év erre a napra eső része) vs. tény. */
function checkText(c: FCheck, unit: string) {
  const when = c.offset === 365 ? 'az első év' : `az első év ${pctTxt(c.share ?? 0)}-a a saját eladási görbe szerint`;
  if (!c.expected) return <span className="muted">nincs saját 12 havi eladási görbe – a +{c.offset}. napnál nem mérhető</span>;
  return <>várt {n(c.expected.pesszimista)} – {n(c.expected.alap)} – {n(c.expected.optimista)} {unit} <span className="muted">({when})</span>
    {' · '}{c.actual !== null ? <>tény <b>{n(c.actual)}</b> → <b>{VERDICT_LABEL[c.verdict!]}</b></> : <span className="muted">nincs tény ehhez a naphoz (még nem tartunk itt, vagy nem készült adat a nap körül)</span>}</>;
}

export function ReleaseTracking({ r, admin, title = true }: { r: ReleaseRow; admin: boolean; title?: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const recount = async () => {
    setBusy(true); setMsg('');
    const res = await api<{ status?: string; note?: string; error?: string }>(`/api/games/${r.id}/release`, 'POST', {});
    setBusy(false);
    setMsg(res.ok ? res.data?.note ?? 'Kész.' : res.data?.error ?? 'Nem sikerült.');
    if (res.ok) router.refresh();
  };
  const a = r.admin;
  const pr = a?.prediction ?? null;
  return (
    <>
      {title && <div className="sec">Megjelenés után</div>}
      <div className="card stack small" style={{ gap: 6, minWidth: 0 }} data-testid="release-tracking">
        <div className="tiny muted">
          Megjelent: <b>{r.releaseOn}</b> ({r.releaseFrom === 'bolt' ? 'a bolt szerint' : 'az első Steam-eladás napja – a bolt nem adott pontos napot'}).
          Csak valódi adat: napi bolti pillanatkép a mérési pont körül{r.own && r.hasSteam ? ', vagy a Steam értékelés-listájából visszaszámolva' : ''}; becsült közbülső értéket nem számolunk.
        </div>
        {r.points.map((p) => {
          const parts = [steamText(p), questText(p)].filter(Boolean);
          return (
            <div key={p.offset} className="stack" style={{ gap: 2, borderTop: '1px solid var(--line)', paddingTop: 4, minWidth: 0 }} data-testid={`release-p${p.offset}`}>
              <div><b>+{p.offset}. nap</b> <span className="tiny muted">({p.day})</span></div>
              {!p.reached && <div className="tiny muted">Még nem tartunk itt.</div>}
              {p.reached && !parts.length && <div className="tiny muted">Nincs adat ehhez a naphoz (nem készült pillanatkép a mérési pont körül).</div>}
              {parts.length > 0 && <div style={{ overflowWrap: 'anywhere' }}>{parts.join(' · ')}</div>}
              {p.steam && <div className="tiny muted">{p.steam.source === 'pillanatkep' ? `bolti pillanatkép: ${p.steam.on}` : 'visszaszámolva a Steam értékelés-listájából'}</div>}
              {admin && p.reached && p.sales !== undefined && (
                <div className="tiny" data-testid={`release-sales-${p.offset}`}>
                  {p.sales ? <>Eladás eddig: <b>{n(p.sales.units)} db</b> · nettó {n(p.sales.netUsd)} USD{p.ratio !== null && p.ratio !== undefined ? ` · ${n(p.ratio)} db / értékelés` : ''}</> : <span className="muted">Eladás: a Steam-letöltés ezt a napot még nem fedi le.</span>}
                </div>
              )}
            </div>
          );
        })}
        {r.history && (
          <div className="tiny muted" data-testid="release-history" style={{ overflowWrap: 'anywhere' }}>
            Visszaszámolás ({r.history.countedAt.slice(0, 10)}): {r.history.status === 'kesz' ? `${n(r.history.counted ?? 0)} értékelést néztem végig${r.history.summaryTotal !== null ? ` (a Steam összesítője akkor: ${n(r.history.summaryTotal)})` : ''}. ` : ''}{r.history.note}
          </div>
        )}
        {admin && a && (
          <div className="stack" style={{ gap: 4, borderTop: '1px solid var(--line)', paddingTop: 4 }} data-testid="release-admin">
            <div className="tiny muted">Bizalmas – csak admin látja.</div>
            {a.salesNote && <div className="tiny muted">{a.salesNote}</div>}
            {a.wishlistAtRelease !== null && <div className="tiny">Kívánságlista a megjelenéskor: <b>{n(a.wishlistAtRelease)}</b> (a Steam napi adataiból)</div>}
            {pr ? (
              <div className="stack" style={{ gap: 2 }} data-testid="release-prediction">
                <div>Megjelenés előtti Publisher Score ({pr.scoredAt.slice(0, 10)}): <b>{pr.score}</b> · előszűrés: {PRESCREEN[pr.prescreen] ?? pr.prescreen}</div>
                {pr.estimate && <div className="tiny">Becsült eladás akkor: {n(pr.estimate.units.pesszimista)} – {n(pr.estimate.units.alap)} – {n(pr.estimate.units.optimista)} db (pesszimista – alap – optimista)</div>}
                {pr.verdict && <div data-testid="release-verdict">Tény a +365. napon: <b>{VERDICT_LABEL[pr.verdict]}</b></div>}
                {pr.verdictNote && <div className="tiny muted">{pr.verdictNote}</div>}
                {pr.reviewEstimate && <div className="tiny">Becsült értékelésszám akkor ({pr.reviewStore === 'quest' ? 'Meta Quest' : 'Steam'}): {n(pr.reviewEstimate.pesszimista)} – {n(pr.reviewEstimate.alap)} – {n(pr.reviewEstimate.optimista)} <span className="muted">(a hasonló játékok értékelésszámának alsó negyede – mediánja – felső negyede)</span></div>}
                {pr.checks.length > 0 && (
                  <div className="stack" style={{ gap: 2, minWidth: 0 }} data-testid="release-checks">
                    <div className="tiny muted">Becslés vs. tény (a becslés az első évre szól):</div>
                    {pr.checks.map((c) => (
                      <div key={c.measure + c.offset} className="tiny" style={{ overflowWrap: 'anywhere' }} data-testid={`release-check-${c.measure}-${c.offset}`}>
                        <b>+{c.offset}. nap</b> · {c.measure === 'eladas' ? 'eladás' : 'értékelés'}: {checkText(c, c.measure === 'eladas' ? 'db' : 'értékelés')}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : <div className="tiny muted">Nincs megjelenés előtt készült Publisher Score ehhez a játékhoz.</div>}
            {r.own && r.hasSteam && <div className="row" style={{ gap: 6 }}><button className="btn ghost small" disabled={busy} onClick={recount} data-testid="release-recount">{busy ? 'Számolom…' : 'Visszaszámolás most'}</button></div>}
            {msg && <div className="tiny" role="status">{msg}</div>}
          </div>
        )}
        {!title && <Link className="lnk tiny" href={`/jatekok/${r.id}`}>Adatlap →</Link>}
      </div>
    </>
  );
}
