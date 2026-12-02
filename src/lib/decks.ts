import { q } from './db';
import { mailProvider } from './mail';

/**
 * PDF pitch deckek olvasása: a játékmegkeresések / Asztalon-projektek leveleinek PDF-mellékleteiből szöveget nyerünk ki,
 * és az üzleti értékelés megkapja (a benne lévő adatok ÁLLÍTÁS-nak számítanak). Méret- és oldalkorlát; a PDF-et nem tároljuk.
 */
export const MAX_PDF_BYTES = 15 * 1024 * 1024;
export const MAX_PAGES = 40;
export const MAX_CHARS = 20000;

export async function pdfText(bytes: Uint8Array): Promise<{ text: string; pages: number }> {
  const { extractText, getDocumentProxy } = await import('unpdf');
  const pdf = await getDocumentProxy(bytes);
  const pages = pdf.numPages;
  const r = await extractText(pdf, { mergePages: false });
  const arr = (Array.isArray(r.text) ? r.text : [r.text]).slice(0, MAX_PAGES);
  const text = arr.map((t, i) => `[${i + 1}. oldal]\n${String(t).replace(/[ \t]+/g, ' ').trim()}`).join('\n\n').slice(0, MAX_CHARS);
  return { text, pages };
}

/** A worker hívja: még fel nem dolgozott PDF-mellékletek (utolsó 45 nap, csak pitch / Asztalon szálak). */
export async function decksPending(limit = 2, threadId: string | null = null): Promise<number> {
  const p = mailProvider();
  if (!p.fetchAttachment) return 0;
  const rows = await q<{ id: string; provider_message_id: string; name: string; size: number }>(`
    SELECT m.id, m.provider_message_id, a->>'name' AS name, coalesce((a->>'size')::int, 0) AS size
    FROM mail_messages m JOIN mail_threads t ON t.id = m.thread_id LEFT JOIN projects pr ON pr.id = t.project_id,
         jsonb_array_elements(m.attachments) a
    WHERE m.direction = 'in'
      AND (t.id = $2::uuid OR ($2::uuid IS NULL AND m.sent_at > now() - interval '45 days' AND t.hidden_at IS NULL
           AND (t.is_pitch OR (pr.kind = 'asztalon' AND pr.deleted_at IS NULL))))   -- kérésre (Újraértékelés) a megadott szálon mindig
      AND (lower(a->>'name') LIKE '%.pdf' OR a->>'mimeType' = 'application/pdf')
      AND NOT EXISTS (SELECT 1 FROM attachment_texts x WHERE x.message_id = m.id AND x.name = a->>'name')
    ORDER BY m.sent_at DESC LIMIT $1`, [limit, threadId]);
  let n = 0;
  for (const r of rows) {
    const save = (status: string, text = '', pages: number | null = null, error: string | null = null) =>
      q(`INSERT INTO attachment_texts (message_id, name, pages, text, status, error) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING`, [r.id, r.name, pages, text, status, error]);
    if (r.size > MAX_PDF_BYTES) { await save('kihagyva', '', null, 'Túl nagy fájl.'); continue; }
    try {
      const bytes = await p.fetchAttachment(r.provider_message_id, r.name, MAX_PDF_BYTES);
      if (!bytes) { await save('kihagyva', '', null, 'Nem tölthető le vagy túl nagy.'); continue; }
      const t = await Promise.race([pdfText(bytes), new Promise<never>((_, rej) => setTimeout(() => rej(new Error('Időtúllépés')), 30_000))]);
      await save(t.text.trim() ? 'kesz' : 'kihagyva', t.text, t.pages, t.text.trim() ? null : 'Nincs kinyerhető szöveg (pl. csak képek).');
      n++;
    } catch (e) {
      await save('hiba', '', null, (e as Error).message.slice(0, 200));
    }
  }
  return n;
}

/** A szál deckjeinek szövege (az értékeléshez). */
export async function deckTextsFor(threadId: string): Promise<{ name: string; text: string; pages: number | null }[]> {
  return q(`SELECT x.name, x.text, x.pages FROM attachment_texts x JOIN mail_messages m ON m.id = x.message_id WHERE m.thread_id = $1 AND x.status = 'kesz' ORDER BY x.created_at`, [threadId]);
}
