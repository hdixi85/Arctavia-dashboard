// Hibajavítás (2026-12-13): ingyenes levelezőcím partner domainként (pl. gmail.com) minden ilyen feladótól jövő levelet
// „biztosra” ugyanahhoz a projekthez kötött. Itt: (1) a hibás domainek egyszeri kitörlése a projektekből, (2) az emiatt
// valószínűleg rosszul kapcsolt szálak listája, (3) emberi döntés: Marad / Leválasztom. Magától semmit nem választ le.
import { audit } from './audit';
import { q, q1, tx } from './db';
import { isFreeMailDomain, isTeamAddress, normEmail } from './email';
import { ConflictError } from './errors';
import { maskKeys } from './keys';

/**
 * Egyszeri (idempotens) takarítás: ahol a projekt partner domainjei között ingyenes levelező van, azt kitörli, eseményt ír a
 * projektbe, és a projekt azon szálait, amelyekben ilyen domainről jött levél, ellenőrzésre jelöli. Ha már nincs mit
 * takarítani, nem csinál semmit.
 */
export async function cleanupFreePartnerDomains(): Promise<{ projects: number; threads: number } | null> {
  const rows = await q<{ id: string; name: string; partner_domains: string[] }>(`SELECT id, name, partner_domains FROM projects WHERE cardinality(partner_domains) > 0`);
  const bad = rows.map((p) => ({ ...p, free: p.partner_domains.filter((d) => isFreeMailDomain(d)) })).filter((p) => p.free.length);
  if (!bad.length) return null;
  let threads = 0;
  for (const p of bad) {
    await tx(async (c) => {
      const keep = p.partner_domains.filter((d) => !isFreeMailDomain(d));
      await c.query(`UPDATE projects SET partner_domains = $2, updated_at = now() WHERE id = $1`, [p.id, keep]);
      // a projekt szálai, amelyekben ezekről a domainekről jött (nem csapat-) levél
      const cand = (await c.query<{ id: string; from_addr: string }>(
        `SELECT DISTINCT ON (t.id) t.id, m.from_addr FROM mail_threads t JOIN mail_messages m ON m.thread_id = t.id AND m.direction = 'in'
          WHERE t.project_id = $1 ORDER BY t.id, m.sent_at DESC`, [p.id])).rows;
      // az a szál, amelyből a projekt létrejött, nem gyanús (abból lett a projekt)
      const origin = new Set((await c.query<{ tid: string }>(
        `SELECT data->>'threadId' AS tid FROM project_events WHERE project_id = $1 AND data ? 'threadId' AND (text LIKE 'Levélből létrehozva%' OR data->>'auto' = 'true')`, [p.id])).rows.map((r) => r.tid));
      for (const t of cand) {
        const dom = normEmail(t.from_addr).split('@')[1] ?? '';
        if (origin.has(t.id) || isTeamAddress(t.from_addr) || !p.free.includes(dom)) continue;
        const r = await c.query(`INSERT INTO project_link_reviews (thread_id, project_id, domain) VALUES ($1, $2, $3) ON CONFLICT (thread_id) DO NOTHING`, [t.id, p.id, dom]);
        threads += r.rowCount ?? 0;
      }
      await c.query(`INSERT INTO project_events (project_id, kind, text, data, substantive) VALUES ($1, 'allapot', $2, $3, false)`,
        [p.id, `Partner domain törölve: ${p.free.join(', ')} – ingyenes levelezőcím, bárki írhat róla, ezért nem köthet levelet ehhez a projekthez. Az emiatt ide került levelek ellenőrzésre várnak (Projektek oldal).`,
          JSON.stringify({ removedDomains: p.free })]);
      await audit({ action: 'partner_domain_cleanup', entityType: 'project', entityId: p.id, details: { removed: p.free } }, c);
    });
  }
  return { projects: bad.length, threads };
}

export type LinkReview = { thread_id: string; subject: string; from_addr: string | null; project_id: string; project_name: string; domain: string; created_at: string };

/** Ellenőrzésre váró szálak (még nem döntött, és a szál még ugyanahhoz a projekthez tartozik). */
export async function openLinkReviews(): Promise<LinkReview[]> {
  return q<LinkReview>(
    `SELECT r.thread_id, t.subject, (SELECT m.from_addr FROM mail_messages m WHERE m.thread_id = t.id AND m.direction = 'in' ORDER BY m.sent_at DESC LIMIT 1) AS from_addr,
            r.project_id, p.name AS project_name, r.domain, r.created_at
       FROM project_link_reviews r JOIN mail_threads t ON t.id = r.thread_id JOIN projects p ON p.id = r.project_id
      WHERE r.decided_at IS NULL AND t.project_id = r.project_id AND t.hidden_at IS NULL
      ORDER BY t.last_message_at DESC NULLS LAST LIMIT 200`);
}

