import { q } from './db';

/**
 * Dani 2026-12-16 („Építsd be”): ha a fejlesztő játszható buildet / demót küldött vagy ígért, és még senki nem próbálta ki
 * (nincs beküldött emberi QA-űrlap a játékhoz), az elutasítás nem mehet ki magától – előbb ki kell próbálni.
 * A felismerés szándékosan tág (inkább kerüljön ember elé, mint hogy kipróbálatlan játékot utasítsunk el).
 */
export const BUILD_RE = new RegExp([
  String.raw`playable[^.]{0,25}\b(build|version|demo|prototype)`,
  String.raw`\b(test|beta|alpha|demo|windows|pc|quest|android|apk|steam|vr|dev)[ -]build`,
  String.raw`\b(send|sending|sent|share|sharing|shared|attach|attached|upload|uploaded|prepare|preparing|provide)\b[^.]{0,40}\b(build|demo)\b(?!\s*(video|trailer|reel|footage|clip))`,
  String.raw`\b(build|demo)\b(?!\s*(video|trailer|reel|footage|clip))[^.]{0,40}\b(ready|attached|link|download)`,
  String.raw`\bsteam keys?\b`, String.raw`\bdownload link\b`, String.raw`itch\.io`, String.raw`\btestflight\b`, String.raw`\bapp ?lab\b`, String.raw`\bsidequest\b`,
  String.raw`\.(apk|exe)\b`,
  String.raw`játszható (build|verzió|demó|demo)`, String.raw`\bbuild(et)?\b[^.]{0,30}(küld|csatol|feltölt)`,
].join('|'), 'i');

export function mentionsBuild(text: string): boolean {
  return BUILD_RE.test(text);
}

/** A fejlesztő (csak a bejövő levelekben, a csatolmányneveket is nézve) buildet / demót / kulcsot küldött vagy ígért-e – a Publisher Score „Build” részpontjához. */
export async function buildMentioned(threadId: string): Promise<boolean> {
  const rows = await q<{ text: string }>(
    `SELECT coalesce(m.body_text, '') || E'\n' || coalesce((SELECT string_agg(a->>'name', E'\n') FROM jsonb_array_elements(m.attachments) a), '') AS text
       FROM mail_messages m WHERE m.thread_id = $1 AND m.direction = 'in'`, [threadId]);
  return rows.some((r) => mentionsBuild(r.text));
}

/** Azok a levelezések (a megadottak közül), ahol a fejlesztő buildet küldött / ígért, de a játékhoz még nincs emberi QA. */
export async function buildUntested(threadIds: string[]): Promise<Set<string>> {
  if (!threadIds.length) return new Set();
  const rows = await q<{ thread_id: string; text: string; tested: boolean }>(
    `SELECT m.thread_id, coalesce(m.body_text, '') || E'\n' || coalesce((SELECT string_agg(a->>'name', E'\n') FROM jsonb_array_elements(m.attachments) a), '') AS text,
            EXISTS (SELECT 1 FROM qa_reports r JOIN qa_assignments qa ON qa.id = r.assignment_id
                     WHERE r.game_id = t.game_id AND qa.status IN ('submitted', 'reviewed')) AS tested
       FROM mail_messages m JOIN mail_threads t ON t.id = m.thread_id
      WHERE m.thread_id = ANY($1) AND m.direction = 'in'`, [threadIds]);
  const out = new Set<string>();
  for (const r of rows) if (!r.tested && mentionsBuild(r.text)) out.add(r.thread_id);
  return out;
}
