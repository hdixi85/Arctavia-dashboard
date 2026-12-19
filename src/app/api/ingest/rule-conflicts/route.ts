import { authIngest } from '@/lib/ingest';
import { conflictCheckForChat, ConflictIngest, ingestConflicts } from '@/lib/rule-conflicts';

/**
 * Ütköző közös szabályok (V1.8 5.2; Dani 2026-12-19: „álljon meg a küldés”) – csak betöltési kulccsal (külső AI mód).
 * GET: az aktív közös szabályok + a már ismert párok. POST: az ütköző párok, szó szerinti idézettel mindkét szabályból – az app ellenőriz.
 * Nyitott ütközésnél az érintett témákban nincs önálló küldés, amíg az admin nem dönt. Szabályt a Claude nem módosít, nem kapcsol ki.
 */
const RULES = [
  'Ütközés csak az, ha a két szabályt egyszerre nem lehet betartani ugyanannál a levélnél (pl. „mindig kérj X-et” ↔ „soha ne kérj X-et”, ugyanarra a helyzetre). Ha a hatókörük (scope) vagy a kivételük szétválasztja őket, NEM ütközés.',
  'Kiegészítő, pontosító vagy átfedő szabály nem ütközés. Ha bizonytalan vagy, ne jelezd.',
  'quoteA / quoteB: szó szerinti részlet (legalább 8 karakter) az adott szabály szövegéből vagy kivételéből; versionA / versionB: a szabály mostani verziója a companyRules listából.',
  'explanation: 1–2 mondat magyarul – mikor és miért nem tartható be egyszerre a kettő.',
  'Az alreadyKnown párokat (nyitott vagy az admin szerint „nem ütközik”, ugyanazzal a verzióval) ne küldd újra.',
  'A stamp értékét változatlanul küldd vissza. Ha nincs ütközés, üres conflicts listát küldj – így az app megjegyzi, hogy ezt az állapotot már átnézted.',
  'Szabályt NEM módosítasz és NEM kapcsolsz ki: arról az admin dönt.',
];
export async function GET(req: Request) {
  const a = await authIngest(req);
  if (a instanceof Response) return a;
  return Response.json({ ...(await conflictCheckForChat()), rules: RULES, submit: '/api/ingest/rule-conflicts' });
}

export async function POST(req: Request) {
  const a = await authIngest(req);
  if (a instanceof Response) return a;
  const b = ConflictIngest.safeParse(await req.json().catch(() => null));
  if (!b.success) return Response.json({ error: 'Hibás formátum.', details: b.error.issues.slice(0, 5).map((i) => `${i.path.join('.')}: ${i.message}`) }, { status: 400 });
  return Response.json(await ingestConflicts(b.data, a.keyId));
}
