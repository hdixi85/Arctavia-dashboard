import { Suspense } from 'react';
import { requirePageUser, type User } from '@/lib/auth';
import { ResumeHome } from '@/components/ResumeHome';
import { TabBar } from '@/components/TabBar';
import { AppMenu } from '@/components/AppMenu';
import { LiveRefresh } from '@/components/LiveRefresh';
import { Flash } from '@/components/Flash';
import { NavTracker } from '@/components/BackButton';
import { UxRecorder } from '@/components/UxRecorder';
import { uxEnabled } from '@/lib/ux';
import { counts } from '@/lib/inbox';
import { q1 } from '@/lib/db';
import { stopsView } from '@/lib/stops';
import { areasOf, canEdit, hasArea, homeOf, ROLE_LABEL } from '@/lib/permissions';

export const dynamic = 'force-dynamic';

const ZERO: Record<string, number> = {};
/** Jelvények az alsó menüsoron: olvasatlan levelek, lejárt projekttételek. Külön töltődik, hogy az oldal ne várjon rá (Dani 2026-12-30: „lassan tölt be az app”). */
async function Badges({ user }: { user: User }) {
  const [c, late] = await Promise.all([hasArea(user, 'levelek') ? counts().catch(() => ZERO) : Promise.resolve(ZERO),
    hasArea(user, 'projektek') ? q1<{ n: number }>(`SELECT (SELECT count(*) FROM project_decisions d JOIN projects p ON p.id = d.project_id WHERE d.status = 'nyitott' AND p.deleted_at IS NULL AND p.status = 'aktiv' AND d.due < (now() AT TIME ZONE 'Europe/Budapest')::date)::int AS n`).catch(() => null) : Promise.resolve(null)]);
  return <TabBar areas={areasOf(user)} role={user.role} badges={{ '/levelek': c.uj ?? 0, '/projektek': late?.n ?? 0 }} />;
}
async function StopBanner() {
  const stops = await stopsView().catch(() => null);
  const stopped = stops ? [stops.email.on && 'levélküldés', stops.spend.on && 'költés', stops.workers.on && 'háttérfolyamatok', stops.slack.on && 'Slack'].filter(Boolean) as string[] : [];
  if (!stopped.length) return null;
  return <a href="/beallitasok#veszleallitas" className="alert small" data-testid="stop-banner" style={{ display: 'block', marginBottom: 8, borderColor: 'var(--bad)', color: 'var(--bad)' }}>⛔ Vészleállítás: {stopped.join(', ')} leállítva. Feloldás: Beállítások → Vészleállítás (csak admin).</a>;
}
async function Ux() { return (await uxEnabled().catch(() => false)) ? <UxRecorder /> : null; }

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requirePageUser();
  return (
    <>
      <main className="shell">{hasArea(user, 'levelek') && <Suspense fallback={null}><StopBanner /></Suspense>}{!canEdit(user) && <div className="alert small" data-testid="readonly-banner" style={{ marginBottom: 8 }}>{ROLE_LABEL[user.role]}: csak olvasási jogod van – módosítani nem tudsz.</div>}{children}</main>
      <LiveRefresh />
      <ResumeHome home={homeOf(user)} />
      <NavTracker />
      <Flash />
      <Suspense fallback={null}><Ux /></Suspense>
      <Suspense fallback={<TabBar areas={areasOf(user)} role={user.role} />}><Badges user={user} /></Suspense>
      <AppMenu areas={areasOf(user)} role={user.role} />
    </>
  );
}
