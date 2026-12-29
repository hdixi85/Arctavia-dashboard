// E-mail-cím kezelés: normalizálás, érvényesség, listák.
const EMAIL_RE = /^[^\s@<>(),;:"\[\]]+@[^\s@<>(),;:"\[\]]+\.[A-Za-z]{2,}$/;

export function normEmail(s: string): string {
  const m = s.match(/<([^>]+)>/);
  return (m ? m[1] : s).trim().toLowerCase();
}

/**
 * Címek egy levél fejlécéből (To / Cc / Bcc). A név idézőjelben vesszőt is tartalmazhat („"Minta, Anna" <anna@…>”) – a vesszőnél csak
 * az idézőjelen és a < > jelen kívül vágunk (2026-12-28: különben a „"minta” is címzett lett, és a válasz nem ment ki).
 */
export function headerAddrs(s: string): string[] {
  const out: string[] = [];
  let cur = '', quoted = false, angle = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '\\' && quoted) { cur += ch + (s[++i] ?? ''); continue; }
    if (ch === '"' && !angle) quoted = !quoted;
    else if (ch === '<' && !quoted) angle = true;
    else if (ch === '>' && !quoted) angle = false;
    if (!quoted && !angle && (ch === ',' || ch === ';')) { out.push(cur); cur = ''; } else cur += ch;
  }
  out.push(cur);
  // csoportnév („Csapat: a@b.hu; ”) és hibás darab nem cím
  return parseAddrList(out.map((x) => (/<[^>]+>/.test(x) ? x.slice(x.lastIndexOf('<')) : x.replace(/^[^:"@]*:/, ''))).filter((x) => x.includes('@')));
}

export function isValidEmail(s: string | null | undefined): boolean {
  return !!s && EMAIL_RE.test(s.trim());
}

export function parseAddrList(s: string | string[] | null | undefined): string[] {
  const arr = Array.isArray(s) ? s : String(s ?? '').split(/[,;\s]+/);
  const out: string[] = [];
  for (const x of arr) {
    const e = normEmail(x);
    if (e && !out.includes(e)) out.push(e);
  }
  return out;
}

export function uniq(list: string[], exclude: string[] = []): string[] {
  const ex = new Set(exclude.map(normEmail));
  const out: string[] = [];
  for (const x of list) {
    const e = normEmail(x);
    if (e && !ex.has(e) && !out.includes(e)) out.push(e);
  }
  return out;
}

/** A csapat domainjei (pl. arctavia.games): innen érkező levél = a mi válaszunk. TEAM_DOMAINS felülírhatja (vesszővel). */
export const OWN_COMPANY_DOMAINS = ['xrealgames.com', 'xreal.games'];
export function teamDomains(): string[] {
  const env = (process.env.TEAM_DOMAINS ?? '').split(',').map((d) => d.trim().toLowerCase()).filter(Boolean);
  if (env.length) return env;
  const from = (process.env.MAIL_FROM_ADDRESS ?? 'info@arctavia.games').toLowerCase();
  // 2026-12-19 (Battle Chicks): a XREAL Games Kft. (saját cég) címei is a csapaté – különben a kollégáknak továbbított levél „partnernek” számított
  return [...new Set([from.split('@')[1] ?? 'arctavia.games', ...OWN_COMPANY_DOMAINS])];
}
export function isTeamAddress(addr: string): boolean {
  const d = normEmail(addr).split('@')[1] ?? '';
  return teamDomains().some((t) => d === t || d.endsWith('.' + t));
}

/**
 * Ingyenes / nyilvános levelezők (gmail, outlook, freemail …): ilyen domain nem azonosít partnert, mert bárki írhat róla.
 * Partner domain soha nem lehet ilyen (különben minden gmailes levél ugyanahhoz a projekthez kerülne).
 */
const FREE_MAIL_EXACT = new Set(['gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'live.com', 'msn.com', 'yahoo.com', 'ymail.com', 'rocketmail.com',
  'icloud.com', 'me.com', 'mac.com', 'aol.com', 'proton.me', 'pm.me', 'protonmail.com', 'protonmail.ch', 'gmx.com', 'gmx.net', 'gmx.de', 'gmx.at', 'web.de',
  'mail.com', 'mail.ru', 'inbox.ru', 'list.ru', 'bk.ru', 'yandex.ru', 'yandex.com', 'ya.ru', 'qq.com', '163.com', '126.com', 'naver.com', 'daum.net',
  'zoho.com', 'tutanota.com', 'tuta.io', 'hey.com', 'fastmail.com', 'seznam.cz', 'wp.pl', 'o2.pl', 'onet.pl', 'interia.pl', 'libero.it', 'orange.fr',
  'laposte.net', 'free.fr', 'freemail.hu', 'citromail.hu', 'vipmail.hu', 'indamail.hu', 't-online.hu', 't-online.de']);
// országos változatok, pl. gmail.co.uk, yahoo.co.jp, hotmail.fr, outlook.hu
const FREE_MAIL_BRAND = /^(gmail|googlemail|outlook|hotmail|live|yahoo|ymail|icloud|aol|protonmail|gmx|yandex|freemail|citromail)\.[a-z]{2,3}(\.[a-z]{2})?$/;

/** Egységes alak: kisbetű, „@”, „www.”, protokoll és útvonal nélkül. */
export function normDomain(s: string): string {
  return s.trim().toLowerCase().replace(/^[a-z]+:\/\//, '').replace(/^.*@/, '').replace(/^www\./, '').replace(/[/?#:].*$/, '').replace(/\.+$/, '');
}
export function isFreeMailDomain(domain: string): boolean {
  const d = normDomain(domain);
  return FREE_MAIL_EXACT.has(d) || FREE_MAIL_BRAND.test(d);
}
/** A feladó domainje a partner domainhez tartozik-e: pontos egyezés vagy aldomain (a „mail.com” NEM egyezik a „gmail.com”-mal). */
export function domainMatches(senderDomain: string, partnerDomain: string): boolean {
  const s = normDomain(senderDomain), p = normDomain(partnerDomain);
  if (!s || !p || !p.includes('.') || isFreeMailDomain(p)) return false;   // „com” és társai sem egyezhetnek mindennel
  return s === p || s.endsWith('.' + p);
}
