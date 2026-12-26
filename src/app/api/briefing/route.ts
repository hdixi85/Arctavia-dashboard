import { audit } from '@/lib/audit';
import { buildBriefing } from '@/lib/briefing';
import { chatRunText, maybeStartChatRun } from '@/lib/chat-run';
import { route } from '@/lib/http';

export const maxDuration = 300;
/**
 * A Ma oldal egyetlen „Frissítés most” gombja (2026-12-25: a „Van új?” és a „Frissítés most” összevonva):
 * szinkron + összefoglaló az új, válaszra váró levelekről (API-mód), külső módban a Claude-futás indítása (10 percenként max. 1). Nem küld semmit.
 */
export const POST = route(async (_req, u) => {
  let r;
  try { r = await buildBriefing(u.id); }
  catch (e) { return Response.json({ error: 'A frissítés most nem sikerült: ' + (e as Error).message.slice(0, 200) }, { status: 502 }); }
  await audit({ userId: u.id, action: 'sync_manual', entityType: 'mailbox', details: { newMessages: r.newMessages, error: r.syncError } });
  const chat = await maybeStartChatRun(u.id, fetch, { scout: true }).catch(() => ({ status: 'hiba' as const, reason: 'A Claude indítása nem sikerült.' }));
  return Response.json({ ok: true, ...r, chat: { status: chat.status, text: chatRunText(chat) } });
});
