// Hibajavítás (2026-12-13): ingyenes levelezőcím partner domainként (pl. gmail.com) minden ilyen feladótól jövő levelet
// „biztosra” ugyanahhoz a projekthez kötött. Itt: (1) a hibás domainek egyszeri kitörlése a projektekből, (2) az emiatt
// valószínűleg rosszul kapcsolt szálak listája, (3) emberi döntés: Marad / Leválasztom. Magától semmit nem választ le.
import { audit } from './audit';
import { q, q1, tx, type Tx } from './db';
import { isFreeMailDomain, isTeamAddress, normEmail } from './email';
import { ConflictError } from './errors';
import { maskKeys } from './keys';

/**
 * Az az esemény, amely a projekt LÉTREHOZÁSÁT jelzi egy levélből (kézzel vagy érdeklődő válaszunkból).
 * Az „AI-követés” állapotfrissítései NEM ilyenek: azokat a tévesen ide kötött levél is írhatta (2026-12-13: így maradt ki 2 szál).
 */
export const ORIGIN_EVENT_SQL = `(e.text LIKE 'Levélből létrehozva%' OR e.text LIKE 'AI-követés: automatikusan az Asztalra került%')`;

/**
 * A projekt azon szálai, amelyek utolsó bejövő levele a megadott (ingyenes) domainekről jött, ellenőrzésre jelölve.
 * Kivétel: a forrásszál, a forrásszál feladójától jövő további szálak, és a csapat levelei. Meglévő döntést nem ír felül.
 */
async function flagSuspects(c: Tx, projectId: string, freeDomains: string[]): Promise<number> {
  const cand = (await c.query<{ id: string; from_addr: string }>(
    `SELECT DISTINCT ON (t.id) t.id, m.from_addr FROM mail_threads t JOIN mail_messages m ON m.thread_id = t.id AND m.direction = 'in'
      WHERE t.project_id = $1 ORDER BY t.id, m.sent_at DESC`, [projectId])).rows;
  const origin = (await c.query<{ tid: string }>(
    `SELECT e.data->>'threadId' AS tid FROM project_events e WHERE e.project_id = $1 AND e.data ? 'threadId' AND ${ORIGIN_EVENT_SQL}`, [projectId])).rows.map((r) => r.tid);
  const originSenders = new Set((origin.length ? (await c.query<{ a: string }>(
    `SELECT DISTINCT lower(m.from_addr) AS a FROM mail_messages m WHERE m.thread_id = ANY($1::uuid[]) AND m.direction = 'in'`, [origin])).rows : []).map((r) => normEmail(r.a)));
  let n = 0;
  for (const t of cand) {
    const dom = normEmail(t.from_addr).split('@')[1] ?? '';
    if (origin.includes(t.id) || originSenders.has(normEmail(t.from_addr)) || isTeamAddress(t.from_addr) || !freeDomains.includes(dom)) continue;
    const r = await c.query(`INSERT INTO project_link_reviews (thread_id, project_id, domain) VALUES ($1, $2, $3) ON CONFLICT (thread_id) DO NOTHING`, [t.id, projectId, dom]);
    n += r.rowCount ?? 0;
  }
  return n;
}

/**
 * Újraellenőrzés a már takarított projekteknél (az első változat a hibás forrás-felismerés miatt kihagyott szálakat).
 * Idempotens: csak új jelölést tesz, meglévő döntést nem módosít.
 */
export async function rescanCleanedProjects(): Promise<number> {
  const ps = await q<{ project_id: string; domains: string[] }>(
    `SELECT e.project_id, array_agg(DISTINCT d) AS domains FROM project_events e, jsonb_array_elements_text(e.data->'removedDomains') d
      WHERE e.data ? 'removedDomains' GROUP BY e.project_id`);
  let n = 0;
  for (const p of ps) n += await tx((c) => flagSuspects(c, p.project_id, p.domains));
  return n;
}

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
      threads += await flagSuspects(c, p.id, p.free);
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
/**
 * A szabályalapú besorolás a szál témájának a projekt nevét írja be. Téves projektből leválasztott szálnál ez a név megmaradna,
 * és a játék-hozzárendelés ebből a névből új (rossz nevű) adatlapot csinálna – ezért töröljük (a tárgyból töltődik újra).
 */
