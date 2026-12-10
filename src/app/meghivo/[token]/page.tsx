import { invitationByToken, invitationState } from '@/lib/users';
import { ROLE_DESC, ROLE_LABEL } from '@/lib/permissions';
import { AcceptForm } from './AcceptForm';

export const dynamic = 'force-dynamic';
export const metadata = { referrer: 'no-referrer' };

/** Nyilvános meghívó-oldal: jelszó beállítása + az app telepítése a telefonra. A link egyszer használható, 7 napig érvényes. */
export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const inv = await invitationByToken(token);
  const st = invitationState(inv);
  return (
    <main className="shell" style={{ display: 'grid', placeItems: 'center', minHeight: '100dvh' }}>
      <div className="card stack" style={{ width: '100%', maxWidth: 420 }} data-testid="invite-page">
        <h1 style={{ margin: 0, fontSize: 22 }}>Arctavia Desk – meghívó</h1>
        {st !== 'ervenyes' ? (
          <div className="alert bad" data-testid="invite-invalid">{st === 'lejart' ? 'Ez a meghívó lejárt. Kérj újat attól, aki meghívott.'
            : st === 'felhasznalt' ? <>Ezt a meghívót már felhasználták. <a className="lnk" href="/belepes">Belépés ›</a></> : 'Ez a meghívó nem érvényes (vagy visszavonták).'}</div>
        ) : <>
          <p className="small" style={{ margin: 0 }}>Szia <b>{inv!.name}</b>! Meghívtunk <b>{ROLE_LABEL[inv!.role]}</b> szerepkörrel ({ROLE_DESC[inv!.role]}).</p>
          <div className="small muted">Fiók: <b>{inv!.email}</b> · a link {new Date(inv!.expires_at).toLocaleDateString('hu-HU', { timeZone: 'Europe/Budapest' })}-ig érvényes.</div>
          <AcceptForm token={token} email={inv!.email} />
        </>}
        <details className="small" open={st === 'ervenyes'}>
          <summary><b>Az app telepítése a telefonra</b></summary>
          <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>
            <li><b>iPhone:</b> nyisd meg ezt az oldalt <b>Safariban</b> → alul a Megosztás gomb (négyzet felfelé nyíllal) → „Főképernyőhöz adás” → Hozzáadás.</li>
            <li><b>Android:</b> nyisd meg <b>Chrome-ban</b> → jobb felül ⋮ menü → „Alkalmazás telepítése” vagy „Hozzáadás a kezdőképernyőhöz”.</li>
          </ul>
          <div className="tiny muted" style={{ marginTop: 6 }}>Az app nem az App Store-ból / Google Playről jön: webes app, ikonként működik a kezdőképernyőn. Telepítés után onnan nyisd meg, és lépj be az e-mail-címeddel és a jelszavaddal.</div>
        </details>
      </div>
    </main>
  );
}
