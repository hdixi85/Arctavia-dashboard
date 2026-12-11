import { z } from 'zod';
import { body, route } from '@/lib/http';
import { baseUrl } from '@/lib/mail/gmail-oauth';
import { checkSlackChannel, mapSlackUser, saveSlackChannel, sendSlackTest, setSlackLive, setSlackPaused, slackAdminView } from '@/lib/slack/admin';
import { retryOutbox } from '@/lib/slack/outbox';

const B = z.discriminatedUnion('action', [
  z.object({ action: z.literal('channel'), channelId: z.string().max(20) }),
  z.object({ action: z.literal('check') }),
  z.object({ action: z.literal('live'), live: z.boolean() }),
  z.object({ action: z.literal('pause'), paused: z.boolean() }),
  z.object({ action: z.literal('test') }),
  z.object({ action: z.literal('retry'), id: z.string().uuid() }),
  z.object({ action: z.literal('map'), userId: z.string().uuid(), slackUserId: z.string().max(20).nullable() }),
]);

/** Integrációk > Slack – csak Admin. */
export const GET = route(async () => Response.json(await slackAdminView(), { headers: { 'cache-control': 'no-store' } }), { admin: true });

export const POST = route(async (req, u) => {
  const b = B.safeParse(await body(req));
  if (!b.success) return Response.json({ error: 'Hibás kérés.' }, { status: 400 });
  const a = b.data;
  switch (a.action) {
    case 'channel': await saveSlackChannel(a.channelId, baseUrl(req), u.id); break;
    case 'check': return Response.json(await checkSlackChannel(u.id));
    case 'live': await setSlackLive(a.live, u.id); break;
    case 'pause': await setSlackPaused(a.paused, u.id); break;
    case 'test': await sendSlackTest(u.id); break;
    case 'retry': if (!(await retryOutbox(a.id, u.id))) return Response.json({ error: 'Ez a tétel nem küldhető újra.' }, { status: 409 }); break;
    case 'map': await mapSlackUser(a.userId, a.slackUserId, u.id); break;
  }
  return Response.json({ ok: true });
}, { admin: true });