async function clearInheritedTopic(c: Tx, threadIds: string[], projectId: string | null, extraNames: string[] = []) {
  if (!threadIds.length) return 0;
  const r = await c.query(`UPDATE mail_threads t SET topic = NULL WHERE t.id = ANY($1::uuid[]) AND t.topic IS NOT NULL
      AND (lower(trim(t.topic)) = (SELECT lower(trim(p.name)) FROM projects p WHERE p.id = $2) OR lower(trim(t.topic)) = ANY($3))`,
    [threadIds, projectId, extraNames.map((n) => n.trim().toLowerCase())]);
  return r.rowCount ?? 0;
}

/** A már leválasztott szálak örökölt témája (a javítás előtti döntésekhez; idempotens, az 5 percenkénti kör hívja). */
export async function clearDetachedTopics(): Promise<number> {
  const r = await q<{ id: string }>(`UPDATE mail_threads t SET topic = NULL FROM project_link_reviews r JOIN projects p ON p.id = r.project_id
      WHERE r.thread_id = t.id AND r.outcome = 'levalasztva' AND (t.project_id IS DISTINCT FROM r.project_id)
        AND t.topic IS NOT NULL AND lower(trim(t.topic)) = lower(trim(p.name)) RETURNING t.id`);
  return r.length;
}

