import { z } from 'zod';
import { addCompetitor, competitorView, refreshCompetitors, searchCandidates, updateCompetitor } from '@/lib/games/competitors';
import { badId, body, route } from '@/lib/http';
import { actionToTodo, decideAction, requestAnalysis } from '@/lib/games/review-analysis';
import { decideSuggestion, requestSuggestions } from '@/lib/games/competitor-suggest';

export const maxDuration = 120;

const B = z.discriminatedUnion('action', [
  z.object({ action: z.literal('kereses'), term: z.string().trim().min(2).max(100) }),
  z.object({ action: z.literal('felvetel'), url: z.string().trim().max(600).optional(), name: z.string().trim().max(120).optional() }),
  z.object({ action: z.enum(['archival', 'aktival', 'fel', 'le', 'megjegyzes']), competitorId: z.string(), note: z.string().max(300).optional() }),
  z.object({ action: z.literal('frissites') }),
  z.object({ action: z.literal('szoveges_elemzes') }),
  z.object({ action: z.literal('javaslat'), analysisId: z.string(), idx: z.number().int().min(0).max(4), status: z.enum(['elfogadva', 'elutasitva']) }),
  z.object({ action: z.literal('feladat'), analysisId: z.string(), idx: z.number().int().min(0).max(4) }),
  // hasonló versenytárs (7.1): kérés a Claude-nak; a javaslatról ember dönt (elfogadva → versenytárs)
  z.object({ action: z.literal('hasonlo_keres') }),
  z.object({ action: z.literal('hasonlo_dontes'), suggestionId: z.string(), decision: z.enum(['elfogadva', 'elutasitva']) }),
]);

/** Versenytársak (leírás 7.1): lista lekérése. */
export const GET = route<{ params: Promise<{ id: string }> }>(async (_req, _u, { params }) => {
  const { id } = await params;
  if (badId(id)) return Response.json({ error: 'Érvénytelen kérés.' }, { status: 400 });
  const v = await competitorView(id);
  return v ? Response.json(v) : Response.json({ error: 'A játék nem található.' }, { status: 404 });
});

/** Keresés (választásra), felvétel, archiválás / újraaktiválás / sorrend / megjegyzés, bolti adatok frissítése. Csak olvas a boltokból. */
export const POST = route<{ params: Promise<{ id: string }> }>(async (req, u, { params }) => {
  const { id } = await params;
  const b = B.safeParse(await body(req));
  if (badId(id) || !b.success) return Response.json({ error: 'Érvénytelen kérés.' }, { status: 400 });
  try {
    const a = b.data;
    if (a.action === 'kereses') return Response.json({ ok: true, candidates: await searchCandidates(a.term) });
    if (a.action === 'felvetel') return Response.json({ ok: true, ...(await addCompetitor(id, { url: a.url, name: a.name }, u.id)) });
    if (a.action === 'frissites') return Response.json({ ok: true, ...(await refreshCompetitors(id, u.id)) });
    if (a.action === 'szoveges_elemzes') return Response.json({ ok: true, ...(await requestAnalysis(id, u.id)) });
    if (a.action === 'hasonlo_keres') return Response.json({ ok: true, ...(await requestSuggestions(id, u.id)) });
    if (a.action === 'hasonlo_dontes') {
      if (badId(a.suggestionId)) return Response.json({ error: 'Érvénytelen kérés.' }, { status: 400 });
      return Response.json({ ok: true, ...(await decideSuggestion(id, a.suggestionId, a.decision, u.id)) });
    }
    if (a.action === 'feladat') {
      if (badId(a.analysisId)) return Response.json({ error: 'Érvénytelen kérés.' }, { status: 400 });
      return Response.json({ ok: true, ...(await actionToTodo(a.analysisId, a.idx, u.id)) });
    }
    if (a.action === 'javaslat') {
      if (badId(a.analysisId)) return Response.json({ error: 'Érvénytelen kérés.' }, { status: 400 });
      await decideAction(a.analysisId, a.idx, a.status, u.id);
      return Response.json({ ok: true });
    }
    if (badId(a.competitorId)) return Response.json({ error: 'Érvénytelen kérés.' }, { status: 400 });
    await updateCompetitor(id, a.competitorId, { action: a.action, note: a.note }, u.id);
    return Response.json({ ok: true });
  } catch (e) {
    if ((e as { code?: string })?.code) throw e;   // adatbázis-hiba: általános üzenet (nem szivárog ki belső részlet)
    return Response.json({ error: e instanceof Error ? e.message.slice(0, 200) : 'Nem sikerült.' }, { status: 400 });
  }
});
