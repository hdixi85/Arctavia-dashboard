import { route } from '@/lib/http';
import { refreshState, requestRefresh } from '@/lib/own-refresh';

/** „Eladások frissítése” (Steam + Meta) – BIZALMAS, csak admin. GET: állapot, POST: kérés. */
export const GET = route(async () => Response.json(await refreshState()), { admin: true });
export const POST = route(async (_req, u) => Response.json(await requestRefresh(u.id)), { admin: true });
