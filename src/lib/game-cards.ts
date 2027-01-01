import { releaseState, type ReleaseState } from './release-state';
import { PROJ_TITLE, type ScoutRank } from './scout-order';
import { q } from './db';
import { storeTrailer, threadMedia, videoFromUrl, videoKey, type FeaturedVideo } from './featured';
import { withVimeo } from './vimeo';
import { psBriefsForGames, type GamePsBrief } from './publisher-score';
import { scoutScreen, type ScoutScreen } from './scout-filter';
import { expectedScore, needsProof, PROOF_TEXT, shownScore, stageText, type StageBrief } from './ps-subs';
import { BALL_LABEL, STAGE_LABEL } from './games/util';
import { budapestDay, fmtDate } from './time';
import { metaStatusLine, type MetaCheck } from './market/meta-page';
import { maskKeys } from './keys';
import { steamTrailerFor } from './market/sources';
import type { GameListItem } from './games';
import type { StoreCheck } from './inbox';
import { gameInfo } from './publisher-info';
import type { GameInfo } from './publisher-info-util';
import { leadsForGames, type GameLead, LEAD_LABEL } from './project-leads';
import { DEFAULT_PROJ, projectScore, type ProjInput, type ProjScore, type ProjSettings } from './project-score';
import { getProjSettings } from './project-score-db';
import { studioChecksOf } from './studio-check';
import { studioLimit } from './studio-size';
import { studioView, type StudioSize, type StudioView } from './studio-size-util';
import { SCOUT_SENT_SQL } from './games';
import { publisherLine, type PubCheck } from './release-watch-util';
import { devOutreachByGame } from './dev-outreach';
import { suggestedGames } from './qa-auto';
import { leadChoicesFor, type LeadState } from './lead-choice';
import { NEEDS_KIND_SQL } from './sent-kinds';
import { statusForThreads } from './thread-status';
import { decisionHistory, devLine, type DecisionHistory, type DevType, type ScoutFact, type ScoutPoints, type ScoutProfile } from './scout-vr';

/**
 * Játékok fül (Dani 2026-12-17): minden játék kártya, mint a Ma oldal kiemelt lehetőségei – videó (bolti trailer: Steam vagy Meta, ill. a levélben
 * linkelt YouTube / Vimeo), alatta „Mit tudunk róla”: összefoglaló, hány levélváltás volt, hol tartunk, és menjünk-e tovább.
 * A levelezésből származó rész (összefoglaló, levélszám, levelek) csak Admin / Csapattag kártyáján van („Leveleket csak Admin és Csapattag lát”).
 */
export type Verdict = { tone: 'ok' | 'warn' | 'bad' | 'muted'; text: string };
export type Decision = 'kell' | 'nem_kell' | 'tovabbi_adat';
export type GameTrailer = { store: 'steam' | 'quest' | 'sidequest'; hls: string | null; mp4: string | null; webm: string | null; poster: string | null; page: string };
export type GameCard = {
  /** megjelenés platformonként, hol találtuk, bolti értékelés, kiadó (Dani 2027-01-01) */ info: GameInfo | null;
  id: string; name: string; meta: string; origin: string; /** minket kerestek / mi kerestük (és hol találtuk) / kézi, CSV (Dani 2026-12-29) */ came: string; stageLabel: string; ballLabel: string | null; nextStep: string; hasDemo: boolean;
  steam: string | null;
  score: number | null; scoreOf: number; noImage?: string; scoreTitle?: string; prescreen: 'atment' | 'nem_ment_at' | 'adat_kell' | null; trust: number | null; stage: StageBrief | null; decision: Decision | null;
  image: string | null; videos: FeaturedVideo[]; mainStore: 'steam' | 'quest' | null;
  verdict: Verdict;
  /** felderített VR-játék (levelezés nélkül, Dani 2026-12-17): potenciál, ki fejleszti (forrással), döntés, levélterv */
  scout: ScoutCard | null;
  /** csak Admin / Csapattag (különben null) */
  mail: { summary: string | null; /** a kibontható rész – ugyanaz, mint a levélkártyákon */ more: string | null; prepared: string | null; waitingFor: string | null; messages: number; inbound: number; outbound: number; threads: number; lastAt: string | null } | null;
  /** QA 2. rész: build / kulcs érkezett levélben, és nincs nyitott tesztfeladat – csak Admin / Csapattag kártyáján */
  qaSuggested?: boolean;
  /** húzás (Dani 2026-12-28): melyik levelezésről döntünk, és van-e már döntés – csak Admin / Csapattag kártyáján; null: nincs pontozott levelezése, vagy már „Kell” / „Nem kell” */
  lead?: { threadId: string; choice: LeadState | null } | null;
  /** elutasított játék: kiment-e a levél – nem: még visszavonható úgy, hogy a fejlesztő nem tud róla (Dani 2026-12-29) */
  letter?: 'nem' | 'igen' | 'nem_tudni' | null;
};

