import { audit } from './audit';
import { q, q1 } from './db';
import { ConflictError } from './errors';
import { isQaManager, type Who } from './permissions';

/**
 * QA 2. rész (V1.8 8.: „Rögzíthet screenshotot, videót, hibajegyet”).
 *  - Képernyőkép: csak PNG / JPEG / WebP (a fájl eleje alapján ellenőrizve, nem a név alapján), legfeljebb 2 MB, feladatonként legfeljebb 6.
 *  - Videó / hibajegy: csak https-link (pl. a tesztelő saját felvétele, hibajegy), feladatonként legfeljebb 10.
 *  - Feltölteni / törölni csak a kijelölt tesztelő tud, amíg a feladat nyitott; látni a tesztelő (a sajátját) és Admin / Csapattag.
 *  - AI-hoz nem kerül; marketingben a felvétel csak a jogok és a build / embargó ellenőrzése után használható (V1.8 8.).
 */
export const MAX_IMAGES = 6;
export const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
export const MAX_LINKS = 10;
const OPEN = ['assigned', 'in_progress'];
type U = Who & { id: string };

/** A fájl valódi típusa az első bájtok alapján (a név / a böngésző által küldött típus nem számít). */
export function imageMime(buf: Buffer): string | null {
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length >= 12 && buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  return null;
}
export function safeLink(s: string): string | null {
  const t = s.trim();
  if (t.length > 500 || /[\s<>"']/.test(t)) return null;
  try { const u = new URL(t); return u.protocol === 'https:' && u.hostname.includes('.') ? u.toString() : null; } catch { return null; }
}

async function access(assignmentId: string, u: U) {
  const a = await q1<{ tester_id: string; status: string }>(`SELECT tester_id, status FROM qa_assignments WHERE id = $1`, [assignmentId]);
  if (!a) return null;
  const mine = a.tester_id === u.id;
  if (!mine && !isQaManager(u)) return null;
  return { ...a, mine };
}

export type QaFile = { id: string; kind: 'kep' | 'video' | 'hibajegy'; name: string; size: number; url: string; note: string; created_at: Date; uploader: string | null };
export async function listFiles(assignmentId: string, u: U): Promise<QaFile[] | null> {
  if (!(await access(assignmentId, u))) return null;
  return q<QaFile>(`SELECT f.id, f.kind, f.name, f.size, f.url, f.note, f.created_at, us.name AS uploader FROM qa_files f LEFT JOIN users us ON us.id = f.uploaded_by
    WHERE f.assignment_id = $1 AND f.deleted_at IS NULL ORDER BY f.created_at`, [assignmentId]);
}

async function ownOpen(assignmentId: string, u: U) {
  const a = await access(assignmentId, u);
  if (!a || !a.mine) throw new ConflictError('FORBIDDEN', 'Csatolmányt csak a kijelölt tesztelő adhat hozzá.');
  if (!OPEN.includes(a.status)) throw new ConflictError('STATE', 'A feladat már lezárult – csatolmány nem adható hozzá és nem törölhető.');
}

export async function addImage(assignmentId: string, u: U, f: { name: string; base64: string; note?: string }) {
  await ownOpen(assignmentId, u);
  const buf = Buffer.from(f.base64, 'base64');
  if (!buf.length) throw new ConflictError('BAD_FILE', 'Üres fájl.');
  if (buf.length > MAX_IMAGE_BYTES) throw new ConflictError('TOO_BIG', 'A kép legfeljebb 2 MB lehet.');
  const mime = imageMime(buf);
  if (!mime) throw new ConflictError('BAD_TYPE', 'Csak PNG, JPEG vagy WebP kép tölthető fel.');
  const n = (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM qa_files WHERE assignment_id = $1 AND kind = 'kep' AND deleted_at IS NULL`, [assignmentId]))!.n;
  if (n >= MAX_IMAGES) throw new ConflictError('LIMIT', `Feladatonként legfeljebb ${MAX_IMAGES} kép tölthető fel.`);
  const name = f.name.replace(/[^\p{L}\p{N}._ -]/gu, '_').slice(0, 120) || 'kep';
  const r = await q1<{ id: string }>(`INSERT INTO qa_files (assignment_id, uploaded_by, kind, name, mime, size, data, note) VALUES ($1, $2, 'kep', $3, $4, $5, $6, $7) RETURNING id`,
    [assignmentId, u.id, name, mime, buf.length, buf, (f.note ?? '').slice(0, 300)]);
  await audit({ userId: u.id, action: 'qa_file_added', entityType: 'qa_assignment', entityId: assignmentId, details: { kind: 'kep', size: buf.length } });
  return { id: r!.id };
}

export async function addLink(assignmentId: string, u: U, f: { kind: 'video' | 'hibajegy'; url: string; note?: string }) {
  await ownOpen(assignmentId, u);
  const url = safeLink(f.url);
  if (!url) throw new ConflictError('BAD_URL', 'Csak https-link adható meg.');
  const n = (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM qa_files WHERE assignment_id = $1 AND kind <> 'kep' AND deleted_at IS NULL`, [assignmentId]))!.n;
  if (n >= MAX_LINKS) throw new ConflictError('LIMIT', `Feladatonként legfeljebb ${MAX_LINKS} link adható meg.`);
  const r = await q1<{ id: string }>(`INSERT INTO qa_files (assignment_id, uploaded_by, kind, url, note) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [assignmentId, u.id, f.kind, url, (f.note ?? '').slice(0, 300)]);
  await audit({ userId: u.id, action: 'qa_file_added', entityType: 'qa_assignment', entityId: assignmentId, details: { kind: f.kind } });
  return { id: r!.id };
}

export async function removeFile(assignmentId: string, fileId: string, u: U) {
  await ownOpen(assignmentId, u);
  const r = await q(`UPDATE qa_files SET deleted_at = now() WHERE id = $1 AND assignment_id = $2 AND deleted_at IS NULL RETURNING id`, [fileId, assignmentId]);
  if (!r.length) throw new ConflictError('NOT_FOUND', 'Nincs ilyen csatolmány.');
  await audit({ userId: u.id, action: 'qa_file_removed', entityType: 'qa_assignment', entityId: assignmentId, details: { fileId } });
}

/** A kép bájtjai (csak jogosultnak). null = nincs / nem láthatja (a hívó 404-et ad). */
export async function imageBytes(assignmentId: string, fileId: string, u: U): Promise<{ mime: string; data: Buffer } | null> {
  if (!(await access(assignmentId, u))) return null;
  return q1<{ mime: string; data: Buffer }>(`SELECT mime, data FROM qa_files WHERE id = $1 AND assignment_id = $2 AND kind = 'kep' AND deleted_at IS NULL`, [fileId, assignmentId]);
}