export async function decideLinkReview(threadId: string, outcome: 'marad' | 'levalaszt', userId: string | null, by: { chat?: { keyId: string; reason: string } } = {}) {
  await tx(async (c) => {
    const r = (await c.query<{ project_id: string; decided_at: string | null; subject: string; cur: string | null }>(
      `SELECT r.project_id, r.decided_at, t.subject, t.project_id AS cur FROM project_link_reviews r JOIN mail_threads t ON t.id = r.thread_id WHERE r.thread_id = $1 FOR UPDATE OF r`, [threadId])).rows[0];
    if (!r) throw new ConflictError('NOT_FOUND', 'Ehhez a levélhez nincs ellenőrzendő projektkapcsolás.');
    if (r.decided_at || r.cur !== r.project_id) throw new ConflictError('ALREADY', 'Erről már döntöttek, vagy közben máshová került – frissítsd az oldalt.');
    if (outcome === 'levalaszt') {
      await c.query(`UPDATE mail_threads SET project_id = NULL, project_suggestion = NULL, linked_at = NULL, updated_at = now() WHERE id = $1`, [threadId]);
      await clearInheritedTopic(c, [threadId], r.project_id);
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
          WHERE e.project_id = r.project_id AND e.data ? 'threadId' AND ${ORIGIN_EVENT_SQL} ORDER BY e.at LIMIT 1) o ON true
      WHERE r.decided_at IS NULL AND t.project_id = r.project_id AND t.hidden_at IS NULL
      ORDER BY p.name, t.last_message_at DESC NULLS LAST LIMIT 200`);
  return rows.map((r) => ({ ...r, body: maskKeys((r.body ?? '').slice(0, 800)) }));
}

// ---------------------------------------------------------------------------------------------
// Játék-hozzárendelés: a tévesen projekthez kötött szál a projekt játékát is átvehette.
// ---------------------------------------------------------------------------------------------

/**
 * A chatnek: azok a szálak, amelyek egy érintett projekthez tartoztak / tartoznak (ellenőrzött vagy takarított projekt),
 * és van játékuk, amiről még nincs döntés. A döntéshez: a szál tárgya, feladója, utolsó bejövő levele, a játék neve és fejlesztője.
 */
export async function gameReviewsForChat() {
  const rows = await q<{ thread_id: string; subject: string; from_addr: string | null; body: string | null; game_id: string; game_name: string; developer: string;
    project_name: string | null; game_threads: number }>(
    `SELECT t.id AS thread_id, t.subject, li.from_addr, li.body_text AS body, g.id AS game_id, g.name AS game_name, g.developer, p.name AS project_name,
            (SELECT count(*)::int FROM mail_threads x WHERE x.game_id = g.id) AS game_threads
       FROM mail_threads t JOIN games g ON g.id = t.game_id LEFT JOIN projects p ON p.id = t.project_id
       LEFT JOIN LATERAL (SELECT m.from_addr, m.body_text FROM mail_messages m WHERE m.thread_id = t.id AND m.direction = 'in' ORDER BY m.sent_at DESC LIMIT 1) li ON true
      WHERE (t.id IN (SELECT thread_id FROM project_link_reviews)
             OR t.project_id IN (SELECT project_id FROM project_link_reviews)
             OR t.project_id IN (SELECT project_id FROM project_events WHERE data ? 'removedDomains'))
        AND NOT EXISTS (SELECT 1 FROM thread_game_reviews r WHERE r.thread_id = t.id AND r.game_id = t.game_id)
      ORDER BY g.name, t.last_message_at DESC NULLS LAST LIMIT 200`);
  return rows.map((r) => ({ ...r, body: maskKeys((r.body ?? '').slice(0, 800)) }));
}

/**
 * Rossz játék: a szál hozzájárulásait leszedi a játék-adatlapról, a szálat leválasztja a játékról (a háttérfolyamat újra keres),
 * és a projektet is, ha csak emiatt volt ez a játéka. Amit egy másik (megmaradó) szál is alátámaszt, az marad.
 */
/** Minden tábla, amely játékra hivatkozik, kivéve a levelekből számoltakat (pontszám, bolti pillanatkép) és a döntéseket: ha bármelyikben van sor, az adatlap nem üres. */
const GAME_REF_TABLES: [string, string][] = [['mail_threads', 'game_id'], ['projects', 'game_id'], ['game_facts', 'game_id'], ['game_links', 'game_id'], ['game_contacts', 'game_id'],
  ['campaigns', 'game_id'], ['competitor_alerts', 'game_id'], ['competitor_alerts', 'competitor_id'], ['competitor_analyses', 'game_id'], ['content_posts', 'game_id'],
  ['creator_outreach', 'game_id'], ['game_announcements', 'game_id'], ['game_competitors', 'game_id'], ['game_competitors', 'competitor_id'], ['game_finance_versions', 'game_id'],
  ['game_keys', 'game_id'], ['game_store_checks', 'game_id'], ['outreach_drafts', 'game_id'], ['qa_assignments', 'game_id'], ['qa_reports', 'game_id'],
  ['sales_imports', 'default_game'], ['sales_monthly', 'game_id'], ['store_reviews', 'game_id'], ['thread_games', 'game_id'], ['mail_image_notes', 'game_id']];

/**
 * Ha egy levélből lett adatlap már csak a levelekből számolt adatokat tartalmazza (AI-állapot, bolti pillanatkép, pontszám), és semmi más nem
 * hivatkozik rá, elrejtjük (`deleted_at`, visszaállítható); az összevonási javaslatai lezárulnak. Kézi bejegyzés, versenytárs-követés stb. → marad.
 */
async function hideEmptyGames(c: Tx, gameIds: string[]): Promise<number> {
  if (!gameIds.length) return 0;
  const r = await c.query<{ id: string }>(`UPDATE games g SET deleted_at = now(), updated_at = now() WHERE g.id = ANY($1::uuid[]) AND g.deleted_at IS NULL AND g.merged_into IS NULL AND g.origin = 'pitch'
      AND NOT EXISTS (SELECT 1 FROM games x WHERE x.merged_into = g.id)
      AND NOT EXISTS (SELECT 1 FROM game_events x WHERE x.game_id = g.id AND x.kind <> 'javitas' AND x.source_type IS DISTINCT FROM 'ai')
      ${GAME_REF_TABLES.map(([t, col]) => `AND NOT EXISTS (SELECT 1 FROM ${t} x WHERE x.${col} = g.id)`).join('\n      ')}
    RETURNING g.id`, [gameIds]);
  const ids = r.rows.map((x) => x.id);
  if (ids.length) await c.query(`UPDATE game_merge_suggestions SET status = 'elutasitva' WHERE status = 'nyitott' AND (game_a = ANY($1::uuid[]) OR game_b = ANY($1::uuid[]))`, [ids]);
  return ids.length;
}

/** Pótlás (5 percenkénti kör, idempotens): a „rossz”-nak mondott játékok közül azok, amelyek azóta kiürültek. */
export async function hideEmptiedGames(): Promise<number> {
  return tx(async (c) => hideEmptyGames(c, (await c.query<{ id: string }>(`SELECT DISTINCT r.game_id AS id FROM thread_game_reviews r JOIN games g ON g.id = r.game_id
      WHERE r.outcome = 'rossz' AND g.deleted_at IS NULL`)).rows.map((x) => x.id)));
}

async function resetThreadGame(c: Tx, threadId: string, gameId: string) {
  const ids = (await c.query<{ id: string }>(`SELECT id::text FROM mail_messages WHERE thread_id = $1`, [threadId])).rows.map((r) => r.id);
  const senders = [...new Set((await c.query<{ a: string; r: string | null }>(`SELECT from_addr AS a, reply_to AS r FROM mail_messages WHERE thread_id = $1 AND direction = 'in'`, [threadId])).rows
    .map((m) => normEmail(m.r || m.a)))];
  const others = (await c.query<{ id: string }>(`SELECT id FROM mail_threads WHERE game_id = $1 AND id <> $2`, [gameId, threadId])).rows.map((r) => r.id);
  const otherMsgs = others.length ? (await c.query<{ body: string; a: string; r: string | null; dir: string }>(
    `SELECT body_text AS body, from_addr AS a, reply_to AS r, direction AS dir FROM mail_messages WHERE thread_id = ANY($1::uuid[])`, [others])).rows : [];
  const otherText = otherMsgs.map((m) => m.body).join('\n').toLowerCase();
  const otherSenders = new Set(otherMsgs.filter((m) => m.dir === 'in').map((m) => normEmail(m.r || m.a)));
  const decks = (await c.query<{ name: string }>(`SELECT x.name FROM attachment_texts x JOIN mail_messages m ON m.id = x.message_id WHERE m.thread_id = $1`, [threadId])).rows.map((r) => r.name);
  const otherDecks = others.length ? (await c.query<{ name: string }>(`SELECT x.name FROM attachment_texts x JOIN mail_messages m ON m.id = x.message_id WHERE m.thread_id = ANY($1::uuid[])`, [others])).rows.map((r) => r.name) : [];

  const ev = await c.query(`DELETE FROM game_events WHERE game_id = $1 AND source_ref = ANY($2)`, [gameId, ids]);
  const fa = await c.query(`DELETE FROM game_facts WHERE game_id = $1 AND (source_ref = ANY($2) OR (source_type = 'deck' AND source_ref = ANY($3) AND NOT (source_ref = ANY($4))))`,
    [gameId, ids, decks, otherDecks]);
  const links = (await c.query<{ id: string; url: string }>(`SELECT id, url FROM game_links WHERE game_id = $1 AND source_type = 'email' AND source_ref = ANY($2)`, [gameId, ids])).rows
    .filter((l) => !otherText.includes(l.url.toLowerCase()));
  if (links.length) await c.query(`DELETE FROM game_links WHERE id = ANY($1::uuid[])`, [links.map((l) => l.id)]);
  const contacts = senders.filter((e) => !otherSenders.has(e));
  const co = contacts.length ? await c.query(`DELETE FROM game_contacts WHERE game_id = $1 AND email = ANY($2)`, [gameId, contacts]) : { rowCount: 0 };
  await c.query(`UPDATE mail_threads SET game_id = NULL, game_checked_message_id = NULL WHERE id = $1`, [threadId]);
  // örökölt téma: a rossz játék neve, vagy annak a projektnek a neve, ahonnan tévesen került (különben ebből a névből lesz újra „játék”)
  const gname = (await c.query<{ name: string }>(`SELECT name FROM games WHERE id = $1`, [gameId])).rows[0]?.name;
  const wrongProjects = (await c.query<{ name: string }>(`SELECT p.name FROM project_link_reviews r JOIN projects p ON p.id = r.project_id
      WHERE r.thread_id = $1 AND (r.outcome = 'levalasztva' OR r.decided_at IS NULL)`, [threadId])).rows.map((r) => r.name);
  await clearInheritedTopic(c, [threadId], null, [...(gname ? [gname] : []), ...wrongProjects]);
  await c.query(`UPDATE games SET rebuilt_key = NULL, updated_at = now() WHERE id = $1`, [gameId]);
  // a projekt játéka is ebből jött, ha a projektnek már nincs ilyen játékú szála (csak az érintett projekteknél)
  const pr = await c.query(`UPDATE projects p SET game_id = NULL WHERE p.game_id = $1
      AND (p.id IN (SELECT project_id FROM project_link_reviews) OR p.id IN (SELECT project_id FROM project_events WHERE data ? 'removedDomains'))
      AND NOT EXISTS (SELECT 1 FROM mail_threads t WHERE t.project_id = p.id AND t.game_id = $1)`, [gameId]);
  const hidden = await hideEmptyGames(c, [gameId]);
  return { events: ev.rowCount ?? 0, facts: fa.rowCount ?? 0, links: links.length, contacts: co.rowCount ?? 0, projects: pr.rowCount ?? 0, hiddenGame: hidden };
}

/**
 * Dani 2026-12-19: a nem játékról szóló üzleti ajánlat (adatlicenc, szolgáltatás) – a Claude idézettel igazolt levélfajtája szerint – nem játék:
 * ha a levél beérkezésekor már lett belőle játék-adatlap, a szálat leválasztjuk róla (a szál adatai lekerülnek), és a kiürült adatlapot elrejtjük
 * (visszaállítható; az összevonási javaslatai lezárulnak). Idempotens: a worker 5 percenként is lefuttatja (a régebbi esetekre is).
 */
export async function detachNonGameThreads(threadId: string | null = null): Promise<number> {
  const rows = await q<{ id: string; game_id: string; mail_kind: string }>(`SELECT id, game_id, mail_kind FROM mail_threads
     WHERE mail_kind IN ('adatlicenc', 'szolgaltatas') AND game_id IS NOT NULL AND ($1::uuid IS NULL OR id = $1::uuid) LIMIT 50`, [threadId]);
  let n = 0;
  for (const r of rows) {
    try {
      await decideGameReview(r.id, r.game_id, 'rossz', r.mail_kind === 'adatlicenc' ? 'Adatlicenc-ajánlat, nem játék (a Claude idézettel igazolt levélfajtája szerint).'
        : 'Szolgáltatás-ajánlat, nem játék (a Claude idézettel igazolt levélfajtája szerint).');
      n++;
    } catch { /* közben megváltozott – a következő kör újra nézi */ }
  }
  return n;
}

/** Döntés a szál játékáról (a chat Dani kérésére, vagy ember). Rossznál takarítás; mindkettő naplózva. */
export async function decideGameReview(threadId: string, gameId: string, outcome: 'jo' | 'rossz', reason: string, by: { userId?: string | null; keyId?: string } = {}) {
  return tx(async (c) => {
    const t = (await c.query<{ game_id: string | null; subject: string }>(`SELECT game_id, subject FROM mail_threads WHERE id = $1 FOR UPDATE`, [threadId])).rows[0];
    if (!t) throw new ConflictError('NOT_FOUND', 'Nincs ilyen levélszál.');
    if (t.game_id !== gameId) throw new ConflictError('CHANGED', 'A levél játéka közben megváltozott – kérd le újra a listát.');
    const g = (await c.query<{ name: string }>(`SELECT name FROM games WHERE id = $1`, [gameId])).rows[0];
    const removed: Partial<Awaited<ReturnType<typeof resetThreadGame>>> = outcome === 'rossz' ? await resetThreadGame(c, threadId, gameId) : {};
    await c.query(`INSERT INTO thread_game_reviews (thread_id, game_id, outcome, reason, removed, decided_by) VALUES ($1, $2, $3, $4, $5, $6)
      ON CONFLICT (thread_id, game_id) DO NOTHING`, [threadId, gameId, outcome, reason, JSON.stringify(removed), by.userId ?? null]);
    if (outcome === 'rossz') {
      await c.query(`INSERT INTO game_events (game_id, at, kind, text, source_type, source_ref, dedupe_key) VALUES ($1, now(), 'javitas', $2, 'kezi', $3, $4) ON CONFLICT DO NOTHING`,
        [gameId, `Levél leválasztva erről az adatlapról${by.keyId ? ' (Claude, Dani kérésére)' : ''}: „${t.subject}” – csak a téves projektkapcsolás miatt került ide. Indok: ${reason}`, threadId, `reset:${threadId}`]);
    }
    await audit({ userId: by.userId ?? null, action: 'thread_game_review', entityType: 'thread', entityId: threadId,
      details: { gameId, game: g?.name ?? null, outcome, reason, removed, ...(by.keyId ? { by: 'chat', ingestKeyId: by.keyId } : {}) } }, c);
    return removed;
  });
}
