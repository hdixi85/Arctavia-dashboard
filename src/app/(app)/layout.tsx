import { requirePageUser } from '@/lib/auth';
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
import { areasOf, canEdit, hasArea, ROLE_LABEL } from '@/lib/permissions';

export const dynamic = 'force-dynamic';

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requirePageUser();
  const mail = hasArea(user, 'levelek');
  // jelvények az alsó menüsoron: olvasatlan levelek, lejárt projekttételek
  const [c, late, stops, ux] = await Promise.all([mail ? counts().catch(() => ({} as Record<string, number>)) : Promise.resolve({} as Record<string, number>),
    hasArea(user, 'projektek') ? q1<{ n: number }>(`SELECT (SELECT count(*) FROM project_decisions d JOIN projects p ON p.id = d.project_id WHERE d.status = 'nyitott' AND p.deleted_at IS NULL AND p.status = 'aktiv' AND d.due < (now() AT TIME ZONE 'Europe/Budapest')::date)::int AS n`).catch(() => null) : Promise.resolve(null),
    mail ? stopsView().catch(() => null) : Promise.resolve(null), uxEnabled().catch(() => false)]);
  const stopped = stops ? [stops.email.on && 'levélküldés', stops.spend.on && 'költés', stops.workers.on && 'háttérfolyamatok', stops.slack.on && 'Slack'].filter(Boolean) as string[] : [];
  return (
    <>
      <main className="shell">{stopped.length > 0 && <a href="/beallitasok#veszleallitas" className="alert small" data-testid="stop-banner" style={{ display: 'block', marginBottom: 8, borderColor: 'var(--bad)', color: 'var(--bad)' }}>⛔ Vészleállítás: {stopped.join(', ')} leállítva. Feloldás: Beállítások → Vészleállítás (csak admin).</a>}{!canEdit(user) && <div className="alert small" data-testid="readonly-banner" style={{ marginBottom: 8 }}>{ROLE_LABEL[user.role]}: csak olvasási jogod van – módosítani nem tudsz.</div>}{children}</main>
      <LiveRefresh />
      <NavTracker />
      <Flash />
      {ux && <UxRecorder />}
      <TabBar areas={areasOf(user)} role={user.role} badges={{ '/levelek': c.uj ?? 0, '/projektek': late?.n ?? 0 }} />
      <AppMenu areas={areasOf(user)} role={user.role} />
    </>
  );
}
