import type { User } from './auth';
import { requireApiUser } from './auth';
import { ConflictError } from './errors';

/** Közös API-burkoló: hozzáférés-ellenőrzés + egységes hibakezelés. */
export function route<C = unknown>(handler: (req: Request, user: User, ctx: C) => Promise<Response>, opts: { admin?: boolean } = {}) {
  return async (req: Request, ctx: C) => {
    const u = await requireApiUser(req, opts);
    if (u instanceof Response) return u;
    try {
      return await handler(req, u, ctx);
    } catch (e) {
      if (e instanceof ConflictError || (e as Error)?.name === 'ConflictError') return Response.json({ error: (e as ConflictError).message, code: (e as ConflictError).code }, { status: 409 });
      // vészleállítás (20.): érthető üzenet, nem „szerverhiba”
      if ((e as Error)?.name === 'SendStoppedError') return Response.json({ error: (e as Error).message, code: 'STOPPED' }, { status: 409 });
      console.error(e);
      return Response.json({ error: 'Váratlan szerverhiba.' }, { status: 500 });
    }
  };
}

export async function body<T>(req: Request): Promise<T | null> {
  try { return (await req.json()) as T; } catch { return null; }
}

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function badId(id: string) { return !UUID.test(id); }
