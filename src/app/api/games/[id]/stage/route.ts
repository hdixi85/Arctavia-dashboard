import { z } from 'zod';
import { setStageManual } from '@/lib/games';
import { STAGES } from '@/lib/games/util';
import { badId, body, route } from '@/lib/http';
import { stageWarning } from '@/lib/qa';

const B = z.object({ stage: z.enum(STAGES), ball: z.enum(['', 'nalunk', 'naluk', 'kulso']), nextStep: z.string().max(200).default('') });
/** Állapot kézzel – amíg nem jön új levél, az AI nem írja felül. */
export const POST = route<{ params: Promise<{ id: string }> }>(async (req, u, { params }) => {
  const { id } = await params;
  const b = B.safeParse(await body(req));
  if (badId(id) || !b.success) return Response.json({ error: 'Érvénytelen kérés.' }, { status: 400 });
  await setStageManual(id, b.data.stage, b.data.ball, b.data.nextStep, u.id);
  // 8. QA: emberi teszt nélküli döntési szakasz – egyelőre csak figyelmeztetés (nem tilt)
  return Response.json({ ok: true, warning: await stageWarning(id, b.data.stage) });
});
