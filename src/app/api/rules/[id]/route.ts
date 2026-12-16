import { z } from 'zod';
import { decideSuggestion, restoreRuleVersion, ruleVersions, setRuleStatus, updateRule } from '@/lib/coach';
import { badId, body, route } from '@/lib/http';

export const GET = route<{ params: Promise<{ id: string }> }>(async (_req, u, { params }) => {
  const { id } = await params;
  if (badId(id)) return Response.json({ error: 'Nincs ilyen szabály.' }, { status: 404 });
  const versions = await ruleVersions(id, u.id);
  if (!versions) return Response.json({ error: 'Nincs ilyen szabály.' }, { status: 404 });
  return Response.json({ versions });
});

const Edit = z.object({ text: z.string().max(500), scope: z.string().max(200), exceptions: z.string().max(300), expectVersion: z.number().int().positive() });
export const PUT = route<{ params: Promise<{ id: string }> }>(async (req, u, { params }) => {
  const { id } = await params;
  if (badId(id)) return Response.json({ error: 'Nincs ilyen szabály.' }, { status: 404 });
  const p = Edit.safeParse(await body(req));
  if (!p.success) return Response.json({ error: 'Érvénytelen adatok.' }, { status: 400 });
  await updateRule(id, u, p.data);
  return Response.json({ ok: true });
});

const Act = z.discriminatedUnion('action', [
  z.object({ action: z.enum(['kozos', 'sajat', 'elvet']) }),
  z.object({ action: z.enum(['aktiv', 'inaktiv']) }),
  z.object({ action: z.literal('restore'), version: z.number().int().positive() }),
]);
export const POST = route<{ params: Promise<{ id: string }> }>(async (req, u, { params }) => {
  const { id } = await params;
  if (badId(id)) return Response.json({ error: 'Nincs ilyen szabály.' }, { status: 404 });
  const p = Act.safeParse(await body(req));
  if (!p.success) return Response.json({ error: 'Érvénytelen művelet.' }, { status: 400 });
  const a = p.data;
  if (a.action === 'restore') await restoreRuleVersion(id, a.version, u);
  else if (a.action === 'aktiv' || a.action === 'inaktiv') await setRuleStatus(id, u, a.action);
  else await decideSuggestion(id, a.action, u);
  return Response.json({ ok: true });
});
