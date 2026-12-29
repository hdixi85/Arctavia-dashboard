import { route } from '@/lib/http';
import { fileResponse, openMailFile } from '@/lib/mail-files';
import { canSendMail } from '@/lib/permissions';

/** Levélben kapott kép / PDF megnyitása az adatlapról: /api/mail-files/<levél>:<sorszám>. Csak Admin / Csapattag. */
export const GET = route<{ params: Promise<{ id: string }> }>(async (_req, u, { params }) => {
  if (!canSendMail(u)) return Response.json({ error: 'Leveleket csak Admin és Csapattag láthat.' }, { status: 403 });
  const m = /^([0-9a-f-]{36}):(\d{1,3})$/i.exec(decodeURIComponent((await params).id));
  return fileResponse(m ? await openMailFile(m[1], Number(m[2])).catch(() => null) : null);
});
