/**
 * Mit írnánk mi (Dani 2026-12-29: „ahol az van, hogy mit válaszolnánk, ott azt írja le, hogy mit írt a fejlesztő”). A tervezet összefoglalója soha nem a bejövő levél összefoglalója:
 * a Claude külön mezőben adja (replySummary), és ha nincs, a saját levelünk eleje látszik – megszólítás és aláírás nélkül, a levél nyelvén.
 */
const MAX = 260;
export function replyGist(body: string): string {
  const t = body.replace(/\r/g, '')
    .replace(/^\s*(?:hi|hello|hey|dear|good (?:morning|afternoon|evening)|szia|sziasztok|kedves|tisztelt|üdv)(?![a-záéíóöőúüű])[^\n]{0,60}\n+/i, '')
    .replace(/\n\s*(?:best(?: regards| wishes)?|kind regards|regards|sincerely|cheers|üdvözlettel|üdv)[,!.]?\s*\n[\s\S]*$/i, '')
    .replace(/\s+/g, ' ').trim();
  return t.length > MAX ? `${t.slice(0, MAX).replace(/\s+\S*$/, '')}…` : t;
}
/** A tervezet mellé mentett rövid szöveg: a Claude összefoglalója a VÁLASZRÓL, különben a levelünk eleje. */
export const draftAbout = (body: string, replySummary?: string | null, letterSummary?: string | null) => {
  const s = (replySummary ?? '').trim();
  return s && s !== (letterSummary ?? '').trim() ? s.slice(0, 300) : replyGist(body);
};
