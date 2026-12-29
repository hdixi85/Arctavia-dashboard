import { z } from 'zod';
import { body, route } from '@/lib/http';
import { isQaManager } from '@/lib/permissions';
import { assignWarnings, deviceFor } from '@/lib/qa-auto';
import { sendInstantly } from '@/lib/qa-instant';
import { createAssignment, myAssignments, qaInbox } from '@/lib/qa';

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const Create = z.object({
  gameId: z.string().uuid(), testerId: z.string().uuid(), dueOn: day.nullable().optional(), platform: z.string().max(40).default(''),
  build: z.string().max(120).default(''), buildUrl: z.string().max(500).default(''), brief: z.string().max(4000).default(''), retestOf: z.string().uuid().nullable().optional(), hasStory: z.boolean().optional(), force: z.boolean().default(false),
});

/** QA-beérkező (Admin/Csapattag) vagy a tesztelő saját feladatai. */
export const GET = route(async (req, u) => {
  if (isQaManager(u)) {
    const game = new URL(req.url).searchParams.get('game');
    return Response.json({ inbox: await qaInbox(u, { gameId: game && /^[0-9a-f-]{36}$/i.test(game) ? game : null }) });
  }
  return Response.json({ mine: await myAssignments(u) });
});

/** Új tesztfeladat kiosztása (Admin/Csapattag). */
export const POST = route(async (req, u) => {
  if (!isQaManager(u)) return Response.json({ error: 'Tesztfeladatot Admin vagy Csapattag oszthat ki.' }, { status: 403 });
  const b = Create.safeParse(await body(req));
  if (!b.success) return Response.json({ error: 'Hibás adatok.' }, { status: 400 });
  const { force, ...d } = b.data;
  const buildUrl = d.buildUrl.trim();
  const platform = d.platform || await deviceFor(d.gameId, d.testerId, buildUrl);
  // ha valami nem stimmel (betelt keret, nincs eszköz vagy hozzáférés), előbb megkérdezzük
  if (!force) { const warnings = await assignWarnings({ gameId: d.gameId, testerId: d.testerId, platform, buildUrl }); if (warnings.length) return Response.json({ warnings }); }
  const a = await createAssignment({ ...d, buildUrl, platform }, u);
  return Response.json({ ok: true, ...a, instant: await sendInstantly(a.id, u) });
});
