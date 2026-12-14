import { redirect } from 'next/navigation';
import { currentUser } from '@/lib/auth';
import { checkAuthorize, MCP_ROLES } from '@/lib/mcp/oauth';
import { ConsentForm } from './ConsentForm';

export const dynamic = 'force-dynamic';
type SP = { client_id?: string; redirect_uri?: string; code_challenge?: string; code_challenge_method?: string; response_type?: string; state?: string };
const one = (v: unknown) => (typeof v === 'string' ? v : undefined);

/** A Claude-csatlakozó jóváhagyó oldala (OAuth): a felhasználó a saját fiókjával engedélyezi a csak olvasó hozzáférést. */
export default async function Page({ searchParams }: { searchParams: Promise<SP> }) {
  const raw = await searchParams;
  const p = { client_id: one(raw.client_id), redirect_uri: one(raw.redirect_uri), code_challenge: one(raw.code_challenge), code_challenge_method: one(raw.code_challenge_method),
    response_type: one(raw.response_type), state: one(raw.state) };
  const u = await currentUser();
  if (!u) redirect('/belepes');
  const chk = await checkAuthorize(p);
  const roleOk = MCP_ROLES.includes(u.role);
  return (
    <main className="shell" style={{ display: 'grid', placeItems: 'center', minHeight: '100dvh' }}>
      <div className="card stack" style={{ width: '100%', maxWidth: 420 }} data-testid="oauth-consent">
        <h1 style={{ margin: 0, fontSize: 22 }}>Claude-csatlakozó</h1>
        {!chk.ok ? <div className="alert bad" role="alert" data-testid="oauth-error">{chk.error}</div>
          : !roleOk ? <div className="alert bad" role="alert" data-testid="oauth-error">A Claude-csatlakozót csak Admin és Csapattag használhatja.</div>
          : <>
            <p style={{ margin: 0 }}><b>{chk.clientName}</b> hozzáférést kér az Arctavia Deskhez, <b>{u.name}</b> nevében.</p>
            <ul className="small" style={{ margin: 0, paddingLeft: 18 }}>
              <li>Mit lát: a Ma oldal számait, a válaszra váró leveleket (összefoglaló, javasolt teendő, választerv), a játékok adatlapját, a feladatokat és a válaszszabályokat.</li>
              <li><b>Csak olvasás:</b> levelet nem küld, semmit nem módosít, nem töröl.</li>
              <li>A játékkulcsok kitakarva; a bizalmas eladási adatokat nem éri el.</li>
              <li>Bármikor visszavonható: Beállítások → Claude-csatlakozó.</li>
            </ul>
            <div className="alert warn small" data-testid="oauth-warn">Csak akkor engedélyezd, ha <b>te magad</b> indítottad most a csatlakozást a Claude-ban. Ha valaki linket küldött erre az oldalra: Elutasítom.</div>
            <ConsentForm params={{ client_id: p.client_id!, redirect_uri: p.redirect_uri!, code_challenge: p.code_challenge!, code_challenge_method: p.code_challenge_method!,
              response_type: p.response_type!, state: p.state }} />
          </>}
      </div>
    </main>
  );
}
