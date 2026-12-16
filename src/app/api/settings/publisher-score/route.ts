import { body, route } from '@/lib/http';
import { savePsSettings, SettingsIn } from '@/lib/publisher-score';

/** Publisher Score küszöbök és mércék – csak admin (a mérce-javaslat bizalmas saját adatból jön). */
export const PUT = route(async (req, u) => {
  const b = SettingsIn.safeParse(await body(req));
  if (!b.success) return Response.json({ error: b.error.issues[0]?.message ?? 'Érvénytelen érték.' }, { status: 400 });
  await savePsSettings(b.data, u.id);
  return Response.json({ ok: true });
}, { admin: true });
