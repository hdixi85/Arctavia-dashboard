import { z } from 'zod';
import { audit } from './audit';
import { q, q1 } from './db';
import { ConflictError } from './errors';
import { mustProfile, notify } from './marketing-plan';
import { CHANNELS } from './marketing-plan-shared';
import { addVideo } from './marketing-video';
import { MAX_VIDEO_BYTES, UPLOAD_TYPES, uploadType } from './marketing-video-shared';
import { deleteFile, headFile, looksLikeVideo, presign, r2Ready, readRange, R2Error } from './r2';

/**
 * Videótár: a böngésző közvetlenül a tárhelyre tölt fel egy rövid életű, aláírt címre (a szerveren nem megy át a fájl).
 * A megérkezett fájlt a szerver ellenőrzi (méret, tényleg videó-e), és csak utána lesz belőle átnézésre váró videó.
 */
type Who = { id: string; role: string };
export type MediaRow = { id: string; game_id: string; key: string; name: string; content_type: string; size: string; etag: string; status: 'feltoltes' | 'kesz' | 'hiba' | 'torolve'; error: string; request: Omit<z.infer<typeof UploadInput>, 'name' | 'size' | 'type'>; created_by: string | null; created_at: string };
const PUT_S = 2 * 3600, STALE_H = 3;

export const UploadInput = z.object({
  name: z.string().trim().min(1).max(200), size: z.number().int().positive(), type: z.string().max(100).default(''),
  title: z.string().trim().min(2).max(160), channel: z.enum(CHANNELS), caption: z.string().trim().max(2000).default(''), prevId: z.string().uuid().nullable().default(null), ideaId: z.string().uuid().nullable().default(null),
});
export async function beginUpload(gameId: string, i: z.infer<typeof UploadInput>, user: Who): Promise<{ id: string; url: string; contentType: string }> {
  if (user.role !== 'admin' && user.role !== 'csapattag') throw new ConflictError('FORBIDDEN', 'Ehhez Admin vagy Csapattag jogosultság kell.');
  await mustProfile(gameId);
  if (!r2Ready()) throw new ConflictError('NO_STORE', 'A videótár még nincs beállítva (Beállítások → Marketing).');
  const type = uploadType(i.name, i.type);
  if (!type) throw new ConflictError('INVALID', 'Csak MP4, MOV vagy WebM videó tölthető fel.');
  if (i.size > MAX_VIDEO_BYTES) throw new ConflictError('INVALID', `Ez a videó túl nagy (${Math.round(i.size / 1e6)} MB). Legfeljebb ${MAX_VIDEO_BYTES / 1e6} MB lehet.`);
  const id = (await q1<{ id: string }>(`SELECT gen_random_uuid() AS id`))!.id, key = `videok/${id}.${UPLOAD_TYPES[type]}`;
  const { name, size, type: _, ...request } = i;
  const url = presign('PUT', key, PUT_S, { contentType: type });
  await q(`INSERT INTO media_files (id, game_id, key, name, content_type, size, request, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`, [id, gameId, key, name, type, size, JSON.stringify(request), user.id]);
  return { id, url, contentType: type };
}

