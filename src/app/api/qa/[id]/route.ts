import { z } from 'zod';
import { badId, body, route } from '@/lib/http';
import { isAdmin, isQaManager } from '@/lib/permissions';
import { reportBrokenKey } from '@/lib/qa-key-broken';
import { approveKeyRelease, attachKey, cancelAssignment, markRedeemed, postToSlack, revealKey, reviewAssignment, saveDraft, setStory, startAssignment, submitReport } from '@/lib/qa';

const pt = z.number().int().min(0).max(10);
const txt = z.string().max(4000).default('');
const Report = z.object({
  s_gameplay: pt, s_visual: pt, s_technical: pt, s_vr: pt, s_unique: pt, s_replay: pt, s_commercial: pt, s_story: pt.nullable().optional(),
  strengths: txt, weaknesses: txt, bugs: txt, suggestions: txt, overall: txt,
  device: z.string().max(120), playtimeMin: z.number().int(), build: z.string().max(120), testedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  confirmed: z.boolean(), critical: z.boolean().default(false),
});
const B = z.discriminatedUnion('action', [
  z.object({ action: z.literal('start') }),
  z.object({ action: z.literal('reveal') }),
  z.object({ action: z.literal('redeemed') }),
  z.object({ action: z.literal('key_broken'), keyId: z.string().uuid() }),
  z.object({ action: z.literal('submit'), report: Report }),
  z.object({ action: z.literal('review'), outcome: z.enum(['reviewed', 'retest_required']), note: z.string().max(2000).default('') }),
  z.object({ action: z.literal('cancel') }),
  z.object({ action: z.literal('attach_key'), keyId: z.string().uuid().nullable() }),
  z.object({ action: z.literal('approve_key') }),
  z.object({ action: z.literal('slack_post') }),
  z.object({ action: z.literal('story'), on: z.boolean() }),
  z.object({ action: z.literal('draft'), report: Report.partial() }),
]);
const MANAGER = ['review', 'cancel', 'attach_key', 'story'], ADMIN = ['approve_key', 'slack_post'];

export const POST = route<{ params: Promise<{ id: string }> }>(async (req, u, { params }) => {
  const { id } = await params;
  const b = B.safeParse(await body(req));
  if (badId(id) || !b.success) return Response.json({ error: 'Hibás kérés – ellenőrizd, hogy minden pont 0 és 10 közötti egész szám.' }, { status: 400 });
  const a = b.data;
  if (MANAGER.includes(a.action) && !isQaManager(u)) return Response.json({ error: 'Ehhez Admin vagy Csapattag jogosultság kell.' }, { status: 403 });
  if (ADMIN.includes(a.action) && !isAdmin(u)) return Response.json({ error: 'A kulcs kiadását és a Slack-küldést csak Admin indíthatja.' }, { status: 403 });
  switch (a.action) {
    case 'start': await startAssignment(id, u); break;
    case 'reveal': return Response.json({ ok: true, ...(await revealKey(id, u)) }, { headers: { 'cache-control': 'no-store' } });
    case 'redeemed': await markRedeemed(id, u); break;
    case 'key_broken': return Response.json({ ok: true, ...(await reportBrokenKey(id, a.keyId, u)) });
    case 'submit': await submitReport(id, u, a.report); break;
    case 'review': await reviewAssignment(id, u, a.outcome, a.note); break;
    case 'story': await setStory(id, a.on, u); break;
    case 'cancel': await cancelAssignment(id, u); break;
    case 'attach_key': await attachKey(id, a.keyId, u); break;
    case 'approve_key': return Response.json({ ok: true, ...(await approveKeyRelease(id, u)) });
    case 'slack_post': return Response.json({ ok: true, ...(await postToSlack(id, u)) });
    case 'draft': return Response.json({ ok: true, ...(await saveDraft(id, u, a.report, 'app')) });
  }
  return Response.json({ ok: true });
});
