import { q } from './db';
import { type InboundMail, legalOrMoney } from './draft-tags';

/** A levelezések bejövő levelei a tárggyal, a mellékletek nevével és kiolvasott szövegével (levelezésenként legfeljebb az utolsó 20). */
export async function inboundMail(threadIds: string[]): Promise<InboundMail[]> {
  if (!threadIds.length) return [];
  const rows = await q<{ body: string | null; subject: string | null; names: string[] | null; docs: string[] | null }>(
    `SELECT x.body_text AS body, x.subject, (SELECT array_agg(a->>'name') FROM jsonb_array_elements(x.attachments) a) AS names,
            (SELECT array_agg(left(d.text, 60000)) FROM attachment_texts d WHERE d.message_id = x.id AND d.status = 'kesz') AS docs
       FROM (SELECT m.*, row_number() OVER (PARTITION BY m.thread_id ORDER BY m.sent_at DESC) AS rn FROM mail_messages m WHERE m.thread_id = ANY($1::uuid[]) AND m.direction = 'in') x WHERE x.rn <= 20`, [threadIds]);
  return rows.map((r) => ({ body: r.body ?? '', subject: r.subject ?? '', names: r.names ?? [], docs: r.docs ?? [] }));
}
/** Szerződés / NDA / kizárólagosság vagy pénzügyi feltétel bármelyik bejövő levélben. */
export async function legalOrMoneyInThreads(threadIds: string[]): Promise<boolean> {
  return legalOrMoney(await inboundMail(threadIds));
}
