import { TopBar } from '@/components/TopBar';
import { currentDigest, digestRecipients, recentDigests } from '@/lib/digest';
import { DigestEditor } from './DigestEditor';

export const dynamic = 'force-dynamic';

/** Csapat-összefoglaló: előnézet, szerkesztés, és küldés Márknak + info@ – kizárólag jóváhagyás után. */
export default async function Page() {
  const [current, recent, recipients] = await Promise.all([currentDigest(), recentDigests(5), digestRecipients()]);
  return (
    <>
      <TopBar title="Csapat-összefoglaló" back="/ma" />
      <DigestEditor data={JSON.parse(JSON.stringify({ current, recent, recipients }))} />
    </>
  );
}
