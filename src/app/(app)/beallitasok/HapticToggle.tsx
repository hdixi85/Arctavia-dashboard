'use client';
import { useEffect, useState } from 'react';
import { Toggle } from '@/components/Toggle';
import { haptic, hapticEnabled, setHapticEnabled } from '@/lib/haptic';

const METHOD: Record<string, string> = {
  'ios-kapcsolo': 'iPhone-mód (rendszer-kapcsoló) – ha most nem rezgett, nézd meg: Beállítások → Hangok és haptika → Rendszerhaptika legyen BE.',
  vibrate: 'Android-mód (a böngésző rezgése).',
  ki: 'A rezgés ki van kapcsolva ezen a készüléken.',
  nincs: 'Ez a böngésző nem tud rezegni.',
};

/** Rezgő visszajelzés be / ki – csak ezen a készüléken (a böngészőben tárolva) – és egy próbagomb. */
export function HapticToggle() {
  const [on, setOn] = useState(true);
  const [msg, setMsg] = useState('');
  useEffect(() => { setOn(hapticEnabled()); }, []);
  return (
    <div className="stack" style={{ gap: 8 }}>
      <Toggle on={on} label="Rezgés koppintáskor" testid="haptic-toggle"
        note="Csak ezen a készüléken. iPhone-on iOS 18-tól, Androidon a böngésző rezgésével."
        onChange={(v) => { setHapticEnabled(v); setOn(v); }} />
      <div className="row" style={{ gap: 10 }}>
        <button type="button" className="btn small" data-testid="haptic-test" data-haptic-ignore=""
          onClick={() => { const m = haptic(); setMsg(METHOD[m]); }}>Rezgés kipróbálása</button>
        {msg && <span className="tiny muted" role="status" data-testid="haptic-msg">{msg}</span>}
      </div>
    </div>
  );
}