export type ScoutCard = {
  /** „szerzett / 60” (a hiányzó részpont 0); null = még nincs pont */
  points: ScoutPoints | null; /** az első szűrés eredménye szövegesen (scout-filter.ts) */ screen: ScoutScreen;
  /** a szűrőn átment játék sorrendje és fő száma (várható Publisher Score; known: a most megszerezhető pontok hány százalékáról van adat); null = még nem ment át */ rank: ScoutRank | null; potentialText: string;
  devType: DevType; devName: string; devLine: string; publisher: string;
  typeEvidence: ScoutFact | null; website: ScoutFact | null; prevGames: ScoutFact[]; publishers: ScoutFact[]; facts: ScoutFact[];
  contact: { email: string | null; url: string } | null; researched: boolean;
  /** forrás-linkek: Meta Quest / SideQuest / Steam (egy játék = egy kártya, több forrás) + az adatforrás feltüntetése */
  sources: { label: string; url: string }[]; dataCredit: { label: string; url: string } | null; release: string; metaLine: string; noVideo: boolean;
  /** projektkereső: Quest-változat nem említve (pl. csak PC-s VR) – a platform(ok) a szövegből, különben null */
  noQuest: string | null;
  /** megjelent / Early Access figyelés (Dani 2026-12-20): a kártya címkéje, ill. null */
  watch: { label: string; earlyAccess: boolean; releaseOn: string | null } | null;
  /** kiadó-ellenőrzés: az app jelzése (a Steam kiadó-keresőjéből, forrás-linkkel) és a Claude forrással ellenőrzött megállapítása */
  pubCheck: { text: string; warn: boolean; url: string } | null;
  pubClaude: { kind: string; text: string; url: string; quote: string } | null;
  decision: 'erdekel' | 'nem_erdekel' | null; decidedAt: string | null; history: DecisionHistory[];
  /** Projekt-pont (100; Dani 2026-12-17: külön pontozás a projektkeresőhöz) – a kártya fő pontja; a Publisher Score felderítési pontja (x / 60) mellette marad */
  project: ProjScore;
  /** a kép sarkában: Megjelent / Early Access / Hamarosan, boltonként ha eltér (Dani 2026-12-25) */
  state: ReleaseState;
  /** a játékot azonosító YouTube-videók / Reddit- és TikTok-találatok (projektkereső) */
  leads: (GameLead & { label: string; unverified: boolean })[];
  /** proaktív fejlesztő-megkeresés (2026-12-20): a legutóbbi megkeresés állapota (csak admin látja a gombot) */
  outreach: { status: string; label: string; at: string | null; autoAt: string | null } | null;
  /** a stúdió becsült mérete (2026-12-28) – csak Admin / Csapattag; big: külön lista, levél magától nem megy */
  studio: StudioView | null;
};

/**
 * „Menjünk tovább?” – csak a Publisher Score-ból és az emberi döntésből (nem kitalált szöveg). Az emberi döntés mindig előbbre való.
 * A lépések (Dani 2026-12-16; 12-17: 45): első szűrés 45, nem VR-játéknál 50 (QA előtt), félúti ellenőrzés 60 (beküldött QA után), végső kapu 80.
 */
const GROUP: Record<string, string> = { pc: 'PC', vr: 'VR / Quest', mobil: 'Mobil', egyeb: 'Egyéb platform' };

