import { notFound } from 'next/navigation';
import { TopBar } from '@/components/TopBar';
import { requirePageUser } from '@/lib/auth';
import { getThread } from '@/lib/inbox';
import { getSendConfig } from '@/lib/settings';
import { ThreadView } from './ThreadView';
import { aiPendingNote } from '@/lib/ai-pending';
import { refreshAiMode } from '@/lib/ai';
import { threadOptouts } from '@/lib/optout';
import { OptoutBanner } from './OptoutBanner';
import { RecapLine } from '@/components/RecapLine';
import { LinkReviewActions } from '@/components/LinkReviewActions';
import { linkReviewFor } from '@/lib/project-links';
import { coachForThread, draftHistory, QUICK_ASKS } from '@/lib/coach';
import { CoachBox } from './CoachBox';
import { q1 } from '@/lib/db';
import { listGames } from '@/lib/games';
import { gameCards } from '@/lib/game-cards';
import { hasArea } from '@/lib/permissions';
import Link from 'next/link';
import { type SavedFrom, savedFromThread } from '@/lib/game-intel';
import { mediaInLetter } from '@/lib/thread-media';

/** Hova kerül a levél tartalma (Dani 2026-12-29: „nem tudom hova tesszuk/mentodik”). */
function IntelSaved({ s }: { s: SavedFrom }) {
  const n = s.games.reduce((x, g) => x + g.facts.length, 0);
  return (
    <details className="card small" data-testid="intel-saved"><summary><b>Mentve a játék adatlapjára:</b> {n ? `${n} adat` : s.pending ? 'hamarosan' : 'nem volt új adat'}{s.games.length > 1 ? `, ${s.games.length} játék` : ''}</summary>
      <div className="stack" style={{ gap: 8, marginTop: 6 }}>
        {s.pending && <div className="tiny muted">A legutóbbi levelet a Claude a következő futáskor olvassa ki, a képekkel együtt.</div>}
        {s.games.map((g) => <div key={g.id} data-testid="intel-saved-game"><Link href={`/jatekok/${g.id}#megtudtuk`}><b>{g.name} ›</b></Link>
          {g.facts.map((f) => <div key={f.label + f.value} style={{ overflowWrap: 'anywhere' }}><span className="muted">{f.label}:</span> {f.value}{f.image && <span className="tiny muted"> (képről)</span>}</div>)}</div>)}
      </div>
    </details>
  );
}

export const dynamic = 'force-dynamic';

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const u = await requirePageUser();
  const t = await getThread(id, { admin: u.role === 'admin' });
  if (!t) notFound();
  const cfg = await getSendConfig();
  const oo = await threadOptouts(id, t.card.participants ?? []);
  const lr = await linkReviewFor(id);
  const coach = await coachForThread(id, u.id);
  const history = t.card.draft_id ? await draftHistory(t.card.draft_id) : [];
  const meta = await q1<{ internal: boolean; game_id: string | null }>(`SELECT internal, game_id FROM mail_threads WHERE id = $1`, [id]);
  const canAsk = t.card.category === 'normal' && t.card.state !== 'megvalaszolva' && !meta?.internal;
  // Dani 2026-12-18 (A-vázlat): a játék kártyája (videóval) a levelezés tetején
  const gameRow = meta?.game_id ? (await listGames({ id: meta.game_id, limit: 1 }))[0] : undefined;
  const game = gameRow ? (await gameCards([gameRow], hasArea(u, 'levelek')))[0] ?? null : null;
  const saved = meta?.game_id && !meta.internal ? await savedFromThread(id) : null;
  const letterMedia = game ? null : await mediaInLetter(id);
  const pendingNote = t.card.ai_pending ? await aiPendingNote() : '';
  // kézi újrapróbálás csak API módban értelmes (külső módban a chat írja meg)
  const canRetry = t.card.ai_pending && (process.env.AI_PROVIDER ?? 'demo').toLowerCase() === 'anthropic' && (await refreshAiMode()) === 'api';
  return (
    <>
      <TopBar title="Levél" back="/levelek" />
      <OptoutBanner suggestion={oo.suggestion && { id: oo.suggestion.id, pattern: oo.suggestion.pattern, excerpt: oo.suggestion.excerpt }} active={oo.active} />
      {lr && <LinkReviewActions threadId={id} projectName={lr.project_name} domain={lr.domain} />}
      {t.card.recap && <div className="card"><RecapLine c={t.card} /></div>}
      {saved && <IntelSaved s={saved} />}
      <ThreadView letterMedia={letterMedia} key={`${t.card.draft_id ?? 'x'}-${t.card.draft_version ?? 0}-${t.card.state}`} data={JSON.parse(JSON.stringify(t))} ourAddress={cfg.fromAddress} demo={(process.env.MAIL_PROVIDER ?? 'demo') === 'demo'} pendingNote={pendingNote} canRetry={canRetry} copyMode={cfg.copyMode} game={game ? JSON.parse(JSON.stringify(game)) : null}
        coach={<CoachBox threadId={id} items={JSON.parse(JSON.stringify(coach.items))} suggestions={coach.suggestions} history={JSON.parse(JSON.stringify(history))} quick={QUICK_ASKS} admin={u.role === 'admin'} canAsk={canAsk} />} />
    </>
  );
}
