'use client';
import { useEffect, useState } from 'react';
import { Toggle } from '@/components/Toggle';
import { haptic, hapticEnabled, setHapticEnabled } from '@/lib/haptic';

/** Rezgő visszajelzés be / ki – csak ezen a készüléken (a böngészőben tárolva). */
export function HapticToggle() {
  const [on, setOn] = useState(true);
  useEffect(() => { setOn(hapticEnabled()); }, []);
  return (
    <Toggle on={on} label="Rezgés koppintáskor" testid="haptic-toggle"
      note="Csak ezen a készüléken. iPhone-on iOS 18-tól működik; Androidon a böngésző rezgésével."
      onChange={(v) => { setHapticEnabled(v); setOn(v); if (v) haptic(); }} />
  );
}
