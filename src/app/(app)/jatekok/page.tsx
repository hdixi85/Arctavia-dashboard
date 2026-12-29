import { TopBar } from '@/components/TopBar';
import { projectTabs, gameSubs, scoutSubs } from '@/components/HubTabs';
import { requirePageUser } from '@/lib/auth';
import { q, q1 } from '@/lib/db';
import { hasArea } from '@/lib/permissions';
import { gameRowWithoutMail, ACTIVE_SQL, IN_PROJECT_SQL, INCOMING_SQL, REJECTED_LIST_SQL, listGames, openMergeSuggestions, scoutWhere, WATCH_FILTERS, type ScoutFilter, type WatchFilter } from '@/lib/games';
import { GamesBoard } from './GamesBoard';
import { gameCards } from '@/lib/game-cards';
import { orderByProject, orderScout } from '@/lib/scout-order';
import { getProjSettings } from '@/lib/project-score-db';
import { cleanQuery, listSaved } from '@/lib/saved-filters';
import { FlowNote } from '@/components/FlowNote';
import { SavedFilters } from '@/components/SavedFilters';
import { devOutreachCounts } from '@/lib/dev-outreach';

export const dynamic = 'force-dynamic';

type SP = { p?: string; s?: string; v?: string; demo?: string; o?: string; q?: string; sort?: string; nezet?: string; dontes?: string; allapot?: string; honnan?: string };
const FILTERS = ['atment', 'elemzes', 'erdekel', 'nem_erdekel', 'nagy', 'osszes'] as const;
/** Játékadatbázis: minden játék egy adatlapon – pitch, felderítés, kézi és CSV – szűrhetően, pontszám szerint. */
export default async function Page({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  // „Új vizsgált játékok” (Dani 2026-12-17): levelezés nélküli, felderített Quest VR-játékok – külön nézet; a csapat döntése szerint szűrhető, a kizártak külön
  const scoutView = sp.nezet === 'uj';
  // Kereső → „Minket kerestek” (Dani 2026-12-29): levélben jött, még el nem döntött játékok
  const incoming = sp.nezet === 'bejovo';
  const who = sp.honnan === 'ok' || sp.honnan === 'mi' ? sp.honnan : undefined;
  const dontes = sp.dontes === 'kizart' ? 'kizart' : (FILTERS as readonly string[]).includes(sp.dontes ?? '') ? sp.dontes as ScoutFilter : sp.q?.trim() ? 'osszes' : 'atment';   // név szerinti keresés alapból mindenben keres, különben a még elemzés alatt lévő játék „nem lenne meg”
  const watch = (WATCH_FILTERS as string[]).includes(sp.allapot ?? '') ? sp.allapot as WatchFilter : undefined;
  const [games, merges, sources, user, counts, excluded] = await Promise.all([
    scoutView ? (dontes === 'kizart' ? Promise.resolve([]) : listGames({ scout: dontes, watch, stage: '', q: sp.q, sort: sp.sort, limit: 300 }))
      : listGames({ platform: sp.p, limit: 300, who: incoming ? undefined : who, stage: incoming ? 'bejovo' : sp.s === 'minden' ? '' : sp.s ?? 'aktiv',   // 2026-12-20: az üres érték kimaradt a címsorból – „Minden állapot” = s=minden
 demo: sp.demo === '1', origin: sp.o, q: sp.q, sort: sp.sort }),
    openMergeSuggestions(),
    q<{ key: string; label: string; active: boolean; last_run_at: string | null; last_result: string; permission_note: string; enabled_at: string | null; blocked_at: string | null }>(
      `SELECT key, label, active, last_run_at, last_result, permission_note, enabled_at, blocked_at FROM scout_sources ORDER BY active DESC, key`),
    requirePageUser(),
    q1<{ atment: number; elemzes: number; erdekel: number; nem_erdekel: number; nagy: number; kizart: number }>(`SELECT
        (SELECT count(*)::int FROM games g WHERE g.merged_into IS NULL AND g.deleted_at IS NULL AND ${scoutWhere('atment')}) AS atment,
        (SELECT count(*)::int FROM games g WHERE g.merged_into IS NULL AND g.deleted_at IS NULL AND ${scoutWhere('elemzes')}) AS elemzes,
        (SELECT count(*)::int FROM games g WHERE g.merged_into IS NULL AND g.deleted_at IS NULL AND ${scoutWhere('erdekel')}) AS erdekel,
        (SELECT count(*)::int FROM games g WHERE g.merged_into IS NULL AND g.deleted_at IS NULL AND ${scoutWhere('nem_erdekel')}) AS nem_erdekel,
        (SELECT count(*)::int FROM games g WHERE g.merged_into IS NULL AND g.deleted_at IS NULL AND ${scoutWhere('nagy')}) AS nagy,
        (SELECT count(*)::int FROM scout_excluded) AS kizart`),
    scoutView && dontes === 'kizart'
      ? q<{ source: string; ext_id: string; name: string; url: string; reason: string; detail: string; seen_at: string }>(`SELECT source, ext_id, name, url, reason, detail, seen_at FROM scout_excluded ORDER BY seen_at DESC, name LIMIT 200`)
      : Promise.resolve([]),
  ]);
  const mail = hasArea(user, 'levelek');
  const cards0 = await gameCards(games, hasArea(user, 'levelek'));   // levelet csak Admin / Csapattag lát
  // Kereső: alapból a legígéretesebbek elöl (várható Publisher Score); a kifejezetten kért rendezés (Projekt-pont, legújabb stb.) marad
  const cards = !scoutView ? cards0 : !sp.sort ? orderScout(cards0) : sp.sort === 'projekt' ? orderByProject(cards0) : cards0;
  const leadCounts = (await q1<{ aktiv: number; bejovo: number; tovabbvitt: number; elutasitott: number }>(`SELECT count(*) FILTER (WHERE ${IN_PROJECT_SQL})::int AS tovabbvitt,
      count(*) FILTER (WHERE ${ACTIVE_SQL})::int AS aktiv, count(*) FILTER (WHERE ${INCOMING_SQL})::int AS bejovo,
      count(*) FILTER (WHERE ${REJECTED_LIST_SQL})::int AS elutasitott FROM games g WHERE g.merged_into IS NULL AND g.deleted_at IS NULL AND g.origin <> 'versenytars'`))!;
  const projSettings = scoutView && user.role === 'admin' ? await getProjSettings() : null;
  // mentett szűrők (V1.8 2.): a mostani szűrő-paraméterek, személyenként
  const current = cleanQuery('jatekok', sp);
  const saved = await listSaved(user.id, 'jatekok');
  // proaktív fejlesztő-megkeresés: jóváhagyásra váró levelek száma (csak admin)
  const outreachWaiting = (scoutView || incoming) && user.role === 'admin' ? (await devOutreachCounts()).waiting : 0;
  return (
    <>
      <TopBar title={scoutView || incoming ? 'Kereső' : 'Játékok'} tabs={projectTabs(user, scoutView || incoming ? 'kereso' : 'jatekok')} subs={scoutView || incoming ? scoutSubs(user, incoming ? 'bejovo' : 'talalatok', { bejovo: leadCounts.bejovo, talalatok: counts?.atment, varo: outreachWaiting }) : gameSubs(user, sp.s === 'elutasitott' ? 'elutasitott' : 'osszes', { elutasitott: leadCounts.elutasitott })} />
      <FlowNote at={incoming ? 'bejovo' : scoutView ? 'kereso' : sp.s === 'elutasitott' ? 'elutasitott' : 'jatekok'} />
      <SavedFilters page="jatekok" base="/jatekok" current={current} items={saved} canSave={!!current && !saved.some((x) => x.query === current)} />
      <GamesBoard leadCounts={leadCounts} sp={sp} incoming={incoming} scoutView={scoutView} scoutFilter={dontes} scoutCounts={counts ?? { atment: 0, elemzes: 0, erdekel: 0, nem_erdekel: 0, nagy: 0, kizart: 0 }} excluded={JSON.parse(JSON.stringify(excluded))} isAdmin={user.role === 'admin'} canDecide={(user.role === 'admin' || user.role === 'csapattag')} games={JSON.parse(JSON.stringify(mail ? games : games.map(gameRowWithoutMail)))} cards={JSON.parse(JSON.stringify(cards))} merges={mail ? merges : []} sources={JSON.parse(JSON.stringify(mail ? sources : sources.map((s) => ({ ...s, permission_note: '' }))))} projSettings={projSettings} />
    </>
  );
}
