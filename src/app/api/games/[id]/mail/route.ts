import { gameMail } from '@/lib/game-cards';
import { badId, route } from '@/lib/http';
import { hasArea } from '@/lib/permissions';

/** A játék teljes levelezése a Játékok fül kártyájához – „Leveleket csak Admin és Csapattag lát”. */
export const GET = route<{ params: Promise<{ id: string }> }>(async (_req, u, { params }) => {
  if (!hasArea(u, 'levelek')) return Response.json({ error: 'Leveleket csak Admin és Csapattag lát.' }, { status: 403 });
  const { id } = await params;
  if (badId(id)) return Response.json({ error: 'Nincs ilyen játék.' }, { status: 404 });
  return Response.json({ messages: await gameMail(id) });
});
