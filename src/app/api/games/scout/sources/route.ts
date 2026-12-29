import { z } from 'zod';
import { audit } from '@/lib/audit';
import { q1 } from '@/lib/db';
import { body, route } from '@/lib/http';

const B = z.object({ key: z.enum(['steam_vr', 'sq_meta', 'sq_native', 'meta_pages', 'yt_projects', 'web_projects', 'steam_released', 'quest_released', 'quest_new']), active: z.boolean(), note: z.string().trim().max(300).default('') });
/**
 * Felderítési forrás be- / kikapcsolása – csak admin. A Meta Quest- és a SideQuest-felderítés bekapcsolásához meg kell adni, kitől és mikor kaptuk
 * az engedélyt (Dani 2026-12-17: szóbeli engedély) – ez naplózódik. Bekapcsoláskor a korábbi „letiltott” jelzés törlődik.
 */
export const POST = route(async (req, u) => {
  if (u.role !== 'admin') return Response.json({ error: 'Csak admin kapcsolhatja.' }, { status: 403 });
  const b = B.safeParse(await body(req));
  if (!b.success) return Response.json({ error: 'Érvénytelen kérés.' }, { status: 400 });
  const { key, active, note } = b.data;
  // a projektkereső forrásai (YouTube hivatalos API; webkeresés) nem a Meta / SideQuest adatát kérik le → nem kell engedély-megjegyzés
  if (active && ['sq_meta', 'sq_native', 'meta_pages', 'quest_released', 'quest_new'].includes(key) && note.length < 5) return Response.json({ error: 'Írd be, kitől és mikor kaptad az engedélyt (pl. „SideQuest, szóban, 2026-12-17, Dani” vagy „Meta, szóban, 2026-12-17, Dani”).' }, { status: 400 });
  const r = await q1<{ key: string }>(`UPDATE scout_sources SET active = $2, permission_note = CASE WHEN $2 AND $3 <> '' THEN $3 ELSE permission_note END,
      enabled_by = CASE WHEN $2 THEN $4::uuid ELSE enabled_by END, enabled_at = CASE WHEN $2 THEN now() ELSE enabled_at END, blocked_at = CASE WHEN $2 THEN NULL ELSE blocked_at END
    WHERE key = $1 RETURNING key`, [key, active, note, u.id]);
  if (!r) return Response.json({ error: 'Nincs ilyen forrás.' }, { status: 404 });
  await audit({ userId: u.id, action: 'scout_source', entityType: 'scout_source', entityId: null, details: { key, active, permission: active ? note : null } });
  return Response.json({ ok: true });
});
