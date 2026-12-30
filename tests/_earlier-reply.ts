import { q } from '@/lib/db';
/** Egy korábbi válaszunk a levelezésben (Dani 2026-12-30 óta az első levelünkre enyhébb szabály vonatkozik; ez a későbbi levelek szabályát ellenőrzi). */
export const earlierReply = (threadId: string) => q(`INSERT INTO mail_messages (thread_id, provider_message_id, direction, from_addr, from_name, to_addrs, cc_addrs, bcc_addrs, subject, body_text, attachments, is_automated, sent_at)
  SELECT id, 'korabbi-valaszunk-' || id, 'out', 'info@arctavia.games', '', ARRAY['partner@pelda.example'], '{}', '{}', 'x', 'Thank you, please send a Steam key.', '[]', false,
    (SELECT min(sent_at) - interval '1 day' FROM mail_messages WHERE thread_id = $1) FROM mail_threads WHERE id = $1`, [threadId]);
