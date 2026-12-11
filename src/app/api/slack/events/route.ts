import { after } from 'next/server';
import { signingSecret, verifySlackSignature } from '@/lib/slack/client';
import { processInbox, storeEvent } from '@/lib/slack/inbound';

/**
 * Slack Events API (8.2). Nem belépéssel, hanem a Slack aláírásával védett (nyers body, 5 perces időablak).
 * Gyors nyugtázás (3 mp), a feldolgozás az idempotens inboxból történik (ugyanaz az event_id kétszer nem).
 */
export async function POST(req: Request) {
  if (!signingSecret()) return Response.json({ error: 'A Slack nincs beállítva.' }, { status: 503 });
  const raw = await req.text();
  if (!verifySlackSignature(raw, req.headers.get('x-slack-request-timestamp'), req.headers.get('x-slack-signature')))
    return Response.json({ error: 'Érvénytelen aláírás.' }, { status: 401 });
  let body: { type?: string; challenge?: string } & Record<string, unknown>;
  try { body = JSON.parse(raw); } catch { return Response.json({ error: 'Hibás kérés.' }, { status: 400 }); }
  if (body.type === 'url_verification') return Response.json({ challenge: String(body.challenge ?? '') });
  if (await storeEvent(body as never)) after(() => processInbox(5).catch((e) => console.error('slack inbox:', (e as Error).message)));
  return new Response(null, { status: 200 });
}
