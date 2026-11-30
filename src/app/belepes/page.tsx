import { redirect } from 'next/navigation';
import { currentUser } from '@/lib/auth';
import { userCount } from '@/lib/users';
import { LoginForm } from './LoginForm';

export const dynamic = 'force-dynamic';

export default async function Page({ searchParams }: { searchParams: Promise<{ kesz?: string }> }) {
  if (await currentUser()) redirect('/levelek');
  if ((await userCount()) === 0) redirect('/elso-inditas');
  const sp = await searchParams;
  return (
    <main className="shell" style={{ display: 'grid', placeItems: 'center', minHeight: '100dvh' }}>
      <div className="card stack" style={{ width: '100%', maxWidth: 380 }}>
        <h1 style={{ margin: 0, fontSize: 22 }}>Arctavia Desk</h1>
        <p className="muted small" style={{ margin: 0 }}>Belső alkalmazás – csak engedélyezett felhasználóknak.</p>
        {sp.kesz && <div className="alert ok small">Az admin fiók elkészült – lépj be vele.</div>}
        <LoginForm />
      </div>
    </main>
  );
}