export async function linkReviewFor(threadId: string): Promise<LinkReview | null> {
  return (await openLinkReviews()).find((r) => r.thread_id === threadId) ?? null;
}

/** Döntés: „marad” = a kapcsolás jó; „levalaszt” = a szál kikerül a projektből (a levél és a projekt is megmarad). */
export async function decideLinkReview(threadId: string, outcome: 'marad' | 'levalaszt', userId: string | null, by: { chat?: { keyId: string; reason: string } } = {}) {
  await tx(async (c) => {
    const r = (await c.query<{ project_id: string; decided_at: string | null; subject: string; cur: string | null }>(
      `SELECT r.project_id, r.decided_at, t.subject, t.project_id AS cur FROM project_link_reviews r JOIN mail_threads t ON t.id = r.thread_id WHERE r.thread_id = $1 FOR UPDATE OF r`, [threadId])).rows[0];
    if (!r) throw new ConflictError('NOT_FOUND', 'Ehhez a levélhez nincs ellenőrzendő projektkapcsolás.');
    if (r.decided_at || r.cur !== r.project_id) throw new ConflictError('ALREADY', 'Erről már döntöttek, vagy közben máshová került – frissítsd az oldalt.');
    if (outcome === 'levalaszt') {
      await c.query(`UPDATE mail_threads SET project_id = NULL, project_suggestion = NULL, linked_at = NULL, updated_at = now() WHERE id = $1`, [threadId]);
      await c.query(`INSERT INTO project_events (project_id, user_id, kind, text, data, substantive) VALUES ($1, $2, 'level', $3, $4, false)`,
        [r.project_id, userId, `Levélszál leválasztva${by.chat ? ' (Claude, Dani kérésére)' : ''} – tévesen került ide, ingyenes levelezőcím miatt: „${r.subject}”${by.chat ? `\nIndok: ${by.chat.reason}` : ''}`, JSON.stringify({ threadId })]);
    }
    await c.query(`UPDATE project_link_reviews SET decided_at = now(), decided_by = $2, outcome = $3 WHERE thread_id = $1`, [threadId, userId, outcome === 'marad' ? 'marad' : 'levalasztva']);
    await audit({ userId, action: 'project_link_review', entityType: 'thread', entityId: threadId, details: { outcome, projectId: r.project_id, ...(by.chat ? { by: 'chat', ingestKeyId: by.chat.keyId, reason: by.chat.reason } : {}) } }, c);
  });
}

export async function openLinkReviewCount(): Promise<number> {
  return (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM project_link_reviews r JOIN mail_threads t ON t.id = r.thread_id
    WHERE r.decided_at IS NULL AND t.project_id = r.project_id AND t.hidden_at IS NULL`))?.n ?? 0;
}

/**
 * A chatnek (Claude, betöltési kulccsal): a nyitott ellenőrzések a döntéshez szükséges adatokkal – a projekt neve, kulcsszavai,
 * annak a levélnek a feladója, amelyből a projekt létrejött, és a gyanús szál feladója, tárgya, utolsó bejövő levele (rövidítve, kulcs kitakarva).
 */
export async function linkReviewsForChat() {
  const rows = await q<{ thread_id: string; subject: string; from_addr: string | null; from_name: string | null; body: string | null; project_id: string; project_name: string;
    keywords: string[]; domain: string; origin_from: string | null; origin_subject: string | null }>(
    `SELECT r.thread_id, t.subject, li.from_addr, li.from_name, li.body_text AS body, r.project_id, p.name AS project_name, p.keywords, r.domain,
            o.from_addr AS origin_from, o.subject AS origin_subject
       FROM project_link_reviews r JOIN mail_threads t ON t.id = r.thread_id JOIN projects p ON p.id = r.project_id
       LEFT JOIN LATERAL (SELECT m.from_addr, m.from_name, m.body_text FROM mail_messages m WHERE m.thread_id = t.id AND m.direction = 'in' ORDER BY m.sent_at DESC LIMIT 1) li ON true
       LEFT JOIN LATERAL (SELECT ot.subject, (SELECT m.from_addr FROM mail_messages m WHERE m.thread_id = ot.id AND m.direction = 'in' ORDER BY m.sent_at LIMIT 1) AS from_addr
           FROM project_events e JOIN mail_threads ot ON ot.id = (e.data->>'threadId')::uuid
          WHERE e.project_id = r.project_id AND e.data ? 'threadId' AND (e.text LIKE 'Levélből létrehozva%' OR e.data->>'auto' = 'true') ORDER BY e.at LIMIT 1) o ON true
      WHERE r.decided_at IS NULL AND t.project_id = r.project_id AND t.hidden_at IS NULL
      ORDER BY p.name, t.last_message_at DESC NULLS LAST LIMIT 200`);
  return rows.map((r) => ({ ...r, body: maskKeys((r.body ?? '').slice(0, 800)) }));
}
