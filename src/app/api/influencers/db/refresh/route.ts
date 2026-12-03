import { requestRefresh } from '@/lib/influencers/database';
import { route } from '@/lib/http';

/** Ingyenes frissítés indítása (YouTube / Twitch API, hírfolyamok) – a háttérfolyamat adagokban végzi. */
export const POST = route(async (_req, u) => Response.json({ ok: true, queued: await requestRefresh(u.id) }));
