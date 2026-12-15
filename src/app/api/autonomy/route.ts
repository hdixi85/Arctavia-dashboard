import { z } from 'zod';
import { activateCategory, answerQuestion, autonomyStatus, autoWaiting, createShadowTests, decideShadow, pauseCategory, requestCalibration, restartCategoryCount, reviewSample, setDryRun, setThresholds } from '@/lib/autonomy';
import { body, route, UUID } from '@/lib/http';

// 5.3 önállósági kapu – felhasználói műveletek (Levelek joga kell; bekapcsolás, éles küldés, küszöb, számlálás: csak admin – a lib ellenőrzi).
export const GET = route(async () => Response.json({ ...(await autonomyStatus()), waiting: await autoWaiting() }));

const Cat = z.enum(['elso_pitch', 'store_link', 'creator_rutin', 'utankovetes']);
const Act = z.discriminatedUnion('action', [
  z.object({ action: z.literal('activate'), category: Cat }),
  z.object({ action: z.literal('live'), category: Cat, on: z.boolean() }),
  z.object({ action: z.literal('pause'), category: Cat }),
  z.object({ action: z.literal('restart'), category: Cat }),
  z.object({ action: z.literal('thresholds'), value: z.unknown() }),
  z.object({ action: z.literal('shadow_create'), limit: z.number().int().min(1).max(60).default(30), focus: z.enum(['altalanos', 'creator', 'utankovetes']).default('altalanos') }),
  z.object({ action: z.literal('shadow_decide'), id: z.string().regex(UUID), verdict: z.enum(['jo', 'modositott', 'rossz']), critical: z.boolean().default(false), note: z.string().max(300).default('') }),
  z.object({ action: z.literal('calibration_request'), category: Cat }),
  z.object({ action: z.literal('calibration_answer'), id: z.string().regex(UUID), option: z.number().int().min(0).max(3).nullable() }),
  z.object({ action: z.literal('sample'), id: z.string().regex(UUID), verdict: z.enum(['jo', 'hiba', 'kritikus']) }),
]);

export const POST = route(async (req, u) => {
  const p = Act.safeParse(await body(req));
  if (!p.success) return Response.json({ error: 'Érvénytelen művelet.' }, { status: 400 });
  const a = p.data;
  switch (a.action) {
    case 'activate': await activateCategory(a.category, u); break;
    case 'live': await setDryRun(a.category, !a.on, u); break;
    case 'pause': await pauseCategory(a.category, u); break;
    case 'restart': await restartCategoryCount(a.category, u); break;
    case 'thresholds': await setThresholds(a.value, u); break;
    case 'shadow_create': return Response.json({ ok: true, created: await createShadowTests(u, a.limit, a.focus) });
    case 'shadow_decide': await decideShadow(a.id, a.verdict, a.critical, u, a.note); break;
    case 'calibration_request': await requestCalibration(a.category, u); break;
    case 'calibration_answer': return Response.json({ ok: true, ...(await answerQuestion(a.id, a.option, u)) });
    case 'sample': return Response.json({ ok: true, ...(await reviewSample(a.id, a.verdict, u)) });
  }
  return Response.json({ ok: true });
});
