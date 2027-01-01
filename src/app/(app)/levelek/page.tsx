import { within } from '@/lib/within';
import { TopBar } from '@/components/TopBar';
import { counts, listCards, parseCardOpts, type CardFilter } from '@/lib/inbox';
import { cleanQuery, listSaved } from '@/lib/saved-filters';
import { SavedFilters } from '@/components/SavedFilters';
import { MailFilters } from './MailFilters';
import { dueToday, openSuggestions } from '@/lib/projects';
import { sendConfigProblems } from '@/lib/send';
import { activeTopicCount, activeTopics } from '@/lib/topics';
import { MailBoard } from './MailBoard';
import { splitDecisions } from '@/lib/overview';
import { gameThreads, mediaForThreads } from '@/lib/thread-media';
import { MailHead } from './MailHead';
import { Icon } from '@/components/Icon';
import { SpamList } from './SpamList';
import { inboxSpamSuggestions, openSpamCandidates } from '@/lib/spam';
import { TopicList } from './TopicList';
import { aiPendingNote } from '@/lib/ai-pending';
import { requirePageUser } from '@/lib/auth';
import { pendingCompanyProposals, recentCommands } from '@/lib/coach';
import { CommandBar } from '@/components/CommandBar';
import Link from 'next/link';
import { q1 } from '@/lib/db';

export const dynamic = 'force-dynamic';
// fő fülek: uj | folyamatban | lezart; további szűrők (a régi linkek is működnek): dontes, osszes, kesobbre, tajekoztato
const VIEWS = ['uj', 'folyamatban', 'lezart', 'dontes', 'osszes', 'kesobbre', 'tajekoztato', 'spam', 'torolt'] as const;
type V = (typeof VIEWS)[number];

