import { q } from './db';

/** Az aktív közös (admin által jóváhagyott) válaszszabályok szövegesen – az API módú AI-promptba (5.2). Hiba esetén üres lista. */
export async function companyRuleLines(): Promise<string[]> {
  const rows = await q<{ text: string; scope: string; exceptions: string }>(`SELECT text, scope, exceptions FROM reply_rules WHERE kind = 'vallalati' AND status = 'aktiv' ORDER BY approved_at`).catch(() => []);
  return rows.map((r) => `- ${r.text}${r.scope ? ` (hatókör: ${r.scope})` : ''}${r.exceptions ? ` (kivétel: ${r.exceptions})` : ''}`);
}
export const RULES_HEADER = 'Arctavia reply rules approved by the team (follow them when the scope fits; ARCTAVIA POLICY and the hard rules above always win):';
