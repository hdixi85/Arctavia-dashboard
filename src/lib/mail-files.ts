import { q1 } from './db';
import { mailProvider } from './mail';

/**
 * Levélben kapott kép / PDF megnyitása (Dani 2026-12-29: „vannak benne kepek … eladasok hasznalok stb … azok elemzese is nagyon fontos”). Nem tároljuk: kérésre a postafiókból jön.
 * Csak valódi kép (png, jpeg, gif, webp) vagy PDF, a tartalma alapján; SVG, HTML soha. Aki kéri, annak a jogosultságát a hívó ellenőrzi.
 */
export const MAX_FILE = 12 * 1024 * 1024;
/** Ennél kisebb kép aláírás-ikon vagy logó. */
export const MIN_IMAGE = 8 * 1024;
export type Att = { name: string; size?: number; mimeType?: string };
export type FileKind = 'kep' | 'pdf';

export function fileKind(a: Att): FileKind | null {
  const n = a.name.toLowerCase(), m = (a.mimeType ?? '').toLowerCase(), size = a.size ?? 0;
  if (size > MAX_FILE) return null;
  if (/\.(png|jpe?g|gif|webp)$/.test(n) || /^image\/(png|jpe?g|gif|webp)$/.test(m)) return size && size < MIN_IMAGE ? null : 'kep';
  return n.endsWith('.pdf') || m === 'application/pdf' ? 'pdf' : null;
}
export function sniff(b: Uint8Array): string | null {
  const h = Buffer.from(b.subarray(0, 12)).toString('latin1');
  if (h.startsWith('\x89PNG\r\n\x1a\n')) return 'image/png';
  if (h.startsWith('\xff\xd8\xff')) return 'image/jpeg';
  if (h.startsWith('GIF8')) return 'image/gif';
  if (h.startsWith('RIFF') && h.slice(8, 12) === 'WEBP') return 'image/webp';
  if (h.startsWith('%PDF-')) return 'application/pdf';
  return null;
}
/** null: nincs ilyen (vagy nem kép / PDF, vagy rejtett / belső levelezésé). */
export async function openMailFile(messageId: string, idx: number): Promise<{ bytes: Uint8Array; mime: string } | null> {
  const m = await q1<{ provider_message_id: string; attachments: Att[] }>(`SELECT m.provider_message_id, m.attachments FROM mail_messages m JOIN mail_threads t ON t.id = m.thread_id
    WHERE m.id = $1 AND m.direction = 'in' AND t.hidden_at IS NULL AND NOT t.internal`, [messageId]);
  const a = m?.attachments?.[idx];
  const p = mailProvider();
  if (!m || !a || !fileKind(a) || !p.fetchAttachment) return null;
  const nth = m.attachments.slice(0, idx).filter((x) => x.name === a.name).length;
  const bytes = await p.fetchAttachment(m.provider_message_id, a.name, MAX_FILE, nth);
  const mime = bytes && sniff(bytes);
  return bytes && mime ? { bytes, mime } : null;
}
export function fileResponse(f: { bytes: Uint8Array; mime: string } | null): Response {
  if (!f) return Response.json({ error: 'Ez a fájl nem nyitható meg.' }, { status: 404 });
  return new Response(Buffer.from(f.bytes), { headers: { 'content-type': f.mime, 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff', 'content-disposition': 'inline', 'content-security-policy': "default-src 'none'; sandbox" } });
}
