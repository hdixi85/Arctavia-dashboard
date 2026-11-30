import { redirect } from 'next/navigation';
import { userCount } from '@/lib/users';
import { SetupForm } from './SetupForm';

export const dynamic = 'force-dynamic';
export default async function Page() {
  if ((await userCount()) > 0) redirect('/belepes');
  return (
    <main className="shell" style={{ display: 'grid', placeItems: 'center', minHeight: '100dvh' }}>
      <div className="card stack" style={{ width: '100%', maxWidth: 420 }}>
        <h1 style={{ margin: 0, fontSize: 22 }}>Arctavia Desk – első indítás</h1>
        <p className="muted small" style={{ margin: 0 }}>Itt hozod létre az első (admin) fiókot. A telepítési kódot a tárhely beállításai között találod
          (Render → arctavia-desk → Environment → <b>SETUP_CODE</b>). Ez az oldal csak addig érhető el, amíg nincs egyetlen felhasználó sem.</p>
        <SetupForm />
      </div>
    </main>
  );
}
