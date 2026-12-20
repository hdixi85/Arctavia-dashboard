import { TopBar } from '@/components/TopBar';
import { requireArea } from '@/lib/auth';
import { recentTurns, voiceEnabled } from '@/lib/voice/agent';
import { VoiceChat } from './VoiceChat';

export const dynamic = 'force-dynamic';

/** Hangasszisztens (1. lépés, próba): beszélsz → a telefon szöveggé alakítja → a Claude a saját adatainkból válaszol → a telefon felolvassa. Csak olvas. */
export default async function Page() {
  const u = await requireArea('levelek');   // Admin és Csapattag (a levelezést csak ők láthatják)
  const [on, recent] = await Promise.all([voiceEnabled(), recentTurns(u.id)]);
  return (
    <>
      <TopBar title="Hangasszisztens" back="/ma" />
      <VoiceChat on={on} isAdmin={u.role === 'admin'} initial={JSON.parse(JSON.stringify(recent))} />
    </>
  );
}
