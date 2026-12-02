/** A csapat-összefoglaló tárgy-előtagja és a szinkron-szűrő (külön modul, hogy az inbox ne függjön a digesttől). */
export const DIGEST_SUBJECT_PREFIX = '[Arctavia] Csapat-összefoglaló';

/** Saját összefoglaló-levél (info@ → info@/Márk) – a szinkron ne hozza be beérkező szálként. */
export function isOwnDigestThread(t: { messages: { direction: 'in' | 'out'; subject: string }[] }): boolean {
  return t.messages.length > 0 && t.messages.every((m) => m.direction === 'out' && m.subject.replace(/^((re|fw|fwd|vá|tov)\s*:\s*)+/i, '').startsWith(DIGEST_SUBJECT_PREFIX));
}
