import { authIngest } from '@/lib/ingest';
import { ingestSuggestions, MAX_SUGGESTIONS, openSuggestRequests, SuggestIngest } from '@/lib/games/competitor-suggest';

/**
 * Hasonló versenytárs javaslata (leírás 7.1) – csak betöltési kulccsal (külső AI mód). GET: a nyitott kérések (a saját játék, a mostani
 * versenytársak, a korábbi javaslatok) + a szabályok. POST: javaslatok bolti linkkel és indoklással – az app ellenőriz, és csak
 * JAVASLATKÉNT menti; versenytárs csak emberi elfogadással lesz.
 */
const RULES = [
  'Csak megjelent vagy nyilvános bolti oldallal rendelkező játékot javasolj, amely műfajban, játékmenetben, platformban (VR / Quest) és üzleti modellben hasonlít.',
  'A url a játék Steam- (store.steampowered.com/app/<id>) vagy Meta Quest-bolti oldala (meta.com/experiences/<id>) legyen – csak olyan linket adj, amelyet a keresésben ténylegesen láttál.',
  'A reason 1–2 mondat magyarul: miért hasonló (műfaj, játékmenet, platform, ár) – szám csak akkor, ha a bolti oldalon láttad.',
  'Ne javasold újra a previousSuggestions-ben szereplőt (az elutasítottat sem), és ne a mostani versenytársakat.',
  `Kérésenként legfeljebb ${MAX_SUGGESTIONS} javaslat; ha nincs megfelelő, üres listát küldj note-tal.`,
  'A javaslat NEM kerül a versenytársak közé: ember dönt. Senkivel ne lépj kapcsolatba.',
];
export async function GET(req: Request) {
  const a = await authIngest(req);
  if (a instanceof Response) return a;
  return Response.json({ requests: await openSuggestRequests(), rules: RULES, submit: '/api/ingest/competitor-suggestions' });
}

export async function POST(req: Request) {
  const a = await authIngest(req);
  if (a instanceof Response) return a;
  const b = SuggestIngest.safeParse(await req.json().catch(() => null));
  if (!b.success) return Response.json({ error: 'Hibás formátum.', details: b.error.issues.slice(0, 5).map((i) => `${i.path.join('.')}: ${i.message}`) }, { status: 400 });
  const r = await ingestSuggestions(b.data, a.keyId);
  return Response.json(r, { status: r.ok ? 200 : 422 });
}
