import { audit } from '@/lib/audit';
import { chatRunText, maybeStartChatRun } from '@/lib/chat-run';
import { syncInbox } from '@/lib/inbox';
import { route } from '@/lib/http';
export const POST = route(async (_req, u) => {
  let r;
  try { r = await syncInbox(); }
  catch (e) { return Response.json({ error: 'A levelek lekérése nem sikerült: ' + (e as Error).message.slice(0, 200) }, { status: 502 }); }
  await audit({ userId: u.id, action: 'sync_manual', entityType: 'mailbox', details: r });
  // Dani (2026-12-15): kézi frissítéskor a Claude is induljon, ha van mit feldolgoznia (külső mód, 10 percenként legfeljebb egyszer)
  const chat = await maybeStartChatRun(u.id, fetch, { scout: true }).catch(() => ({ status: 'hiba' as const, reason: 'A Claude indítása nem sikerült.' }));
  return Response.json({ ...r, chat: { status: chat.status, text: chatRunText(chat) } });
});