export function goFurther(ps: { prescreen: 'atment' | 'nem_ment_at' | 'adat_kell'; stage: StageBrief | null } | null, decision: Decision | null): Verdict {
  if (decision === 'kell') return { tone: 'ok', text: 'Igen – „Kell” döntés született.' };
  if (decision === 'nem_kell') return { tone: 'bad', text: 'Nem – „Nem kell” döntés született.' };
  if (decision === 'tovabbi_adat') return { tone: 'warn', text: 'Még nem – további adatot kértünk.' };
  if (!ps) return { tone: 'muted', text: 'Még nincs Publisher Score – nem dönthető el.' };
  const st = ps.stage;
  if (ps.prescreen === 'nem_ment_at') return { tone: 'bad', text: `Javaslat: nem – nem érte el a küszöböt${st ? ` (${stageText(st)})` : ''}.` };
  if (ps.prescreen === 'adat_kell' && needsProof(st)) return { tone: 'warn', text: `Még nem dönthető el (${stageText(st)}). ${PROOF_TEXT}` };
  if (ps.prescreen === 'adat_kell') return { tone: 'warn', text: `Még nem dönthető el – több adat kell${st ? ` (${stageText(st)})` : ''}.` };
  if (!st || st.stage === 3) return { tone: 'ok', text: 'Javaslat: igen – a végső kapun átment, a döntés a tiéd („Kell” / „Nem kell”).' };
  if (st.stage === 2) return { tone: 'ok', text: `Javaslat: igen, tovább – a végső kapuhoz még adat kell (${stageText(st)}).` };
  return { tone: 'ok', text: `Javaslat: igen, tovább – a félúti ellenőrzéshez teszt kell (${stageText(st)}).` };
}

type ThreadRow = { id: string; game_id: string; store_check: StoreCheck | null; links: { label: string; url: string }[] | null; recap: { text?: string } | null;
  last_message_at: string | null; brief: { summary?: string; waitingFor?: string } | null; n_in: number; n_out: number };

