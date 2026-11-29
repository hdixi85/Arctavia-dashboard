import { z } from 'zod';
import { q, q1 } from '@/lib/db';
import { syncInbox } from '@/lib/inbox';
import { badId, body, route } from '@/lib/http';

/** Csak demó módban: új bejövő levél szimulálása egy meglévő szálba („időközben érkezett új levél”). */
const B = z.object({ threadId: z.string().uuid(), text: z.string().max(4000).optional() });
export const POST = route(async (req) => {
  if ((process.env.MAIL_PROVIDER ?? 'demo') !== 'demo') return Response.json({ error: 'Csak demó módban érhető el.' }, { status: 403 });
  const b = B.safeParse(await body(req));
  if (!b.success || badId(b.data.threadId)) return Response.json({ error: 'Érvénytelen kérés.' }, { status: 400 });
  const t = await q1<{ provider_thread_id: string; subject: string; from_addr: string; from_name: string }>(
    `SELECT t.provider_thread_id, t.subject, m.from_addr, m.from_name FROM mail_threads t JOIN mail_messages m ON m.id = t.last_inbound_id WHERE t.id = $1`, [b.data.threadId]);
  if (!t) return Response.json({ error: 'Nincs ilyen szál.' }, { status: 404 });
  const id = 'demo-in-' + Date.now();
  await q(`INSERT INTO demo_mailbox (provider_message_id, provider_thread_id, direction, from_addr, from_name, to_addrs, subject, body_text, headers, sent_at)
           VALUES ($1,$2,'in',$3,$4,'{info@arctavia.games}',$5,$6,$7, now())`,
    [id, t.provider_thread_id, t.from_addr, t.from_name, /^re:/i.test(t.subject) ? t.subject : 'Re: ' + t.subject,
      b.data.text ?? 'Quick update: we have one more question before you reply – could you also tell us about your review timeline?', JSON.stringify({ 'Message-ID': `<${id}@demo.example>` })]);
  return Response.json(await syncInbox());
});
