/**
 * A bejövő levél saját része, az idézett korábbi levelek nélkül (QA 2026-12-18): a „> …” sorok és az „On … wrote:” / „… írta:” utáni rész
 * a mi korábbi levelünket is tartalmazhatja – az ott lévő szó nem a partner mostani kérése.
 */
export function stripQuoted(text: string): string {
  // csak az idézett („> …”) sorok és az idézet fejléce („On … wrote:”, „… írta:”) marad ki – a partner idézet alá írt saját szövege és a
  // továbbított levél (nincs „>” jel) megmarad, hogy abban a jogi / pénzügyi szó továbbra is megállítsa a küldést
  const lines = text.split(/\r?\n/);
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (/^\s*>/.test(l)) continue;
    if (/^\s*on\s.{0,200}wrote:\s*$/iu.test(l) || /írta:\s*$/iu.test(l)) continue;
    if (/^\s*on\s.{0,200}$/iu.test(l) && /^\s*.{0,200}wrote:\s*$/iu.test(lines[i + 1] ?? '') && /^\s*>/.test(lines[i + 2] ?? '>')) { i++; continue; }   // több sorba tört fejléc
    out.push(l);
  }
  return out.join('\n');
}

/**
 * Megjelenítéshez (Dani 2026-12-30: „nagyon átláthatatlan”): a levél új része és alatta az idézett korábbi levelezés külön, hogy az utóbbi összecsukható legyen.
 * Semmi nem vész el: ha az idézet alá is írtak, egyben marad. A továbbított levél nem idézet.
 */
export function splitQuoted(text: string): { fresh: string; quoted: string } {
  const lines = text.split(/\r?\n/), head = (i: number) => /^\s*on\s.{0,300}wrote:\s*$/iu.test(lines[i]) || /írta:\s*$/iu.test(lines[i]) || /^\s*-{2,}\s*(original message|eredeti üzenet)\s*-{2,}\s*$/iu.test(lines[i])
    || (/^\s*on\s.{0,200}$/iu.test(lines[i]) && /wrote:\s*$/iu.test(`${lines[i + 1] ?? ''}`));
  for (let i = 0; i < lines.length; i++) {
    const h = head(i);
    if (!h && !/^\s*>/.test(lines[i])) continue;
    const rest = lines.slice(i), after = rest.slice(rest.findIndex((l) => /^\s*>/.test(l)));
    const marked = rest.some((l) => /^\s*>/.test(l));
    // „>” jelű idézet után saját szöveg is van (idézet alá írt válasz): egyben hagyjuk
    if (marked && after.some((l) => l.trim() && !/^\s*>/.test(l) && !/^\s*(on\s.*|.*wrote:|.*írta:)\s*$/iu.test(l) && l.trim() !== '--')) return { fresh: text, quoted: '' };
    const fresh = lines.slice(0, i).join('\n').trimEnd();
    return fresh.trim() ? { fresh, quoted: rest.join('\n').trim() } : { fresh: text, quoted: '' };
  }
  return { fresh: text, quoted: '' };
}
