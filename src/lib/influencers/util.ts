/**
 * Influencer-kereső – tiszta függvények (nincs I/O): csatornák, számértelmezés, forrás-ellenőrzés, pontozás.
 * Nulla-hallucináció: követőszám csak akkor marad, ha a forrás szó szerinti idézetében (a keresés által visszaadott
 * cited_text-ben) szerepel; e-mail / kontakt csak akkor, ha forrásszövegben vagy forrás-URL-ben szerepel. Különben null.
 */
export const CHANNELS = ['youtube', 'tiktok', 'instagram', 'x', 'twitch', 'sajto', 'egyeb'] as const;
export type Channel = (typeof CHANNELS)[number];
export const CHANNEL_LABEL: Record<Channel, string> = { youtube: 'YouTube', tiktok: 'TikTok', instagram: 'Instagram', x: 'X (Twitter)', twitch: 'Twitch', sajto: 'Sajtó / újságíró', egyeb: 'Egyéb (blog, podcast, kurátor)' };
export const HARDWARE_LABEL = { vr: 'VR (Meta Quest, PC VR)', psvr: 'PS VR2 (PlayStation VR)', pc: 'PC (nem VR)' } as const;
export type Hardware = keyof typeof HARDWARE_LABEL;
export const FOLLOWER_WORD: Record<Channel, string> = { youtube: 'feliratkozó', tiktok: 'követő', instagram: 'követő', x: 'követő', twitch: 'követő', sajto: 'olvasó', egyeb: 'követő' };
const DOMAIN: Partial<Record<Channel, RegExp>> = {
  youtube: /(^|\.)youtube\.com$/i, tiktok: /(^|\.)tiktok\.com$/i, instagram: /(^|\.)instagram\.com$/i, x: /(^|\.)(x|twitter)\.com$/i, twitch: /(^|\.)twitch\.tv$/i,
};

