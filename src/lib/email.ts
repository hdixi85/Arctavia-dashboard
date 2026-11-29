// E-mail-cím kezelés: normalizálás, érvényesség, listák.
const EMAIL_RE = /^[^\s@<>(),;:"\[\]]+@[^\s@<>(),;:"\[\]]+\.[A-Za-z]{2,}$/;

export function normEmail(s: string): string {
  const m = s.match(/<([^>]+)>/);
  return (m ? m[1] : s).trim().toLowerCase();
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
