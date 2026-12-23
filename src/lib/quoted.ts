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