export const host = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, '').toLowerCase(); } catch { return ''; } };
/** A profil-link a csatorna saját domainjén van-e (pl. TikTok-jelölt linkje tiktok.com). Sajtó / egyéb: bármely weboldal. */
export function urlFitsChannel(ch: Channel, url: string | null | undefined): boolean {
  if (!url || !/^https?:\/\//i.test(url)) return false;
  const re = DOMAIN[ch];
  return re ? re.test(host(url)) : true;
}
/** Profil-link a felhasználónévből (ha a forrásban nem volt link) – „nem ellenőrzött” jelöléssel jelenik meg. */
export function profileFromHandle(ch: Channel, handle: string): string | null {
  const h = handle.trim().replace(/^@/, '');
  if (!/^[\w.-]{2,60}$/.test(h)) return null;
  return ch === 'youtube' ? `https://www.youtube.com/@${h}` : ch === 'tiktok' ? `https://www.tiktok.com/@${h}` : ch === 'instagram' ? `https://www.instagram.com/${h}/`
    : ch === 'x' ? `https://x.com/${h}` : ch === 'twitch' ? `https://www.twitch.tv/${h}` : null;
}
export function normKey(ch: Channel, url: string | null, name: string): string {
  if (url) {
    try {
      const u = new URL(url);
      const path = u.pathname.replace(/\/+$/, '').toLowerCase();
      const hostKey = u.hostname.replace(/^(www|m)\./, '').toLowerCase();
      // sajtó / egyéb: egy oldalon több újságíró / műsor is lehet (közös „rólunk” oldal) → a név is a kulcs része
      if (ch === 'sajto' || ch === 'egyeb') return `${ch}:${hostKey}|${name.toLowerCase().replace(/[^a-z0-9áéíóöőúüű]+/g, '')}`;
      return `${ch}:${hostKey}${path}`;
    } catch { /* lent a névből */ }
  }
  return `${ch}:name:${name.toLowerCase().replace(/[^a-z0-9áéíóöőúüű]+/g, '')}`;
}

/** Szám egy idézetből: „1.2M”, „350K”, „1,234,567”, „2.5 million”, „12 ezer”. Több szám esetén az első. */
export function parseCount(quote: string): number | null {
  const m = /(\d{1,3}(?:[,\s.]\d{3})+|\d+(?:[.,]\d+)?)\s*(thousand|million|billion|millió|ezer|mio|k|m|b)?(?![a-z0-9])/i.exec(quote.replace(/ /g, ' '));
  if (!m) return null;
  let raw = m[1];
  const unit = (m[2] ?? '').toLowerCase();
  if (/^\d{1,3}([,\s.]\d{3})+$/.test(raw) && !unit) raw = raw.replace(/[,\s.]/g, '');
  else raw = raw.replace(',', '.');
  const n = Number(raw);
  if (!Number.isFinite(n)) return null;
  const mult = unit === 'k' || unit === 'thousand' || unit === 'ezer' ? 1e3 : unit === 'm' || unit === 'million' || unit === 'millió' || unit === 'mio' ? 1e6 : unit === 'b' || unit === 'billion' ? 1e9 : 1;
  return Math.round(n * mult);
}
const squash = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();
/** Követőszám ellenőrzése: az idézet szó szerint benne van a forrás szövegében, és a belőle olvasott szám egyezik (±2%). */
export function verifiedCount(value: number | null, quote: string, sourceTexts: string[]): number | null {
  if (!quote.trim()) return null;
  const qn = squash(quote);
  if (!sourceTexts.some((t) => squash(t).includes(qn))) return null;
  const parsed = parseCount(quote);
  if (parsed === null || parsed <= 0) return null;
  if (value !== null && Math.abs(value - parsed) / parsed > 0.02) return null;
  return parsed;
}
/** Kontakt ellenőrzése: az érték (e-mail / felhasználónév / link) szerepel a forrás szövegében vagy URL-jében. */
export function contactSeen(value: string, sourceTexts: string[]): boolean {
  const v = squash(value).replace(/^@/, '').replace(/^https?:\/\/(www\.)?/, '').replace(/\/+$/, '');
  return v.length >= 3 && sourceTexts.some((t) => squash(t).includes(v));
}
export const isEmail = (s: string) => /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(s.trim());

// ---------------------------------------------------------------------------------------------
/**
 * Fontossági pontszám (0–100), csatornán belül, dokumentált képlet:
 *  relevancia 40 – a célhardverhez kapcsolódó friss, forrással igazolt tartalmak száma (3 vagy több = teljes pont);
 *                  hivatalos mérésnél a minta videócímeiből a célhardverre utaló címek aránya is számít;
 *  elérés 35     – követőszám (és ahol mérhető, átlagos nézettség) log-skálán a lista legnagyobbjához képest – CSAK azonos csatornán belül;
 *  aktivitás 15  – utolsó tartalom: 30 napon belül 1, 90 napon belül 0,5, régebbi 0;
 *  nyelv 10      – a kért nyelv egyezik.
 * Hiányzó adat nem nulla: kimarad, a többi rész arányosan számít, és csökken az adatbiztonság.
 */
export type ScoreInput = { key: string; channel: Channel; relevanceCount: number; titleShare: number | null; followers: number | null; avgViews: number | null;
  lastActivity: Date | null; language: string };
export type ScoreOut = { key: string; score: number | null; confidence: 'magas' | 'kozepes' | 'alacsony'; parts: { key: string; label: string; weight: number; value: number | null }[]; why: string };
export const HW_TERMS: Record<Hardware, RegExp> = {
  vr: /\b(vr|quest|oculus|pcvr|steamvr|virtual reality|meta quest)\b/i,
  psvr: /\b(psvr ?2?|ps ?vr ?2|playstation vr)\b/i,
  pc: /\b(pc|steam|pc gaming|indie|strategy|simulation|fps|rpg)\b/i,
};

export function scoreResults(rows: ScoreInput[], o: { language: string; now?: Date }): ScoreOut[] {
  const now = o.now ?? new Date();
  const lr = (v: number | null, max: number) => (v === null ? null : v <= 0 ? 0 : Math.min(1, Math.log10(v + 1) / Math.log10(max + 1)));
  return rows.map((r) => {
    const same = rows.filter((x) => x.channel === r.channel);
    const maxF = Math.max(1, ...same.map((x) => x.followers ?? 0));
    const maxV = Math.max(1, ...same.map((x) => x.avgViews ?? 0));
    const f = lr(r.followers, maxF), v = lr(r.avgViews, maxV);
    const reach = f === null && v === null ? null : f === null ? v : v === null ? f : 0.5 * f + 0.5 * v;
    const rc = Math.min(1, r.relevanceCount / 3);
    const relevance = r.titleShare === null ? rc : 0.5 * rc + 0.5 * Math.min(1, r.titleShare * 2);
    const days = r.lastActivity ? (now.getTime() - r.lastActivity.getTime()) / 86400_000 : null;
    const activity = days === null ? null : days <= 30 ? 1 : days <= 90 ? 0.5 : 0;
    const lang = r.language ? (r.language.toLowerCase().startsWith(o.language.toLowerCase()) ? 1 : 0) : null;
    const parts = [
      { key: 'relevancia', label: 'Relevancia (célhardver, friss tartalom)', weight: 40, value: relevance },
      { key: 'eleres', label: 'Elérés (követők / nézettség, csatornán belül)', weight: 35, value: reach },
      { key: 'aktivitas', label: 'Friss aktivitás', weight: 15, value: activity },
      { key: 'nyelv', label: 'Nyelv', weight: 10, value: lang },
    ];
    const have = parts.filter((p) => p.value !== null);
    const cov = have.reduce((a, p) => a + p.weight, 0);
    const score = have.length ? Math.round((have.reduce((a, p) => a + p.weight * p.value!, 0) / cov) * 100) : null;
    const why = [
      r.relevanceCount ? `${r.relevanceCount} forrással igazolt releváns tartalom` : 'nincs forrással igazolt releváns tartalom',
      r.titleShare !== null ? `a mért videók ${Math.round(r.titleShare * 100)}%-a célhardveres` : null,
      r.followers === null ? 'követőszám nem ismert' : null,
      days !== null && days > 90 ? '90 napja nincs új tartalom' : null,
      cov < 100 ? `adatlefedettség ${cov}%` : null,
    ].filter(Boolean).join(', ');
    return { key: r.key, score, confidence: cov >= 90 ? 'magas' : cov >= 50 ? 'kozepes' : 'alacsony', parts, why };
  });
}
