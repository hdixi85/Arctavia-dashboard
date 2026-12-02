import { refreshDigest } from '@/lib/digest';
import { route } from '@/lib/http';

/** Tervezet készítése / frissítése a legfrissebb adatokból. NEM küld e-mailt. */
export const POST = route(async (_req, u) => Response.json({ ok: true, digest: await refreshDigest(u.id) }));