/** Kártyák a listGames sorrendjében. mailView = a felhasználó láthat-e levelet (Admin / Csapattag). */
export async function gameCards(games: GameListItem[], mailView: boolean): Promise<GameCard[]> {
  const ids = games.map((g) => g.id);
  if (!ids.length) return [];
  const [threads, briefs, decisions, extra] = await Promise.all([
    q<ThreadRow>(`SELECT t.id, t.game_id, t.store_check, t.links, t.recap, t.last_message_at,
        (SELECT b.data FROM briefing_items b WHERE b.thread_id = t.id ORDER BY b.created_at DESC LIMIT 1) AS brief,
        (SELECT count(*) FROM mail_messages m WHERE m.thread_id = t.id AND m.direction = 'in')::int AS n_in,
        (SELECT count(*) FROM mail_messages m WHERE m.thread_id = t.id AND m.direction = 'out')::int AS n_out
       FROM mail_threads t WHERE t.game_id = ANY($1) AND t.hidden_at IS NULL ORDER BY t.last_message_at DESC NULLS LAST`, [ids]),
    psBriefsForGames(ids),
    q<{ game_id: string; decision: Decision }>(`SELECT DISTINCT ON (t.game_id) t.game_id, d.decision FROM publisher_decisions d JOIN mail_threads t ON t.id = d.thread_id
       WHERE t.game_id = ANY($1) AND t.hidden_at IS NULL ORDER BY t.game_id, d.created_at DESC`, [ids]),
    q<{ id: string; trailer: GameTrailer | null; trailer_links: string[] | null; store_links: { kind: string; url: string }[] | null }>(`SELECT g.id, g.trailer,
        (SELECT array_agg(l.url ORDER BY l.created_at) FROM game_links l WHERE l.game_id = g.id AND l.kind = 'trailer') AS trailer_links,
        (SELECT json_agg(json_build_object('kind', l.kind, 'url', l.url) ORDER BY l.created_at) FROM game_links l WHERE l.game_id = g.id AND l.kind IN ('steam', 'quest', 'store')) AS store_links
       FROM games g WHERE g.id = ANY($1)`, [ids]),
  ]);
  const hist = await decisionHistory(games.filter((g) => g.scout_decision || g.store_check).map((g) => g.id));
  // projektkereső: a felderített (levelezés nélküli) játékok Projekt-pontjához a videók / találatok, a legutóbbi felderítési Publisher Score szempontjai és a beállítás
  // a megkeresett, de még nem válaszoló fejlesztő játéka is a Kereső kártyája: ott csak a mi levelünk van
  const sentOnly = new Set((await q<{ id: string }>(`SELECT g.id FROM games g WHERE g.id = ANY($1) AND ${SCOUT_SENT_SQL}`, [ids])).map((r) => r.id));
  const scoutIds = games.filter((g) => !(g.threads > 0) || sentOnly.has(g.id)).map((g) => g.id);
  const limitUsd = await studioLimit();
  const infos = await gameInfo(games.map((g) => g.id), { full: mailView });
  const checks = mailView ? await studioChecksOf(games.map((g) => (g.studio_size as StudioSize | null)?.key)) : new Map();
  const [leads, psDims, projSettings] = await Promise.all([leadsForGames(scoutIds),
    scoutIds.length ? q<{ game_id: string; dims: Record<string, { rating?: number | null } | undefined> | null }>(`SELECT DISTINCT ON (game_id) game_id, dims FROM publisher_scores
      WHERE thread_id IS NULL AND game_id = ANY($1) ORDER BY game_id, created_at DESC`, [scoutIds]) : Promise.resolve([]),
    getProjSettings()]);
  const dimsOf = new Map(psDims.map((r) => [r.game_id, r.dims ?? {}]));
  const devOut = await devOutreachByGame(scoutIds);
  const qaSugg = mailView ? await suggestedGames(ids) : new Set<string>();
  const [status, choices] = mailView ? await Promise.all([statusForThreads(threads.map((t) => t.id)), leadChoicesFor(threads.map((t) => t.id))]) : [new Map(), new Map()] as [Awaited<ReturnType<typeof statusForThreads>>, Map<string, LeadState>];
  const rejected = games.filter((g) => g.rejected).map((g) => g.id);
  const letters = new Map(mailView && rejected.length ? (await q<{ game_id: string; sent: boolean; unknown: boolean; at: string | null }>(`SELECT t.game_id, bool_or(${REJECT_MAIL}) AS sent, bool_or(${NEEDS_KIND_SQL}) AS unknown,
      max(m.sent_at) FILTER (WHERE ${REJECT_MAIL}) AS at FROM mail_messages m JOIN mail_threads t ON t.id = m.thread_id WHERE t.game_id = ANY($1) AND t.hidden_at IS NULL AND m.direction = 'out' GROUP BY t.game_id`, [rejected])).map((r) => [r.game_id, r] as const) : []);
  const byGame = new Map<string, ThreadRow[]>();
  for (const t of threads) byGame.set(t.game_id, [...(byGame.get(t.game_id) ?? []), t]);
  const dec = new Map(decisions.map((d) => [d.game_id, d.decision]));
  const ex = new Map(extra.map((e) => [e.id, e]));
  return withVimeo(games.map((g) => {
    const ts = byGame.get(g.id) ?? [];
    const ps = briefs.get(g.id) ?? null;
    // a legjobb pontú levelezés elöl (annak a videója indul), utána a többi a legutóbbi szerint
    const ordered = ps ? [...ts.filter((t) => t.id === ps.threadId), ...ts.filter((t) => t.id !== ps.threadId)] : ts;
    // a játék saját bolti adata (felderített játék: Steam / vrdb.app) a levelezések után – kép és trailer akkor is, ha nincs levelezés
    const media = [...ordered.map((t) => threadMedia(t.store_check, t.links)), ...(g.store_check ? [threadMedia(g.store_check, [])] : [])];
    const e = ex.get(g.id);
    const own = storeTrailer(e?.trailer);
    const linkVids = (e?.trailer_links ?? []).map((u) => videoFromUrl(u)).filter((v): v is FeaturedVideo => !!v);
    const seen = new Set<string>();
    const videos = [...media.flatMap((m) => m.videos), ...(own ? [own] : []), ...linkVids]
      .filter((v) => (seen.has(videoKey(v)) ? false : (seen.add(videoKey(v)), true))).slice(0, 5);
    const first = videos[0];
    const image = media.find((m) => m.image)?.image ?? g.header_image ?? (first?.kind === 'store' ? first.poster : null) ?? null;
    const decision = dec.get(g.id) ?? null;
    const main = media.find((m) => m.main)?.main ?? (own ? (e!.trailer!.store === 'steam' ? 'steam' as const : 'quest' as const) : null);
    const latest = ts[0];
    const scoutBase = scoutCard(g, sentOnly.has(g.id) ? 0 : ts.length, ps, e?.store_links ?? [], videos.length === 0, hist.get(g.id) ?? [], leads.get(g.id) ?? [], dimsOf.get(g.id) ?? {}, projSettings);
    const out = devOut.get(g.id);
    const scout = scoutBase ? { ...scoutBase, outreach: out ? { ...out, at: out.at ? fmtDate(out.at) : null, autoAt: out.autoAt ? fmtDate(out.autoAt) : null } : null,
      studio: mailView ? studioView(g.studio_size as StudioSize | null, limitUsd, checks.get((g.studio_size as StudioSize | null)?.key ?? '') ?? null, g.scout_decision === 'erdekel', g.scout_decision !== 'nem_erdekel' && !sentOnly.has(g.id)) : null } : null;
    // ugyanaz az összefoglaló, mint a levélkártyákon: a legutóbbi levelezésé, amelyikről a Claude már írt
    const brief = ts.map((t) => status.get(t.id)).find((x) => x?.written) ?? null;
    const prepared = ts.map((t) => status.get(t.id)?.prepared).find((x) => !!x) ?? null;
    const chosen = ts.find((t) => choices.has(t.id));
    const rej = !scout && g.rejected && (!chosen || choices.get(chosen.id)!.choice === 'tovabb') ? letters.get(g.id) ?? { sent: false, unknown: false, at: null } : null;
    const live = chosen ? choices.get(chosen.id)! : null;
    const letter = !g.rejected || scout ? null : live?.choice === 'elutasit' ? (live.status === 'elkuldve' ? 'igen' as const : 'nem' as const) : rej!.sent ? 'igen' as const : rej!.unknown ? 'nem_tudni' as const : 'nem' as const;
    const leadThread = chosen?.id ?? (rej ? ps?.threadId ?? ts[0]?.id ?? null : !scout && ps?.threadId && decision !== 'kell' && decision !== 'nem_kell' ? ps.threadId : null);
    return {
      id: g.id, name: g.name, info: infos.get(g.id) ?? null,
      meta: [g.platforms.join(', ') || (GROUP[g.platform_group] ?? g.platform_group), g.genre, g.developer].filter(Boolean).join(' · '),
      origin: g.origin, came: g.found ? `Mi kerestük${(scout?.sources ?? foundAt(e?.store_links ?? [])).length ? `: ${(scout?.sources ?? foundAt(e?.store_links ?? [])).map((x) => x.label).join(', ')}` : ''}` : CAME[g.origin] ?? g.origin, stageLabel: STAGE_LABEL[g.stage] ?? g.stage,
      ballLabel: g.ball && g.ball in BALL_LABEL ? BALL_LABEL[g.ball as keyof typeof BALL_LABEL] : null,
      nextStep: g.next_step, hasDemo: g.has_demo,
      steam: g.steam_reviews !== null ? `${g.steam_reviews} értékelés${g.steam_pct ? `, ${Number(g.steam_pct)}%` : ''}` : null,
      // talált játéknál a kép sarkában: a szűrőn átment játéknál a várható Publisher Score (ez adja a sorrendet is), amíg nem ment át, a Projekt-pont
      score: scout && !scout.rank ? scout.project.total : ps ? shownScore(ps.scoreMin, ps.scoreMax) : null, scoreOf: 100, noImage: scout ? 'nincs kép' : undefined,
      scoreTitle: scout && !scout.rank ? PROJ_TITLE : undefined, prescreen: ps?.prescreen ?? null, trust: ps?.trust ?? null, stage: ps?.stage ?? null, decision,
      image, videos, mainStore: main,
      verdict: goFurther(ps ? { prescreen: ps.prescreen, stage: ps.stage } : null, decision),
      scout,
      mail: mailView && ts.length ? {
        summary: brief?.text ?? null, more: brief?.more ?? null, prepared,
        waitingFor: (latest?.brief?.waitingFor ?? '').trim() || null,
        messages: ts.reduce((n, t) => n + t.n_in + t.n_out, 0), inbound: ts.reduce((n, t) => n + t.n_in, 0), outbound: ts.reduce((n, t) => n + t.n_out, 0),
        threads: ts.length, lastAt: latest?.last_message_at ? fmtDate(latest.last_message_at) : null,
      } : null,
      qaSuggested: qaSugg.has(g.id),
      letter: mailView ? letter : null,
      // húzás nélkül elutasított játék is visszavonható: „Mégis érdekel”
      lead: mailView && leadThread ? { threadId: leadThread, choice: rej ? { choice: 'elutasit', status: 'elutasitva', undo: false, again: true,
        text: rej.sent ? `Elutasítva – a levél kiment${rej.at ? ` (${fmtDate(rej.at)})` : ''}` : rej.unknown ? 'Elutasítva – hogy a levél kiment-e, a levelezésben nézd meg' : 'Elutasítva – elutasító levél nem ment ki' } : choices.get(leadThread) ?? null } : null,
    };
  }));
}

