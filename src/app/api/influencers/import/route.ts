import { z } from 'zod';
import { importFile } from '@/lib/influencers/database';
import { body, route } from '@/lib/http';

export const maxDuration = 120;
const B = z.object({ hardware: z.enum(['vr', 'psvr', 'pc']), channel: z.enum(['youtube', 'tiktok', 'instagram', 'x', 'twitch', 'sajto', 'egyeb']), label: z.string().max(120).default(''),
  data: z.object({ lekeres: z.string().optional(), forrasok: z.record(z.string(), z.object({ cim: z.string(), url: z.string() })), sorok: z.array(z.record(z.string(), z.unknown())).max(1000) }) });
const BUNDLE = z.object({ csomag: z.array(B).min(1).max(30) });
/** Forrással ellenőrzött influencer-lista betöltése (a chatben gyűjtött JSON; egy lista vagy több csatornás csomag) – csak admin. */
export const POST = route(async (req, u) => {
  const raw = await body<Record<string, unknown>>(req);
  const bundle = BUNDLE.safeParse(raw);
  if (bundle.success) {
    let rows = 0, skipped = 0;
    for (const part of bundle.data.csomag) { const r = await importFile({ ...part, data: part.data as never }, u.id); rows += r.rows; skipped += r.skipped; }
    return Response.json({ ok: true, rows, skipped, parts: bundle.data.csomag.length });
  }
  const b = B.safeParse(raw);
  if (!b.success) return Response.json({ error: 'A fájl nem a várt formátumú.' }, { status: 400 });
  return Response.json({ ok: true, ...(await importFile({ ...b.data, data: b.data.data as never }, u.id)) });
}, { admin: true });
