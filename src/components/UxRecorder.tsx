'use client';
import { useEffect } from 'react';
import { startRecorder } from '@/lib/ux-recorder';

/** Csak akkor kerül az oldalra, ha az admin bekapcsolta a rögzítést (Beállítások → Használhatóság). */
export function UxRecorder() {
  useEffect(() => {
    const stop = startRecorder();
    document.documentElement.dataset.ux = '1';
    return () => { delete document.documentElement.dataset.ux; stop(); };
  }, []);
  return null;
}
