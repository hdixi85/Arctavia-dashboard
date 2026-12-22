import { q } from './db';
import { maskKeys } from './keys';
import { stageText } from './ps-subs';
import { psBriefs } from './publisher-score';

/**
 * „Állás” a „Rád vár” / „A Claude intézi” / „Válaszra vár” lista kártyáin (Dani 2026-12-22: „kéne, hogy mi az állás 1 mondatban”).
 *  - text: a Claude összefoglalójának első mondata – elsőként a legutóbbi levélről írt, különben a korábbi (ilyenkor stale = true).
 *    Ha még semmi nincs, az app a levelezés tényeiből ír mondatot (nem talál ki semmit).
 *  - facts: hány levél, ki írt utoljára, és hol tart a pontozás – az adatbázisból.
 */
export type ThreadStatus = { text: string; stale: boolean; facts: string };

type Row = { id: string; recap: { text?: string } | null; recap_fresh: boolean; brief: string | null; brief_fresh: boolean; n_in: number; n_out: number; last_dir: 'in' | 'out' | null };

/** Az első teljes mondat (a rövidítés és a sorszám pontja nem mondatvég); túl hosszúnál szóhatáron vágva. */
export function firstSentence(s: string, max = 240): string {
  const t = s.replace(/\s+/g, ' ').trim();
  let out = t;
  for (const m of t.matchAll(/[.!?…]["”)]?\s+(?=["„(]?[A-ZÁÉÍÓÖŐÚÜŰ])/g)) {
    const head = t.slice(0, m.index! + m[0].trimEnd().length);
    if (head.length < 20 || /(?:^|[\s(])(?:pl|kb|ill|dr|stb|ún|max|min|db|vs|Mr|Ms|Mrs|Inc|Ltd|Co|\d+|\p{Lu})\.$/u.test(head)) continue;
    out = head; break;
  }
  return out.length <= max ? out : out.slice(0, max).replace(/\s+\S*$/, '') + '…';
}

export async function statusForThreads(ids: string[]): Promise<Map<string, ThreadStatus>> {
  if (!ids.length) return new Map();
  const [rows, ps] = await Promise.all([
    q<Row>(`SELECT t.id, t.recap, (t.recap->>'messageId') IS NOT DISTINCT FROM t.last_message_id::text AS recap_fresh,
        b.data->>'summary' AS brief, coalesce(b.last_message_id = t.last_message_id, false) AS brief_fresh,
        (SELECT count(*) FROM mail_messages m WHERE m.thread_id = t.id AND m.direction = 'in')::int AS n_in,
        (SELECT count(*) FROM mail_messages m WHERE m.thread_id = t.id AND m.direction = 'out')::int AS n_out,
        (SELECT m.direction FROM mail_messages m WHERE m.id = t.last_message_id) AS last_dir
      FROM mail_threads t LEFT JOIN LATERAL (SELECT x.data, x.last_message_id FROM briefing_items x WHERE x.thread_id = t.id ORDER BY x.created_at DESC LIMIT 1) b ON true
     WHERE t.id = ANY($1::uuid[])`, [ids]),
    psBriefs(ids),
  ]);
  return new Map(rows.map((r) => {
    const brief = (r.brief ?? '').trim(), recap = (r.recap?.text ?? '').trim();
    const pick = brief && r.brief_fresh ? { s: brief, stale: false } : recap && r.recap_fresh ? { s: recap, stale: false }
      : brief ? { s: brief, stale: true } : recap ? { s: recap, stale: true } : null;
    const text = pick ? firstSentence(maskKeys(pick.s))
      : r.last_dir === 'out' ? 'Mi írtunk utoljára, a válaszukra várunk.' : r.n_out > 0 ? 'Korábban már írtunk nekik, most ők válaszoltak.' : 'Új levél, még nem írtunk nekik.';
    const facts = [`${r.n_in + r.n_out} levél`, r.last_dir === 'in' ? 'ők írtak utoljára' : r.last_dir === 'out' ? 'mi írtunk utoljára' : '', stageText(ps.get(r.id)?.stage)].filter(Boolean).join(' · ');
    return [r.id, { text, stale: pick?.stale ?? false, facts }] as const;
  }));
}