const fail = async (m: MediaRow, error: string) => {
  await deleteFile(m.key).catch(() => {});
  await q(`UPDATE media_files SET status = 'hiba', error = $2 WHERE id = $1`, [m.id, error]);
};
/** A böngésző jelzi, hogy kész (vagy a háttérfolyamat nézi meg, ha az oldalt közben bezárták). `late`: ha nincs ott a fájl, a feltöltés lezárul hibával. */
export async function completeUpload(id: string, user: Who | null, late = false): Promise<{ videoId: string }> {
  const m = await q1<MediaRow>(`SELECT * FROM media_files WHERE id = $1`, [id]);
  if (!m) throw new ConflictError('NOT_FOUND', 'Nincs ilyen feltöltés.');
  const have = await q1<{ id: string }>(`SELECT id FROM marketing_videos WHERE file_id = $1`, [id]);
  if (have) return { videoId: have.id };
  if (m.status === 'hiba' || m.status === 'torolve') throw new ConflictError('INVALID', m.error || 'Ez a feltöltés már nem folytatható.');
  if (m.status === 'feltoltes') {
    const h = await headFile(m.key);
    if (!h) {
      if (late) await q(`UPDATE media_files SET status = 'hiba', error = 'A feltöltés félbeszakadt.' WHERE id = $1 AND status = 'feltoltes'`, [id]);
      throw new ConflictError('MISSING', 'A videó nem érkezett meg a tárhelyre. Töltsd fel újra.');
    }
    const bad = h.size > MAX_VIDEO_BYTES ? 'A feltöltött fájl túl nagy.' : h.size !== Number(m.size) ? 'A feltöltés nem lett teljes. Töltsd fel újra.' : !looksLikeVideo(await readRange(m.key, 0, Math.min(h.size, 64))) ? 'Ez a fájl nem videó (a tartalma szerint).' : null;
    if (bad) { await fail(m, bad); throw new ConflictError('INVALID', bad); }
    await q(`UPDATE media_files SET status = 'kesz', etag = $2, uploaded_at = now() WHERE id = $1 AND status = 'feltoltes'`, [id, h.etag]);
  }
  const by = user ?? { id: m.created_by ?? '', role: 'csapattag' }, r = m.request;
  try {
    let videoId: string;
    try { videoId = await addVideo(m.game_id, { kind: 'uj', fileUrl: '', assetId: null, ...r }, by, id); }
    catch (e) {      // közben levett előző változat / elvetett ötlet: a videó attól még kell
      if (!(e instanceof ConflictError) || e.code !== 'NOT_FOUND' || (!r.prevId && !r.ideaId)) throw e;
      videoId = await addVideo(m.game_id, { kind: 'uj', fileUrl: '', assetId: null, ...r, prevId: null, ideaId: null }, by, id);
    }
    await audit({ userId: by.id || null, action: 'marketing_video_uploaded', entityType: 'marketing_video', entityId: videoId, details: { size: Number(m.size) } });
    return { videoId };
  } catch (e) {
    const again = await q1<{ id: string }>(`SELECT id FROM marketing_videos WHERE file_id = $1`, [id]);   // két egyszerre érkező „kész”
    if (again) return { videoId: again.id };
    throw e;
  }
}
/** A lejátszáshoz / letöltéshez: rövid életű cím. */
export async function fileUrl(id: string, download: boolean): Promise<string> {
  const m = await q1<MediaRow>(`SELECT * FROM media_files WHERE id = $1 AND status = 'kesz'`, [id]);
  if (!m) throw new ConflictError('NOT_FOUND', 'Ez a videófájl már nincs meg.');
  return presign('GET', m.key, 3600, download ? { downloadAs: m.name } : {});
}

/** Félbemaradt feltöltések lezárása; törlés a kitétel után 90 nappal, a listáról levett videónál 30 nap után. Folyamatban lévő kitételhez tartozó fájl nem törlődik. */
export async function mediaTick(now = new Date()): Promise<{ finished: number; failed: number; deleted: number }> {
  const out = { finished: 0, failed: 0, deleted: 0 };
  if (!r2Ready()) return out;
  const stale = await q<MediaRow>(`SELECT m.* FROM media_files m WHERE (m.status = 'feltoltes' AND m.created_at < $1::timestamptz - make_interval(hours => $2))
      OR (m.status = 'kesz' AND m.uploaded_at < $1::timestamptz - interval '10 minutes' AND NOT EXISTS (SELECT 1 FROM marketing_videos v WHERE v.file_id = m.id)) ORDER BY m.created_at LIMIT 5`, [now, STALE_H]);
  for (const m of stale) {
    try { await completeUpload(m.id, null, true); out.finished++; }
    catch (e) {
      if (e instanceof R2Error) return out;          // a tárhely nem érhető el: később újra
      if (!(e instanceof ConflictError)) throw e;
      await q(`UPDATE media_files SET status = 'hiba', error = $2 WHERE id = $1 AND status IN ('feltoltes', 'kesz')`, [m.id, e.message]);
      await deleteFile(m.key).catch(() => {});
      await notify(null, '🎬 Egy videó feltöltése nem sikerült', `${m.request.title}: ${e.message}`, `/marketing/${m.game_id}?n=videok`);
      out.failed++;
    }
  }
  const old = await q<MediaRow>(`SELECT m.* FROM media_files m LEFT JOIN marketing_videos v ON v.file_id = m.id WHERE m.status = 'kesz'
      AND (m.delete_after <= $1 OR (v.archived_at < $1::timestamptz - interval '30 days')) AND NOT EXISTS (SELECT 1 FROM video_publications p WHERE p.video_id = v.id AND p.status IN ('varakozik', 'feltoltes', 'ellenorizni')) LIMIT 5`, [now]);
  for (const m of old) {
    try { await deleteFile(m.key); } catch (e) { if (e instanceof R2Error) return out; throw e; }
    await q(`UPDATE media_files SET status = 'torolve', deleted_at = $2 WHERE id = $1`, [m.id, now]);
    out.deleted++;
  }
  return out;
}