/** Elutasító levelünk: az appból „elutasítás” témával ment, vagy a Claude annak sorolta be. */
const REJECT_MAIL = `(coalesce(m.sent_kind, '') = 'elutasitas' OR EXISTS (SELECT 1 FROM send_jobs j JOIN send_approvals a ON a.id = j.approval_id JOIN drafts d ON d.id = a.draft_id
  WHERE j.provider_message_id = m.provider_message_id AND coalesce(a.auto_category, d.auto_category) = 'elutasitas'))`;
const CAME: Record<string, string> = { pitch: 'Minket kerestek', kezi: 'Kézzel vettétek fel', csv: 'CSV-ből', versenytars: 'Versenytárs' };
const foundAt = (l: { kind: string; url: string }[]) => [...new Set(l.map((x) => (x.kind === 'quest' ? 'Meta Quest' : x.kind === 'steam' ? 'Steam' : SQ_URL.test(x.url) ? 'SideQuest' : '')).filter(Boolean))].map((label) => ({ label }));
const SQ_URL = /sidequestvr\.com\/app\//i;
/** Felderített Quest-játék része a kártyán: csak levelezés nélküli Quest VR-játéknál (felderítés / kézi / CSV), vagy ha már döntöttünk róla. */
function scoutCard(g: GameListItem, threads: number, ps: GamePsBrief | null, links: { kind: string; url: string }[], noVideo: boolean, history: DecisionHistory[],
  leads: GameLead[] = [], dims: Record<string, { rating?: number | null } | undefined> = {}, settings?: ProjSettings): Omit<ScoutCard, 'outreach' | 'studio'> | null {
  // ugyanaz a kör, mint a SCOUT_BASE_SQL: Quest VR-játék, vagy a projektkereső Quest nélküli VR-játéka (Dani 2026-12-18)
  const scoutLike = g.platform_group === 'vr' && ['scout', 'kezi', 'csv'].includes(g.origin) && (g.platforms.includes('Quest') || !!g.release_watch || (g.origin === 'scout' && leads.length > 0));
  if (threads > 0 || (!scoutLike && !g.scout_decision)) return null;
  const p = (g.scout_profile ?? null) as Partial<ScoutProfile> | null;
  const sqs = (g.store_check?.items ?? []).map((i) => i.sq).filter((x): x is NonNullable<typeof x> => !!x);
  const seen = new Set<string>();
  const sources = [
    ...links.filter((l) => l.kind === 'quest').map((l) => ({ label: 'Meta Quest', url: l.url })),
    ...links.filter((l) => l.kind === 'store' && SQ_URL.test(l.url)).map((l) => ({ label: 'SideQuest', url: l.url })),
    ...links.filter((l) => l.kind === 'steam').map((l) => ({ label: 'Steam', url: l.url })),
    ...leads.map((l) => ({ label: LEAD_LABEL[l.source], url: l.url })),
  ].filter((x) => (seen.has(x.label) ? false : (seen.add(x.label), true)));
  // a Meta-bolti adat a SideQuest adatszolgáltatásából jön – ezt feltüntetjük (a SideQuest-adatlap linkjével)
  const mirror = sqs.find((x) => !x.native);
  const dataCredit = mirror && !sources.some((x) => x.label === 'SideQuest') ? { label: 'adat: SideQuest', url: mirror.url } : null;
  const ea = sqs.some((x) => x.earlyAccess);
  const meta = (g.meta_check ?? null) as MetaCheck | null;
  const eaAny = ea || !!g.release_watch_ea;
  const watchOn = g.release_watch_on ?? null;
  const release = g.release_watch && !(meta?.ok && meta.status !== 'megjelent')
    ? [watchOn ? `Megjelent: ${watchOn}` : 'Megjelent', eaAny ? 'Early Access' : ''].filter(Boolean).join(' · ')
    : [releaseText(sqs, meta), ea ? 'Early Access' : ''].filter(Boolean).join(' · ');
  const pc = (g.publisher_check ?? null) as PubCheck | null;
  const pl = publisherLine(pc);
  const pcl = (p as { publisherCheck?: { kind: string; evidence: ScoutFact | null } | null } | null)?.publisherCheck ?? null;
  const devType = p?.developerType ?? 'ismeretlen', devName = p?.developerName || '';
  const screen = scoutScreen(ps, { aside: noVideo && g.scout_decision !== 'erdekel' }), st = ps?.stage;
  return {
    points: ps?.scout ?? null, screen,
    rank: ps && st && st.available > 0 && screen.state === 'atment' ? { expected: expectedScore(ps.scoreMin, ps.scoreMax), shown: shownScore(ps.scoreMin, ps.scoreMax), known: Math.round((1 - (st.stageMax - st.stageMin) / st.available) * 100) } : null, potentialText: p?.potential ?? '',
    devType, devName, devLine: devLine(devType, devName), publisher: g.publisher ?? '',
    typeEvidence: p?.typeEvidence ?? null, website: p?.website ?? null, prevGames: p?.prevGames ?? [], publishers: p?.publishers ?? [], facts: p?.studioFacts ?? [],
    contact: p?.contact ?? null, researched: !!p, sources, dataCredit, release, state: releaseState(g.store_check ?? null, meta, { kind: g.release_watch, ea: eaAny }), metaLine: metaStatusLine(meta), noVideo,
    noQuest: g.platforms.includes('Quest') ? null : g.platforms.join(', ') || 'VR',
    watch: g.release_watch ? { label: watchOn && withinDays(watchOn, 90) ? 'Megjelent (90 napon belül)' : eaAny ? 'Early Access' : 'Megjelent', earlyAccess: eaAny, releaseOn: watchOn } : null,
    pubCheck: pl ? { ...pl, url: pc?.sourceUrl ?? '' } : null,
    pubClaude: pcl?.evidence ? { kind: pcl.kind, text: pcl.evidence.text, url: pcl.evidence.url, quote: pcl.evidence.quote } : null,
    decision: g.scout_decision ?? null, decidedAt: g.scout_decided_at ? fmtDate(g.scout_decided_at) : null, history,
    project: projectScore(projInputOf(g, links, sqs, meta, leads, dims), settings ?? DEFAULT_PROJ),
    leads: leads.map((l) => ({ ...l, label: LEAD_LABEL[l.source], unverified: l.source !== 'youtube' })),
  };
}

