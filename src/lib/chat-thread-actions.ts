import { z } from 'zod';
import { q, q1 } from './db';
import { audit } from './audit';
import { threadAction } from './inbox';
import { decideInboxSpam } from './spam';
import { autoReadTick } from './auto-read';
import { ConflictError } from './errors';

/**
 * Dani kérése a chatben (2026-12-16: „Rejtsd el ha spam!”, „ugyanúgy viselkedjen, hogy nem igényel választ”): a chat (Claude) Dani KIFEJEZETT,
 * a beszélgetésben adott utasítására lezárhat egy levelezést („Nem igényel választ”) vagy spamként elrejthet. Ütemezett futásban SOHA –
 * ezért nincs a pending / howTo listában. A kulcs gazdájának aktív Admin felhasználónak kell lennie; az ő nevében, indokkal naplózva fut.
 * Levelet nem küld, a Gmailből semmit nem töröl; mindkettő visszacsinálható az appban („Visszasorolom” / Elrejtett fül → „Visszaállítás”).
 */
export const ThreadActionsIn = z.object({
  actions: z.array(z.object({
    providerThreadId: z.string().min(1).max(200),
    action: z.enum(['nem_igenyel', 'spam']),
    reason: z.string().trim().min(3).max(300),
  })).min(1).max(20),
});

export async function chatThreadActions(input: z.infer<typeof ThreadActionsIn>, keyId: string) {
  const owner = await q1<{ id: string; role: string }>(`SELECT u.id, u.role FROM ingest_keys k JOIN users u ON u.id = k.created_by WHERE k.id = $1 AND u.active`, [keyId]);
  if (!owner || owner.role !== 'admin') throw new ConflictError('NOT_ADMIN', 'Ezt csak admin kulcsával lehet (Dani utasítására).');
  const results: { providerThreadId: string; ok: boolean; error?: string }[] = [];
  for (const a of input.actions) {
    const t = await q1<{ id: string; hidden_at: string | null }>(`SELECT id, hidden_at FROM mail_threads WHERE provider_thread_id = $1`, [a.providerThreadId]);
    if (!t) { results.push({ providerThreadId: a.providerThreadId, ok: false, error: 'Ismeretlen levelezés.' }); continue; }
    if (t.hidden_at) { results.push({ providerThreadId: a.providerThreadId, ok: false, error: 'Már el van rejtve.' }); continue; }
    try {
      if (a.action === 'spam') await decideInboxSpam(t.id, true, false, owner.id);
      else await threadAction(t.id, { type: 'nem_igenyel' }, owner.id);
      await audit({ userId: owner.id, action: 'chat_thread_action', entityType: 'thread', entityId: t.id, details: { action: a.action, reason: a.reason, keyId } });
      results.push({ providerThreadId: a.providerThreadId, ok: true });
    } catch (e) {
      results.push({ providerThreadId: a.providerThreadId, ok: false, error: e instanceof ConflictError ? e.message : 'Váratlan hiba.' });
      if (!(e instanceof ConflictError)) console.error(e);
    }
  }
  const markedRead = await autoReadTick(60).catch(() => 0);
  return { results, markedRead };
}

/** csak a tesztekhez: a levelezés állapota */
export const threadState = (providerThreadId: string) =>
  q1<{ state: string; category: string; unread: boolean; spam_decided: string | null }>(`SELECT state, category, unread, spam_decided FROM mail_threads WHERE provider_thread_id = $1`, [providerThreadId]);
export const activeDrafts = async (providerThreadId: string) =>
  (await q<{ id: string }>(`SELECT d.id FROM drafts d JOIN mail_threads t ON t.id = d.thread_id WHERE t.provider_thread_id = $1 AND d.status = 'aktiv'`, [providerThreadId])).length;
