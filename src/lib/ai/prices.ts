/** Listaárak (USD / millió token) – a költségbecsléshez és a költségkerethez. */
export const PRICE_PER_MTOK: Record<string, { in: number; out: number }> = {
  'claude-sonnet-5-5': { in: 2, out: 10 },
  'claude-haiku-5-5': { in: 0.1, out: 0.5 },   // 100 000 token alatti promptokra
  'claude-opus-5-5': { in: 4, out: 20 },       // „Van új?” összefoglaló és válaszok (platform.claude.com/docs/en/about-claude/pricing, 2026-12-03)
};
/** Webes keresés díja: 10 USD / 1000 keresés (ugyanott, 2026-12-01). */
export const WEB_SEARCH_USD = 0.01;
