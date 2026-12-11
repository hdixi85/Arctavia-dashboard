import { signingSecret, verifySlackSignature } from '@/lib/slack/client';
import { handleInteraction } from '@/lib/slack/inbound';

export const maxDuration = 10;
/** Slack interaktivitás (gombok, modal). Aláírással védett; a választ 3 másodpercen belül adjuk. */
export async function POST(req: Request) {
  if (!signingSecret()) return Response.json({ error: 'A Slack nincs beállítva.' }, { status: 503 });
  const raw = await req.text();
  if (!verifySlackSignature(raw, req.headers.get('x-slack-request-timestamp'), req.headers.get('x-slack-signature')))
    return Response.json({ error: 'Érvénytelen aláírás.' }, { status: 401 });
  let payload: unknown;
  try { payload = JSON.parse(new URLSearchParams(raw).get('payload') ?? ''); } catch { return Response.json({ error: 'Hibás kérés.' }, { status: 400 }); }
  try {
    const out = await handleInteraction(payload as never);
    return out ? Response.json(out) : new Response(null, { status: 200 });
  } catch (e) {
    console.error('slack interakció:', (e as Error).message);
    return new Response(null, { status: 200 });   // a Slack felé nem szivárogtatunk belső hibát
  }
}
