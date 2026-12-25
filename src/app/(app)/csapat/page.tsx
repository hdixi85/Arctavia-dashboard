import { TopBar } from '@/components/TopBar';
import { maTabs } from '@/components/HubTabs';
import { requirePageUser } from '@/lib/auth';
import { teamView } from '@/lib/team';
import { listInvitations } from '@/lib/users';
import { TeamBoard } from './TeamBoard';

export const dynamic = 'force-dynamic';

/** Csapat: kik vannak benne, kinek mi a feladata; felvétel, eltávolítás és szerep csak adminnak. Admin és Csapattag látja (Ma-jog). */
export default async function Page() {
  const user = await requirePageUser();
  const admin = user.role === 'admin';
  const [{ members, divisions }, invitations] = await Promise.all([teamView(), admin ? listInvitations() : []]);
  return (
    <>
      <TopBar title="Csapat" tabs={maTabs(user, 'csapat')} />
      <TeamBoard members={members} divisions={divisions} invitations={JSON.parse(JSON.stringify(invitations))} me={user.id} admin={admin} mfaRequired={!!user.mfa_required} />
    </>
  );
}