export const PAGE = 40;
export default async function Page({ searchParams }: { searchParams: Promise<{ f?: string; n?: string; q?: string; ki?: string; ma?: string; rend?: string }> }) {
  const sp = await searchParams;
  const u = await requirePageUser();
  const view: V = (VIEWS as readonly string[]).includes(sp.f ?? '') ? (sp.f as V) : 'uj';
  const [c, problems, due, sugg, topics, topicCount, spam, pendingNote, inboxSpam] = await Promise.all([counts(), within(sendConfigProblems(), 2_500).then((p) => p ?? []), dueToday(), openSuggestions(), view === 'folyamatban' ? activeTopics() : Promise.resolve([]), view === 'folyamatban' ? Promise.resolve(0) : activeTopicCount(), openSpamCandidates(), aiPendingNote(), inboxSpamSuggestions()]);
  // lapozás: egyszerre 40 kártya (+1, hogy tudjuk, van-e még) – mobilon ez a legnagyobb tétel a betöltésnél
  const n = Math.min(Math.max(Number(sp.n) || PAGE, PAGE), 400);
  const cardView = view !== 'folyamatban' && view !== 'spam';
  const opts = parseCardOpts(sp);
  // mentett szűrők (V1.8 2. / 5.1): a mostani nézet + szűrők, állandó sorrendben (így felismerhető, melyik mentett szűrő aktív)
  const current = cleanQuery('levelek', { f: view, ...(cardView ? { q: opts.q, ki: opts.ki, ma: opts.ma ? '1' : '', rend: opts.ido ? 'ido' : '' } : {}) });
  const saved = await listSaved(u.id, 'levelek');
  const rows = cardView ? await listCards(view as CardFilter, n + 1, opts) : [];
  const cards = rows.slice(0, n);
  // Dani 2026-12-26: „a leveleknél jó a kártya, csak kellene videó is”
  const cardIds = cards.map((x) => x.id);
  const [media, gameIds] = await Promise.all([mediaForThreads(cardIds), gameThreads(cardIds)]);
  const showBar = view === 'uj' || view === 'dontes';
  const [recent, pendingRules] = showBar ? await Promise.all([recentCommands(u.id, 5), u.role === 'admin' ? pendingCompanyProposals() : Promise.resolve(0)]) : [[], 0];
  // ugyanaz a szám, mint a Ma oldal „rád vár” csempéjén a levelek (Dani 2026-12-28: egyértelmű legyen, melyik levélszám a teendő)
  const split = cardView ? await splitDecisions(u) : null;
  const waiting = split ? { mine: split.mine.size, others: split.others.length } : null;
  // 5.3: mennyi vár értékelésre az önálló válaszoláshoz (próbakör, kérdés, szúrópróba) és hány téma önálló
  const auto = showBar ? await q1<{ todo: number; on: number }>(`SELECT (SELECT count(*) FROM shadow_tests WHERE status = 'var_ember')::int + (SELECT count(*) FROM calibration_questions WHERE status = 'nyitott')::int
      + (SELECT count(*) FROM auto_sends WHERE sample AND sample_verdict IS NULL AND status <> 'elutasitva')::int AS todo, (SELECT count(*)::int FROM autonomy_categories WHERE mode = 'auto') AS on`) : null;
  const tab = (f: string, label: string, active: boolean) => ({ href: `/levelek?f=${f}`, label, active, testid: `tab-${f}` });
  const closedSet = ['lezart', 'tajekoztato', 'kesobbre', 'osszes', 'spam', 'torolt'];
  // a nézetválasztó felirata (a mintában „2 új megkeresés ˅”) – a valódi darabszámokkal
  const TITLE: Record<V, string> = {
    uj: `${c.uj ?? 0} olvasatlan levél`, dontes: `Válaszra vár · ${c.dontes ?? 0}`, folyamatban: `Folyamatban · ${topics.length || topicCount}`, lezart: 'Lezárt', kesobbre: 'Későbbre',
    osszes: 'Összes levél', spam: 'Spam-ellenőrzés', tajekoztato: 'Elrejtett levelek', torolt: 'Törölt',
  };
  return (
    <>
      <TopBar title="Levelek" />
      <MailHead title={TITLE[view]} views={[
        tab('uj', `Olvasatlan · ${c.uj ?? 0}`, view === 'uj' || view === 'dontes'),
        tab('folyamatban', `Folyamatban · ${topics.length || topicCount}`, view === 'folyamatban'),
        tab('lezart', 'Lezárt', closedSet.includes(view)),
      ]} />
      <SavedFilters page="levelek" base="/levelek" current={current} items={saved} canSave={current !== 'f=uj' && !saved.some((x) => x.query === current)} />
      {cardView && <MailFilters view={view} opts={opts} />}
      {view === 'folyamatban'
        ? <TopicList topics={JSON.parse(JSON.stringify(topics))} />
        : view === 'spam' ? <SpamList items={JSON.parse(JSON.stringify(spam))} inbox={JSON.parse(JSON.stringify(inboxSpam))} />
        : <MailBoard media={JSON.parse(JSON.stringify(Object.fromEntries(media)))} noVideo={cardIds.filter((id) => gameIds.has(id) && !media.has(id))} filter={view} spamCount={spam.length} inboxSpamCount={inboxSpam.length} cards={JSON.parse(JSON.stringify(cards))} counts={c} waiting={waiting} configProblems={problems} due={JSON.parse(JSON.stringify(due))}
            suggestions={sugg.map((x) => ({ id: x.id, project_id: x.project_id, project_name: x.project_name }))}
            more={rows.length > n ? `/levelek?${current}&n=${n + PAGE}` : null} pendingNote={pendingNote} />}
      {showBar && <div className="mailfoot">
        <Link href="/levelek/onallosag" className="settingslink" data-testid="autonomy-link">
          <Icon name="reply" size={21} /><span className="sl-main"><b>Önálló válaszolás</b><small>{auto?.on ? `${auto.on} téma önálló` : 'minden téma jóváhagyásos'}</small></span>
          {auto?.todo ? <span className="sl-tail">{auto.todo} vár rád</span> : null}<Icon name="next" size={16} stroke={2} />
        </Link>
        <CommandBar recent={JSON.parse(JSON.stringify(recent))} pendingRules={pendingRules} visibleIds={cards.filter((x) => x.state === 'valaszra_var' && x.category === 'normal').map((x) => x.id)} />
      </div>}
    </>
  );
}
