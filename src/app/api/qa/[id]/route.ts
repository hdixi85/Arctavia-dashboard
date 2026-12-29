import { reassignTest } from '@/lib/qa-again';
import { z } from 'zod';
import { chatRunText, maybeStartChatRun } from '@/lib/chat-run';
import { badId, body, route } from '@/lib/http';
import { isAdmin, isQaManager } from '@/lib/permissions';
import { advanceAfterTest, decideAfterTest } from '@/lib/qa-decision';
import { reportBrokenKey } from '@/lib/qa-key-broken';
import { approveKeyRelease, attachKey, cancelAssignment, markRedeemed, postToSlack, revealKey, reviewAssignment, saveDraft, saveDraftFields, setDue, setStory, startAssignment, submitReport } from '@/lib/qa';

const pt = z.number().int().min(0).max(10);
const txt = z.string().max(4000).default('');
const Report = z.object({
  s_gameplay: pt, s_visual: pt, s_technical: pt, s_vr: pt, s_unique: pt, s_replay: pt, s_commercial: pt, s_story: pt.nullable().optional(),
  strengths: txt, weaknesses: txt, bugs: txt, suggestions: txt, overall: txt,
  device: z.string().max(120), playtimeMin: z.number().int(), build: z.string().max(120), testedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  confirmed: z.boolean(), critical: z.boolean().default(false),
});
const t4 = z.string().max(4000).optional();
const DraftSet = Report.omit({ confirmed: true }).partial().extend({ critical: z.boolean().optional(), strengths: t4, weaknesses: t4, bugs: t4, suggestions: t4, overall: t4 });
const B = z.discriminatedUnion('action', [
  z.object({ action: z.literal('start') }),
  z.object({ action: z.literal('reveal') }),
  z.object({ action: z.literal('redeemed') }),
  z.object({ action: z.literal('key_broken'), keyId: z.string().uuid() }),
  z.object({ action: z.literal('submit'), report: Report }),
  z.object({ action: z.literal('review'), outcome: z.enum(['reviewed', 'retest_required']), note: z.string().max(2000).default('') }),
  z.object({ action: z.literal('decide'), choice: z.enum(['javitas', 'nem_folytatjuk', 'folytatjuk', 'ujrateszt']), note: z.string().max(1000).default('') }),
  // „Továbbvisszük”: a teszt lezárása + „Kell” + Asztal + levél egy gombbal (csak Admin)
  z.object({ action: z.literal('tovabb'), note: z.string().max(1000).default('') }),
  z.object({ action: z.literal('again'), testerId: z.string().uuid().nullish(), dueOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish(), buildUrl: z.string().max(500).nullish(), note: z.string().max(1000).default(''), force: z.boolean().default(false) }),
  z.object({ action: z.literal('cancel') }),
  z.object({ action: z.literal('attach_key'), keyId: z.string().uuid().nullable() }),
  z.object({ action: z.literal('approve_key') }),
  z.object({ action: z.literal('slack_post') }),
  z.object({ action: z.literal('story'), on: z.boolean() }),
  z.object({ action: z.literal('due'), dueOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }),
  z.object({ action: z.literal('draft'), report: Report.partial() }),
  // a .partial() a hiányzó „kritikus” mezőre is beírná a „nem”-et, ezért itt külön opcionális
  z.object({ action: z.literal('draft_fields'), set: DraftSet, clear: z.array(z.enum(Object.keys(Report.shape) as [string, ...string[]])).max(30) }),
]);
const MANAGER = ['again', 'review', 'decide', 'cancel', 'attach_key', 'story', 'due'], ADMIN = ['approve_key', 'slack_post', 'tovabb'];

export const POST = route<{ params: Promise<{ id: string }> }>(async (req, u, { params }) => {
  const { id } = await params;
  const b = B.safeParse(await body(req));
  if (badId(id) || !b.success) return Response.json({ error: 'Hibás kérés – ellenőrizd, hogy minden pont 0 és 10 közötti egész szám.' }, { status: 400 });
  const a = b.data;
  if (MANAGER.includes(a.action) && !isQaManager(u)) return Response.json({ error: 'Ehhez Admin vagy Csapattag jogosultság kell.' }, { status: 403 });
  if (ADMIN.includes(a.action) && !isAdmin(u)) return Response.json({ error: a.action === 'tovabb' ? 'A „Továbbvisszük” egyben „Kell” döntés, ezt csak Admin adhatja.' : 'A kulcs kiadását és a Slack-küldést csak Admin indíthatja.' }, { status: 403 });
  switch (a.action) {
    case 'start': await startAssignment(id, u); break;
    case 'reveal': return Response.json({ ok: true, ...(await revealKey(id, u)) }, { headers: { 'cache-control': 'no-store' } });
    case 'redeemed': await markRedeemed(id, u); break;
    case 'key_broken': return Response.json({ ok: true, ...(await reportBrokenKey(id, a.keyId, u)) });
    case 'submit': await submitReport(id, u, a.report); break;
    case 'review': await reviewAssignment(id, u, a.outcome, a.note); break;
    case 'decide': {
      const r = await decideAfterTest(id, a.choice, a.note, u);
      // a levelet a Claude rögtön írja (10 percenként legfeljebb egy indítás), különben a következő ütemezett futás
      const run = r.letter ? await maybeStartChatRun(u.id).catch(() => null) : null;
      return Response.json({ ok: true, ...r, run: run ? chatRunText(run) : null });
    }
    case 'tovabb': {
      const r = await advanceAfterTest(id, a.note, u);
      const run = r.letter ? await maybeStartChatRun(u.id).catch(() => null) : null;
      return Response.json({ ok: true, ...r, run: run ? chatRunText(run) : null });
    }
    case 'again': return Response.json({ ok: true, ...(await reassignTest(id, a, u)) });
    case 'due': await setDue(id, a.dueOn, u); break;
    case 'story': await setStory(id, a.on, u); break;
    case 'cancel': await cancelAssignment(id, u); break;
    case 'attach_key': await attachKey(id, a.keyId, u); break;
    case 'approve_key': return Response.json({ ok: true, ...(await approveKeyRelease(id, u)) });
    case 'slack_post': return Response.json({ ok: true, ...(await postToSlack(id, u)) });
    case 'draft_fields': return Response.json({ ok: true, ...(await saveDraftFields(id, u, a.set, a.clear)) });
    case 'draft': return Response.json({ ok: true, ...(await saveDraft(id, u, a.report, 'app')) });
  }
  return Response.json({ ok: true });
});
