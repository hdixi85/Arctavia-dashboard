import { z } from 'zod';
import { audit } from '@/lib/audit';
import { q } from '@/lib/db';
import { threadAction } from '@/lib/inbox';
import { body, route } from '@/lib/http';

const PATTERN = /^(@[a-z0-9.-]+\.[a-z]{2,}|[^@\s]+@[a-z0-9.-]+\.[a-z]{2,})$/;
const B = z.union([
  z.object({ pattern: z.string().max(200), category: z.enum(['tajekoztato', 'normal']), threadId: z.string().uuid().optional() }),
  z.object({ removeId: z.string().uuid() }),
]);
export const GET = route(async () => Response.json({ items: await q('SELECT id, pattern, category, created_at FROM sender_rules ORDER BY pattern') }));
export const POST = route(async (req, u) => {
  const b = B.safeParse(await body(req));
  if (!b.success) return Response.json({ error: 'Érvénytelen kérés.' }, { status: 400 });
  if ('removeId' in b.data) {
    await q('DELETE FROM sender_rules WHERE id = $1', [b.data.removeId]);
    await audit({ userId: u.id, action: 'sender_rule_removed', entityType: 'settings', details: { id: b.data.removeId } });
    return Response.json({ ok: true });
  }
  const pattern = b.data.pattern.trim().toLowerCase();
  if (!PATTERN.test(pattern)) return Response.json({ error: 'Teljes e-mail-cím (nev@ceg.hu) vagy domain (@ceg.hu) kell.' }, { status: 400 });
  if (/@arctavia\.games$/.test(pattern)) return Response.json({ error: 'Saját domainre nem állítható szabály.' }, { status: 400 });
  await q(`INSERT INTO sender_rules (pattern, category, created_by) VALUES ($1,$2,$3) ON CONFLICT (pattern) DO UPDATE SET category = EXCLUDED.category`, [pattern, b.data.category, u.id]);
  await audit({ userId: u.id, action: 'sender_rule_set', entityType: 'settings', details: { pattern, category: b.data.category } });
  if (b.data.threadId) await threadAction(b.data.threadId, { type: 'category', value: b.data.category }, u.id);
  return Response.json({ ok: true });
});