type SqLite = { native: boolean; meta: boolean; ratingCount: number | null };
/** A Projekt-pont bemenete a kártya adataiból: csak mért / bolti adat és a Publisher Score idézettel alátámasztott szempontjai (a hiányzó adat null → 0 pont). */
export function projInputOf(g: Pick<GameListItem, 'developer' | 'publisher' | 'store_check' | 'steam_reviews'> & { platforms?: string[] }, links: { kind: string; url: string }[], sqs: SqLite[], meta: MetaCheck | null,
  leads: GameLead[], dims: Record<string, { rating?: number | null } | undefined>): ProjInput {
  const metaStore = links.some((l) => l.kind === 'quest') || sqs.some((x) => x.meta) || !!meta?.ok;
  const sideQuest = sqs.some((x) => x.native) || links.some((l) => l.kind === 'store' && SQ_URL.test(l.url));
  const questItems = (g.store_check?.items ?? []).map((i) => i.quest).filter((x): x is NonNullable<typeof x> => !!x);
  const metaRatings = [meta?.ok ? meta.ratingCount : null, ...questItems.map((x) => x.ratingCount)].filter((x): x is number => typeof x === 'number');
  const sqRatings = sqs.filter((x) => x.native).map((x) => x.ratingCount).filter((x): x is number => typeof x === 'number');
  const views = leads.filter((l) => l.source === 'youtube').map((l) => l.views).filter((x): x is number => typeof x === 'number');
  const r = (k: string) => { const v = dims[k]?.rating; return typeof v === 'number' && Number.isFinite(v) ? v : null; };
  return {
    quest: metaStore ? 'meta_store' : sideQuest ? 'sidequest' : leads.length ? (g.platforms && !g.platforms.includes('Quest') ? 'nincs' : 'lead') : null,
    // a Meta-oldal ellenőrzése (ha volt) is megadja a kiadót / készítőt – ha az adatlapon még üres
    developer: g.developer || (meta?.ok ? meta.creator ?? '' : ''), publisher: g.publisher || (meta?.ok ? meta.publisher ?? '' : ''),
    hasStoreData: !!g.store_check || !!meta?.ok,
    signals: { youtubeViews: views.length ? Math.max(...views) : null, sqRatings: sqRatings.length ? Math.max(...sqRatings) : null,
      metaRatings: metaRatings.length ? Math.max(...metaRatings) : null, steamReviews: g.steam_reviews === null || g.steam_reviews === undefined ? null : Number(g.steam_reviews) },
    dims: { piac: r('piac'), wishlist: r('wishlist'), keszultseg: r('keszultseg'), csapat: r('csapat') },
  };
}

