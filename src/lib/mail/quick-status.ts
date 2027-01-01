import { mailProvider } from './index';
import { storedGmail } from './gmail-oauth';
import type { ProviderStatus } from './types';
import { sendConfigProblems } from '../send';

/** Ennyit vár a Beállítások oldal a levelezőszolgáltatóra (Dani 2027-01-01: „a beallitasok gyorsan mukodik e”). */
export const STATUS_WAIT_MS = 2_500;
const SLOW = 'A Google most lassan válaszol, ezért a kapcsolatot nem tudtam ellenőrizni. Nézd meg újra egy perc múlva.';

/** A megadott időn belüli eredmény, különben null; a késve jövő hiba sem marad kezeletlen. */
async function within<T>(p: Promise<T>, ms: number): Promise<T | null> {
  p.catch(() => {});
  let t: ReturnType<typeof setTimeout> | undefined;
  try { return await Promise.race([p, new Promise<null>((ok) => { t = setTimeout(() => ok(null), ms); })]); } finally { clearTimeout(t); }
}

/**
 * A levelezés állapota a Beállítások oldalhoz: lassú vagy nem válaszoló Google miatt az oldal (és rajta a Vészleállítás) nem várhat akár 30 másodpercig.
 * Ha nincs időben válasz, azt mondjuk ki (`slow`) – sem „Él”, sem „Nincs kapcsolat”, sem „a küldés engedélyezett” nem lehet belőle. A küldés ellenőrzése ettől nem változik.
 */
export async function quickMailStatus(withProblems: boolean, ms = STATUS_WAIT_MS): Promise<{ status: ProviderStatus; slow: boolean; problems: { code: string; message: string }[] }> {
  const p = mailProvider();
  const [st, problems] = await Promise.all([within(p.status(), ms), withProblems ? within(sendConfigProblems(), ms) : Promise.resolve([])]);
  if (st) return { status: st, slow: false, problems: problems ?? [{ code: 'MAIL_SLOW', message: SLOW }] };
  const s = await storedGmail().catch(() => null);
  return { status: { provider: p.name, connected: true, account: s?.email ?? null, detail: SLOW }, slow: true, problems: withProblems ? [{ code: 'MAIL_SLOW', message: SLOW }] : [] };
}
