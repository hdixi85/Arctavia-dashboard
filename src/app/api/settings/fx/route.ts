import { body, route } from '@/lib/http';
import { FxIn, setFx } from '@/lib/fx';

/** USD/HUF árfolyam (a döntés alapdevizája USD) – csak admin; az előző érték megmarad (előzmény). */
export const PUT = route(async (req, u) => {
  const b = FxIn.safeParse(await body(req));
  if (!b.success) return Response.json({ error: 'Érvénytelen árfolyam (1 USD = ? Ft), dátum vagy forrás.' }, { status: 400 });
  await setFx(b.data, u.id);
  return Response.json({ ok: true });
}, { admin: true });