/**
 * Megjelenés a kártyán (Dani 2026-12-17). A SideQuest dátuma gyakran csak helykitöltő (pl. év vége) vagy elavult, ezért mindig „SideQuest szerint” jelöléssel;
 * ha már elmúlt, de még „hamarosan”, ezt kiírjuk. Ha a Meta-oldal szerint a játék már kapható, az számít (a Meta-oldal a frissebb).
 */
/** Legfeljebb `n` napja volt-e a nap (ÉÉÉÉ-HH-NN), Budapest szerinti mai naphoz. */
function withinDays(day: string, n: number, today = budapestDay(new Date())): boolean {
  const d = (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${day}T00:00:00Z`)) / 86_400_000;
  return Number.isFinite(d) && d >= 0 && d <= n;
}

export function releaseText(sqs: { comingSoon: boolean; releaseDate: string | null }[], meta: MetaCheck | null, today = budapestDay(new Date())): string {
  if (meta?.ok && meta.status === 'megjelent') return 'Megjelent (Meta-oldal szerint)';
  const soon = sqs.find((x) => x.comingSoon);
  if (soon) {
    const d = soon.releaseDate;
    if (!d) return meta?.ok && meta.status === 'elorendelheto' ? 'Hamarosan (előrendelhető)' : 'Hamarosan';
    return d < today ? `Hamarosan – a SideQuest dátuma (${d}) már elmúlt, nem friss` : `Hamarosan · ${d} (SideQuest szerint)`;
  }
  return sqs.length ? 'Megjelent' : meta?.ok && meta.status === 'elorendelheto' ? 'Hamarosan (előrendelhető)' : '';
}

/** A játék teljes levelezése időrendben (csak Admin / Csapattag hívhatja; a kulcsok kitakarva). */
export async function gameMail(gameId: string) {
  const rows = await q<{ thread_id: string; subject: string; id: string; direction: 'in' | 'out'; from_addr: string; from_name: string; sent_at: string; body_text: string }>(
    `SELECT t.id AS thread_id, t.subject, m.id, m.direction, m.from_addr, m.from_name, m.sent_at, m.body_text
       FROM mail_threads t JOIN mail_messages m ON m.thread_id = t.id
      WHERE t.game_id = $1 AND t.hidden_at IS NULL ORDER BY m.sent_at, m.created_at LIMIT 300`, [gameId]);
  return rows.map((r) => ({ threadId: r.thread_id, subject: r.subject, id: r.id, direction: r.direction, from: r.from_name || r.from_addr,
    at: fmtDate(r.sent_at), body: maskKeys(r.body_text).slice(0, 20000) }));
}

/**
 * A levelezés nélküli játékok bolti trailere (a Steam hivatalos appdetails végpontjáról): futásonként legfeljebb `limit` játék,
 * előbb a még meg nem nézettek, utána a 7 napnál régebben nézettek. A „nincs trailer” is mentődik (null). Csak a trailer mezők változnak.
 */
export async function fillGameTrailers(limit = 3): Promise<number> {
  const rows = await q<{ id: string; app_id: string; url: string }>(`SELECT g.id, l.external_id AS app_id, l.url FROM games g
      JOIN LATERAL (SELECT external_id, url FROM game_links WHERE game_id = g.id AND kind = 'steam' AND external_id ~ '^[0-9]+$' ORDER BY created_at LIMIT 1) l ON true
     WHERE g.merged_into IS NULL AND g.deleted_at IS NULL AND g.origin <> 'versenytars' AND (g.trailer_at IS NULL OR g.trailer_at < now() - interval '7 days')
     ORDER BY g.trailer_at NULLS FIRST, g.last_contact_at DESC NULLS LAST, g.created_at DESC LIMIT $1`, [Math.max(1, Math.floor(limit))]);
  let n = 0;
  for (const r of rows) {
    const got = await steamTrailerFor(Number(r.app_id));
    if (!got) continue;                                   // a Steam nem válaszolt – legközelebb újra
    const t: GameTrailer | null = got.trailer ? { store: 'steam', ...got.trailer, hls: got.trailer.hls ?? null, page: r.url } : null;
    await q(`UPDATE games SET trailer = $2, trailer_at = now() WHERE id = $1`, [r.id, t ? JSON.stringify(t) : null]);
    n++;
  }
  return n;
}
