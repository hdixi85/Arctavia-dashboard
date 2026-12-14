/** Belépés utáni visszatérés: csak a Claude-csatlakozó jóváhagyó oldalára (nyitott átirányítás elleni védelem). */
export function safeReturn(v: unknown): string | null {
  if (typeof v !== 'string' || v.length > 3000) return null;
  return /^\/oauth\/authorize(\?[^\\#\s]*)?$/.test(v) ? v : null;
}
