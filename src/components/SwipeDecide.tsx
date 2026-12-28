'use client';
import { createContext, useContext, useState } from 'react';
import { api } from './api';
import { OutreachSteps } from './OutreachSteps';
import { Swipe } from './Swipe';

export type Decision = 'erdekel' | 'nem_erdekel';
/** A kártyán belüli „Érdekel” / „Nem érdekel” gomb ugyanezt a döntést hívja – ugyanaz történjen, mint húzáskor (Dani 2026-12-27: „az Érdekel mindenhol kérjen levelet”). */
const Ctx = createContext<((d: Decision) => void) | null>(null);
export const useSwipeDecide = () => useContext(Ctx);
const LABEL: Record<Decision, string> = { erdekel: 'Érdekel', nem_erdekel: 'Nem érdekel' };

/**
 * Talált játék húzása (Dani 2026-12-25: „jobbra húzom érdekel, balra húzom nem érdekel”). letter (csak admin; Dani: „B”): jobbra húzáskor a Claude rögtön megírja
 * a megkereső levelet – a kiküldés szabálya nem változik. A Visszavonás a még ki nem ment levélkérést is törli (decideScout).
 * buttons: a kártya alatt két gomb is legyen (gépen nincs húzás) – ahol a kártyán már vannak gombok, nem kell.
 */
export function SwipeDecide({ gameId, name, decision, enabled, letter = false, buttons = false, children }: { gameId: string; name: string; decision: Decision | null; enabled: boolean; letter?: boolean; buttons?: boolean; children: React.ReactNode }) {
  const [saved, setSaved] = useState<Decision | null>(null);   // most, ebben a listában hozott döntés
  const [note, setNote] = useState('');
  const [asked, setAsked] = useState(false);   // elindult-e a megkereső levél
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  if (!enabled) return <>{children}</>;
  const send = async (next: Decision | null) => {
    if (busy) return;
    setBusy(true); setErr(''); setNote(''); setAsked(false);
    const r = await api(`/api/games/${gameId}/scout`, 'POST', { decision: next }).catch(() => null);
    if (!r?.ok) { setBusy(false); setErr((r?.data as { error?: string } | undefined)?.error ?? 'Nem sikerült menteni – próbáld újra.'); return; }
    if (next === 'erdekel' && letter) {
      const o = await api(`/api/games/${gameId}/dev-outreach`, 'POST', {}).catch(() => null);
      setAsked(!!o?.ok);
      if (!o?.ok) setNote(`levél nem készül: ${(o?.data as { error?: string } | undefined)?.error ?? 'nem sikerült kérni'}`);
    } else if (next === 'erdekel') setNote('Elmentve az „Érdekel” listába. A megkereső levelet egyelőre csak az admin indíthatja.');
    setBusy(false);
    setSaved(next === decision ? null : next);
  };
  if (saved) return (
    <div className={`swdone ${saved === 'erdekel' ? 'right' : 'left'}`} role="status" data-testid="swipe-done">
      <span style={{ flex: 1, minWidth: 0 }}><b>{saved === 'erdekel' ? '✓' : '✕'} {LABEL[saved]}</b> – {name}{note && <span className="tiny muted" data-testid="swipe-note"><br />{note}</span>}</span>
      <button type="button" className="pbtn" disabled={busy} onClick={() => send(decision)} data-testid="swipe-undo">Visszavonás</button>
      {asked && <OutreachSteps gameId={gameId} status="chatre_var" />}
      {err && <span className="tiny bad">{err}</span>}
    </div>
  );
  return (
    <Ctx.Provider value={send}>
      <Swipe right={letter ? '✓ Érdekel, írjunk' : '✓ Érdekel'} left="Nem érdekel ✕" busy={busy} blocked={decision === 'erdekel' ? 'right' : decision === 'nem_erdekel' ? 'left' : null}
        onSwipe={(s) => send(s === 'right' ? 'erdekel' : 'nem_erdekel')}
        footer={buttons && (
          <div className="swbtns">
            {decision !== 'nem_erdekel' && <button type="button" className="pbtn" disabled={busy} onClick={() => send('nem_erdekel')} data-testid="swipe-no">Nem érdekel</button>}
            {decision !== 'erdekel' && <button type="button" className="pbtn accent" disabled={busy} onClick={() => send('erdekel')} data-testid="swipe-yes">Érdekel</button>}
          </div>
        )}>{children}</Swipe>
      {err && <div className="tiny bad" role="alert" data-testid="swipe-err">{err}</div>}
    </Ctx.Provider>
  );
}
