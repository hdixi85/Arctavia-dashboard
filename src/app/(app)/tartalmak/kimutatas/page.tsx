import Link from 'next/link';
import { TopBar } from '@/components/TopBar';
import { marketingTabs } from '@/components/HubTabs';
import { requirePageUser } from '@/lib/auth';
import { contentAnalytics } from '@/lib/content/analytics';
import { PLATFORM_LABEL, metricLabel } from '@/lib/content/shared';
import { canSendMail, hasArea } from '@/lib/permissions';

export const dynamic = 'force-dynamic';

const nf = new Intl.NumberFormat('hu-HU');
const n = (x: number | null | undefined) => (x === null || x === undefined ? '—' : nf.format(x));
const md = (d: string) => `${Number(d.slice(5, 7))}. ${Number(d.slice(8, 10))}.`;
const day = (s: string | null) => (s ? new Intl.DateTimeFormat('hu-HU', { timeZone: 'Europe/Budapest', year: 'numeric', month: 'short', day: 'numeric' }).format(new Date(s)) : '—');

/** Tartalmak kimutatás (leírás 14.): platformonként, hetente, játékonként, legjobb posztok – csak mért számokból. */
export default async function Page() {
  const u = await requirePageUser();
  const a = await contentAnalytics();
  const maxWeek = Math.max(1, ...a.weeks.map((w) => w.views ?? 0));
  return (
    <>
      <TopBar title="Tartalmak – kimutatás" tabs={marketingTabs('kimutatas', hasArea(u, 'kreatorok'), canSendMail(u))} />
      <div className="stack" data-testid="content-stats">
        <div className="row" style={{ gap: 6 }}>
          <Link href="/tartalmak" className="chip2" data-testid="content-view-list">Lista</Link>
          <span className="chip2 on" data-testid="content-view-stats">📊 Kimutatás</span>
          {canSendMail(u) && <Link href="/tartalmak/social" className="chip2">💬 Social Inbox</Link>}
        </div>
        <div className="tiny muted">Minden szám a mentett mérésekből (a platform hivatalos adata vagy kézi beírás). Amit nem mértünk, az „—”, nem nulla; becslés nincs.</div>

        <div className="card small" data-testid="cs-totals">
          <b>{n(a.totals.posts)}</b> tartalom · ebből <b>{n(a.totals.measured)}</b> mért · összes nézés (a legutóbbi mérések összege): <b>{n(a.totals.views)}</b>
        </div>

        {a.totals.posts === 0 ? <div className="card small muted" data-testid="cs-empty">Még nincs felvett tartalom – a Lista nézetben vehetsz fel.</div> : <>
          <section className="card stack" style={{ gap: 6 }} data-testid="cs-platforms">
            <b>Platformonként</b>
            <div style={{ overflowX: 'auto' }}>
              <table className="log">
                <thead><tr><th>Platform</th><th>Tartalom</th><th>Mért</th><th>Nézés</th><th>Lájk / reakció</th><th>Komment</th><th title="A megjelenés utáni 7. napi mérés mediánja (csak ahol volt ilyen mérés)">Medián 7 nap</th></tr></thead>
                <tbody>{a.platforms.map((p) => (
                  <tr key={p.platform} data-testid="cs-platform-row">
                    <td>{PLATFORM_LABEL[p.platform]}</td><td>{n(p.posts)}</td><td>{n(p.measured)}</td><td>{n(p.views)}</td><td>{n(p.likes)}</td><td>{n(p.comments)}</td>
                    <td>{p.median7 === null ? '—' : `${n(p.median7)} (${p.median7n} poszt)`}</td>
                  </tr>))}
                </tbody>
              </table>
            </div>
            {a.platforms.filter((p) => p.best).map((p) => (
              <div key={p.platform} className="tiny" data-testid="cs-best">Legnézettebb – {PLATFORM_LABEL[p.platform]}: <a className="lnk" href={p.best!.url} target="_blank" rel="noopener noreferrer">{p.best!.title || p.best!.url}</a> ({n(p.best!.views)} {metricLabel(p.platform, 'views').toLowerCase()})</div>
            ))}
          </section>

          <section className="card stack" style={{ gap: 6 }} data-testid="cs-weeks">
            <b>Heti nézésnövekedés (utolsó {a.weeks.length} hét)</b>
            <div className="tiny muted">A hét végi utolsó mérés mínusz a hét előtti utolsó mérés, posztonként összeadva. A héten megjelent poszt 0-ról indul. Ha egy posztnak a hét előtt nem volt mérése, a heti növekménye nem ismert – kimarad, és jelezzük.</div>
            {a.weeks.map((w) => (
              <div key={w.start} className="row" style={{ gap: 6, alignItems: 'center' }} data-testid="cs-week">
                <span className="tiny" style={{ width: 96, flex: 'none' }}>{md(w.start)}–{md(w.end)}</span>
                <span style={{ flex: 1, minWidth: 0 }}><span style={{ display: 'block', height: 10, borderRadius: 4, background: 'var(--accent, #4c6ef5)', width: `${w.views ? Math.max(2, Math.round((w.views / maxWeek) * 100)) : 0}%` }} /></span>
                <span className="tiny" style={{ width: 150, flex: 'none', textAlign: 'right' }}>{w.views === null ? 'nincs adat' : `+${n(w.views)}`}{w.published ? ` · ${w.published} új` : ''}{w.unknown ? ` · ${w.unknown} részleges` : ''}</span>
              </div>
            ))}
          </section>

          <section className="card stack" style={{ gap: 6 }} data-testid="cs-top">
            <b>Legnézettebb tartalmak</b>
            {a.top.length === 0 ? <div className="tiny muted">Még nincs nézésszám egyik tartalomnál sem.</div> : a.top.map((t, i) => (
              <div key={t.id} className="tiny" data-testid="cs-top-row">{i + 1}. <a className="lnk" href={t.url} target="_blank" rel="noopener noreferrer">{t.title || t.url}</a> · {PLATFORM_LABEL[t.platform]}{t.game ? ` · ${t.game}` : ''} · {day(t.publishedAt)} · <b>{n(t.views)}</b>{t.views7 !== null ? ` (7. nap: ${n(t.views7)})` : ''}</div>
            ))}
          </section>

          <section className="card stack" style={{ gap: 6 }} data-testid="cs-games">
            <b>Játékonként</b>
            {a.games.map((g) => (
              <div key={g.gameId ?? 'none'} className="tiny" data-testid="cs-game-row">
                {g.gameId ? <Link className="lnk" href={`/tartalmak?game=${g.gameId}`}>{g.game}</Link> : <span className="muted">{g.game}</span>} · {n(g.posts)} tartalom ({n(g.measured)} mért) · nézés: <b>{n(g.views)}</b>
              </div>
            ))}
          </section>
        </>}
      </div>
    </>
  );
}
