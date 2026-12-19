import { authIngest } from '@/lib/ingest';
import { correctionsForChat, ingestRuleSuggestions, RuleSuggestIngest } from '@/lib/rule-suggest';

/**
 * Szabályjavaslat ismétlődő javításból (V1.8 5.2) – csak betöltési kulccsal (külső AI mód).
 * GET: az új javítások (az AI-szöveg és a kézi változat, ill. a „Mit változtassak?” utasítások) + a meglévő szabályok.
 * POST: javaslatok, mindegyik legalább 2 különböző levelezésből vett, szó szerinti bizonyítékkal – az app ellenőriz, és csak JAVASLATKÉNT
 * menti (közös szabályt csak admin kapcsol be). Levelet nem küld.
 */
const RULES = [
  'Csak akkor javasolj szabályt, ha ugyanaz a javítás legalább 2 különböző levelezésben (vagy közös utasításban) megismétlődik. Egyszeri, csak arra a levélre szóló javításból ne.',
  'evidence: minden javításhoz egy szó szerinti idézet (legalább 8 karakter). Kézi átírásnál („edit”) olyan részlet, ami CSAK az egyik változatban van (a humanText-be beírt, vagy az aiText-ből kitörölt rész); utasításnál („coach”) az utasítás szövegéből.',
  'text: rövid, általános szabály magyarul vagy angolul (ahogy a meglévők); scope: mikor érvényes (ha egy témára, a téma neve); exceptions: kivétel, ha van.',
  'Ne javasold újra, ami az existingRules között már szerepel (aktív vagy javaslat). Ha egy meglévő aktív szabálynak ellentmondana, add meg a conflictsWith-ben (ruleId, quote a meglévőből, newQuote az újból, explanation).',
  'A szabály nem írhat elő ígéretet, árat, kitalált számot, és nem írhatja felül az Arctavia kötelező szabályait.',
  'Az until értéket változatlanul küldd vissza; ha nincs javaslat, üres suggestions listát küldj – így az app megjegyzi, meddig nézted át.',
];
export async function GET(req: Request) {
  const a = await authIngest(req);
  if (a instanceof Response) return a;
  return Response.json({ ...(await correctionsForChat()), rules: RULES, submit: '/api/ingest/rule-suggestions' });
}

export async function POST(req: Request) {
  const a = await authIngest(req);
  if (a instanceof Response) return a;
  const b = RuleSuggestIngest.safeParse(await req.json().catch(() => null));
  if (!b.success) return Response.json({ error: 'Hibás formátum.', details: b.error.issues.slice(0, 5).map((i) => `${i.path.join('.')}: ${i.message}`) }, { status: 400 });
  return Response.json(await ingestRuleSuggestions(b.data, a.keyId));
}
