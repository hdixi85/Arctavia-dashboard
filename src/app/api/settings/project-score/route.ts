import { body, route } from '@/lib/http';
import { getProjSettings, ProjSettingsIn, saveProjSettings } from '@/lib/project-score-db';

/** Projekt-pont súlyai és ajánlott küszöbe – csak admin (Dani 2026-12-17: „a pontozást a legvégén állítom be”). */
export const GET = route(async () => Response.json(await getProjSettings()), { admin: true });
export const PUT = route(async (req, u) => {
  const b = ProjSettingsIn.safeParse(await body(req));
  if (!b.success) return Response.json({ error: b.error.issues[0]?.message ?? 'Érvénytelen érték.' }, { status: 400 });
  await saveProjSettings(b.data, u.id);
  return Response.json({ ok: true });
}, { admin: true });
