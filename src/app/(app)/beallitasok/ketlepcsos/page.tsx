import { TopBar } from '@/components/TopBar';
import { requirePageUser } from '@/lib/auth';
import { mfaStatus } from '@/lib/mfa';
import { fmtDateTime } from '@/lib/time';
import { LogoutButton } from '../LogoutButton';
import { MfaSetup } from './MfaSetup';

export const dynamic = 'force-dynamic';

/** Saját kétlépcsős belépés (minden szerep). Ha a csapatnak kötelező és még nincs beállítva, a proxy ide irányít. */
export default async function Page({ searchParams }: { searchParams: Promise<{ tartalek?: string }> }) {
  const sp = await searchParams;
  const user = await requirePageUser();
  const s = await mfaStatus(user.id);
  const mustSetUp = s.required && !s.enabled;
  return (
    <>
      <TopBar title="Kétlépcsős belépés" back={mustSetUp ? undefined : '/beallitasok'} />
      <div className="stack">
        {mustSetUp && <div className="alert warn" role="alert" data-testid="mfa-must">A csapatnak kötelező a kétlépcsős belépés. Állítsd be most – utána az app minden része elérhető.</div>}
        {sp.tartalek === '1' && s.enabled && <div className="alert warn" role="status" data-testid="mfa-recovery-used">Tartalékkóddal léptél be. Még {s.recoveryLeft} tartalékkódod maradt. Ha elveszett a telefonod, kérj új tartalékkódokat, vagy kapcsold ki és állítsd be újra az új telefonon.</div>}
        <div className="card small stack">
          <div>A jelszó mellé egy telefonos hitelesítő app (pl. Google Authenticator, Microsoft Authenticator) <b>6 jegyű kódja</b> is kell a belépéshez. Így a jelszó önmagában nem elég egy idegennek.</div>
          <div data-testid="mfa-status">Állapot: {s.enabled ? <b style={{ color: 'var(--ok)' }}>Bekapcsolva</b> : <b>Kikapcsolva</b>}{s.enabled && s.enabledAt && <span className="muted"> · {fmtDateTime(s.enabledAt)} óta · {s.recoveryLeft} tartalékkód maradt</span>}</div>
        </div>
        <div className="card"><MfaSetup enabled={s.enabled} required={s.required} recoveryLeft={s.recoveryLeft} /></div>
        {mustSetUp && <LogoutButton />}
      </div>
    </>
  );
}
