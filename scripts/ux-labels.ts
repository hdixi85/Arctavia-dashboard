import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import type { Labels } from '../src/lib/ux-labels';
import { normText, textHash } from '../src/lib/ux-shared';

/**
 * A gombok olvasható neve a használhatósági listához: a forráskódból kigyűjti, melyik data-testid-hez milyen ÁLLANDÓ felirat tartozik.
 * A build végén fut (npm run build) → .next/ux-labels.json; nincs a repóban, így nem okoz ütközést. Hiba esetén a build nem áll meg: a lista az azonosítót mutatja.
 */
const BUTTONS = new Set(['button', 'a', 'Link', 'summary', 'Toggle', 'input', 'select', 'textarea']);

export function collect(code: string, file = 'x.tsx', into: Labels = { ids: {}, prefixes: {}, texts: {} }): Labels {
  const src = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  /** Állandó szövegek egy kifejezésben: 'a', busy ? 'a' : 'b', x && 'a'. A sablonszöveg (változóval) kimarad. */
  const strings = (e?: ts.Node): string[] => !e ? [] : ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e) ? [e.text]
    : ts.isParenthesizedExpression(e) ? strings(e.expression) : ts.isConditionalExpression(e) ? [...strings(e.whenTrue), ...strings(e.whenFalse)]
    : ts.isBinaryExpression(e) && e.operatorToken.kind !== ts.SyntaxKind.PlusToken ? strings(e.right) : [];
  const attr = (el: ts.JsxOpeningLikeElement, name: string) => {
    const a = el.attributes.properties.find((p): p is ts.JsxAttribute => ts.isJsxAttribute(p) && p.name.getText(src) === name);
    return a?.initializer && (ts.isJsxExpression(a.initializer) ? a.initializer.expression : a.initializer);
  };
  /** A gomb lehetséges teljes feliratai; ha változó adat is van benne, csak az állandó rész marad (azonosítóhoz jó, ellenőrzőszámhoz nem). */
  const inner = (nodes: readonly ts.JsxChild[]): { all: string[]; pure: boolean } => {
    let all = [''], pure = true;
    for (const c of nodes) {
      let opts: string[] = [''];
      if (ts.isJsxText(c)) opts = [c.text];
      else if (ts.isJsxExpression(c)) { const s = strings(c.expression); if (c.expression && (!s.length || ts.isBinaryExpression(c.expression))) pure = false; if (s.length) opts = s; }
      else if (ts.isJsxElement(c) || ts.isJsxFragment(c)) { const r = inner(c.children); opts = r.all; pure &&= r.pure; }
      all = all.flatMap((x) => opts.map((o) => x + o)).slice(0, 6);
    }
    return { all: all.map(normText), pure };
  };
  const visit = (n: ts.Node) => {
    const el = ts.isJsxElement(n) ? n.openingElement : ts.isJsxSelfClosingElement(n) ? n : null;
    if (el && BUTTONS.has(el.tagName.getText(src))) {
      const tag = el.tagName.getText(src), body = ts.isJsxElement(n) && tag !== 'select' ? inner(n.children) : { all: [], pure: true };
      const ariaNode = attr(el, 'aria-label'), aria = ariaNode && ts.isTemplateExpression(ariaNode) ? [] : strings(ariaNode), head = ariaNode && ts.isTemplateExpression(ariaNode) ? [ariaNode.head.text] : [], label = strings(attr(el, 'label'));
      const names = [...label, ...body.all, ...aria, ...head, ...strings(attr(el, 'placeholder'))].map(normText).filter((x) => /[a-zà-ű]{2}/i.test(x) && x.length <= 60);
      const id = attr(el, 'data-testid') ?? attr(el, 'testid');
      // „Küldés…” (folyamatban) helyett a gomb rendes felirata; ha kétféle lehet, mindkettő
      const calm = names.filter((x) => !x.endsWith('…')), show = [...new Set(calm.length ? calm : names)].slice(0, label.length ? 1 : body.all.length > 1 ? 2 : 1).join(' / ');
      if (show && id) {
        for (const s of strings(id)) into.ids[s] ??= show;
        if (ts.isTemplateExpression(id) && id.head.text.length > 2 && body.pure && tag !== 'select') into.prefixes[id.head.text] ??= show;
      }
      for (const t of [...aria.map(normText), ...(body.pure ? body.all : [])]) if (/[a-zà-ű]{2}/i.test(t) && t.length <= 60) into.texts[textHash(t)] = t;
    }
    ts.forEachChild(n, visit);
  };
  visit(src);
  return into;
}

export function collectAll(root = path.join(__dirname, '..', 'src')): Labels {
  const out: Labels = { ids: {}, prefixes: {}, texts: {} };
  for (const f of (readdirSync(root, { recursive: true }) as string[]).filter((x) => x.endsWith('.tsx')).sort()) collect(readFileSync(path.join(root, f), 'utf8'), f, out);
  return out;
}

if (require.main === module) {
  try {
    const l = collectAll(), dir = path.join(__dirname, '..', '.next');
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, 'ux-labels.json'), JSON.stringify(l));
    console.log(`Gombnevek a használhatósági listához: ${Object.keys(l.ids).length} azonosító, ${Object.keys(l.texts).length} felirat.`);
  } catch (e) { console.warn('A gombnevek listája nem készült el (a build ettől még jó):', (e as Error).message); }
}
