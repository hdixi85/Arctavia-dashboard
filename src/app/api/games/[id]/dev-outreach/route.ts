import { badId, route } from '@/lib/http';
import { chatRunText, maybeStartChatRun } from '@/lib/chat-run';
import { requestDevOutreach } from '@/lib/dev-outreach';

/**
 * Proaktív fejlesztő-megkeresés kérése egy „Érdekel” jelölésű felderített játékhoz (Dani 2026-12-20: „Egyelore csak admin”).
 * A Claude írja meg az első levelet – piszkozat lesz, semmi nem megy ki; küldeni az admin „Elküldöm” gombjával lehet.
 */
export const POST = route<{ params: Promise<{ id: string }> }>(async (_req, u, { params }) => {
  if (u.role !== 'admin') return Response.json({ error: 'Megkeresést egyelőre csak admin indíthat.' }, { status: 403 });
  const { id } = await params;
  if (badId(id)) return Response.json({ error: 'Érvénytelen kérés.' }, { status: 400 });
  const r = await requestDevOutreach(id, u.id);
  // a Claude-ot rögtön elindítjuk, ha be van állítva (10 percenként legfeljebb egyszer); különben a következő ütemezett futás írja meg
  const run = await maybeStartChatRun(u.id).catch(() => null);
  return Response.json({ ok: true, id: r.id, run: run ? chatRunText(run) : null });
});
