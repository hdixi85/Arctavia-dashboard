import { aiProvider } from './ai';
import { audit } from './audit';
import { q, q1 } from './db';
import { isFreeMailDomain, isTeamAddress } from './email';
import { ConflictError } from './errors';
import { createProject, trashProject } from './projects';
import { topicFromSubject } from './topics-util';

/** SQL-kifejezés a szál témakulcsára: kapcsolt projekt, különben a téma (vagy a tárgy) normalizálva. */
export const TOPIC_KEY_SQL = `(CASE WHEN t.project_id IS NOT NULL THEN 'p:' || t.project_id::text
  ELSE 't:' || coalesce(nullif(trim(regexp_replace(lower(coalesce(nullif(t.topic, ''), t.subject)), '[^[:alnum:]]+', ' ', 'g')), ''), 'egyeb') END)`;
const HAS_OUT = `EXISTS (SELECT 1 FROM mail_messages mo WHERE mo.thread_id = t.id AND mo.direction = 'out')`;
export const ACTIVE_DAYS = 30;

export type TopicRow = {
  key: string; name: string; project_id: string | null; project_name: string | null; ball: 'nalunk' | 'naluk';
  thread_count: number; last_at: string; people: string[]; latest_from: string; latest_out: boolean; latest_text: string;
  followup: boolean; priority: 'surgos' | 'fontos' | 'alacsony';
};

const ACTIVE_WHERE = `t.category = 'normal' AND t.hidden_at IS NULL AND t.state IN ('valaszra_var', 'megvalaszolva', 'kesobbre') AND ${HAS_OUT}
        AND t.last_message_at > now() - interval '${ACTIVE_DAYS} days'`;
/** Csak a darabszám a fül feliratához: a teljes lista (a levelek szövegével) minden Levelek-megnyitást lassított (2026-12-30). */
export async function activeTopicCount(): Promise<number> {
  return (await q1<{ n: number }>(`SELECT count(DISTINCT ${TOPIC_KEY_SQL})::int AS n FROM mail_threads t WHERE ${ACTIVE_WHERE}`))?.n ?? 0;
}

/** „Folyamatban”: olyan szálak témánként, amelyekben már válaszoltunk, és az elmúlt 30 napban mozogtak. */
export async function activeTopics(): Promise<TopicRow[]> {
  // 2026-12-21 (gyorsítás): a témánkénti „legutolsó levél / résztvevők” eddig minden csoportban a teljes levéltáblát nézte
  // (`thread_id = ANY(array_agg(...))` – index nélkül); most szálanként egyszer, indexből (thread_id, sent_at), utána témánként összesítve.
  return q<TopicRow>(`
    WITH th AS (
      SELECT t.*, ${TOPIC_KEY_SQL} AS key, lm.from_name AS lm_from, lm.direction AS lm_dir, lm.sent_at AS lm_at, lm.text AS lm_text,
             EXISTS (SELECT 1 FROM drafts d WHERE d.thread_id = t.id AND d.status = 'aktiv' AND d.source = 'utankovetes') AS fu
      FROM mail_threads t
      LEFT JOIN LATERAL (SELECT m.from_name, m.direction, m.sent_at, left(regexp_replace(left(m.body_text, 4000), '\\s+', ' ', 'g'), 220) AS text
        FROM mail_messages m WHERE m.thread_id = t.id ORDER BY m.sent_at DESC LIMIT 1) lm ON true
      WHERE ${ACTIVE_WHERE}),
    ppl AS (
      SELECT th.key, array_agg(DISTINCT split_part(m.from_name, ' ', 1)) AS people
      FROM th JOIN mail_messages m ON m.thread_id = th.id WHERE m.from_name <> '' GROUP BY th.key),
    g AS (
      SELECT th.key,
        coalesce(max(p.name), (array_agg(coalesce(nullif(th.topic, ''), th.subject) ORDER BY th.last_message_at DESC))[1]) AS name,
        max(th.project_id::text) AS project_id, max(p.name) AS project_name,
        CASE WHEN bool_or(th.state = 'valaszra_var') THEN 'nalunk' ELSE 'naluk' END AS ball,
        count(*)::int AS thread_count, max(th.last_message_at) AS last_at,
        (array_agg(th.lm_from ORDER BY th.lm_at DESC NULLS LAST))[1] AS latest_from,
        (array_agg(th.lm_dir = 'out' ORDER BY th.lm_at DESC NULLS LAST))[1] AS latest_out,
        (array_agg(th.lm_text ORDER BY th.lm_at DESC NULLS LAST))[1] AS latest_text,
        bool_or(th.fu) AS followup,
        (array_agg(th.priority ORDER BY CASE th.priority WHEN 'surgos' THEN 0 WHEN 'fontos' THEN 1 ELSE 2 END))[1] AS priority
      FROM th LEFT JOIN projects p ON p.id = th.project_id AND p.deleted_at IS NULL
      GROUP BY th.key)
    SELECT g.key, g.name, g.project_id, g.project_name, g.ball, g.thread_count, g.last_at, ppl.people,
      g.latest_from, g.latest_out, g.latest_text, g.followup, g.priority
    FROM g LEFT JOIN ppl ON ppl.key = g.key
    ORDER BY CASE WHEN g.ball = 'nalunk' THEN 0 ELSE 1 END, g.last_at DESC`);
}

/** Egy téma összes szála és összes levele időrendben. */
export async function topicDetail(key: string) {
  const threads = await q<{ id: string; subject: string; state: string; priority: string; priority_reason: string; gist: string; links: { label: string; url: string }[];
    project_id: string | null; topic: string | null; draft_id: string | null; draft_summary: string | null; draft_source: string | null; no_reply_suggested: boolean; last_message_at: string }>(`
    SELECT t.id, t.subject, t.state, t.priority, t.priority_reason, t.gist, t.links, t.project_id, t.topic, t.no_reply_suggested, t.last_message_at,
           d.id AS draft_id, d.summary AS draft_summary, d.source AS draft_source
    FROM mail_threads t LEFT JOIN drafts d ON d.thread_id = t.id AND d.status = 'aktiv'
    WHERE ${TOPIC_KEY_SQL} = $1 ORDER BY t.last_message_at DESC NULLS LAST LIMIT 30`, [key]);
  if (!threads.length) return null;
  const ids = threads.map((t) => t.id);
  const messages = await q<{ id: string; thread_id: string; direction: 'in' | 'out'; from_addr: string; from_name: string; sent_at: string; body_text: string; subject: string }>(`
    SELECT id, thread_id, direction, from_addr, from_name, sent_at, left(body_text, 4000) AS body_text, subject FROM mail_messages
    WHERE thread_id = ANY($1) ORDER BY sent_at, created_at`, [ids]);
  const project = threads[0].project_id ? await q1<{ id: string; name: string; kind: string; ball: string }>('SELECT id, name, kind, ball FROM projects WHERE id = $1 AND deleted_at IS NULL', [threads[0].project_id]) : null;
  const name = project?.name ?? (threads.find((t) => t.topic)?.topic || topicFromSubject(threads[0].subject));
  const links = [...new Map(threads.flatMap((t) => t.links ?? []).map((l) => [l.url, l])).values()].slice(0, 8);
  return { key, name, project, threads, messages, links, gist: threads.find((t) => t.gist)?.gist ?? '' };
}

export type SuggestionRow = { key: string; name: string; org: string; domain: string; thread_count: number; gist: string; answered: boolean; last_at: string; thread_ids: string[] };

/** Projektjavaslatok: témák, amelyekhez nincs projekt, nem zaj (Tájékoztató, „nem válaszolunk”), és nincsenek elvetve. */
export async function topicSuggestions(o: { /** amelyiknek már van játék-adatlapja, az a Játékok fülön van */ withoutGames?: boolean } = {}): Promise<SuggestionRow[]> {
  const rows = await q<SuggestionRow & { senders: string[] }>(`
    WITH th AS (
      SELECT t.*, ${TOPIC_KEY_SQL} AS key FROM mail_threads t
      WHERE t.project_id IS NULL AND t.category = 'normal' AND t.hidden_at IS NULL AND t.state <> 'nem_igenyel' AND NOT t.no_reply_suggested
        AND t.last_message_at > now() - interval '60 days')
    SELECT th.key, (array_agg(coalesce(nullif(th.topic, ''), th.subject) ORDER BY th.last_message_at DESC))[1] AS name,
      count(*)::int AS thread_count, max(th.last_message_at) AS last_at, array_agg(th.id::text ORDER BY th.last_message_at DESC) AS thread_ids,
      coalesce((array_agg(th.gist ORDER BY th.last_message_at DESC) FILTER (WHERE th.gist <> ''))[1], '') AS gist,
      bool_or(EXISTS (SELECT 1 FROM mail_messages mo WHERE mo.thread_id = th.id AND mo.direction = 'out')) AS answered,
      (SELECT array_agg(DISTINCT m.from_addr) FROM mail_messages m WHERE m.thread_id = ANY(array_agg(th.id)) AND m.direction = 'in') AS senders,
      '' AS org, '' AS domain
    FROM th WHERE NOT EXISTS (SELECT 1 FROM topic_dismissals d WHERE d.topic_key = th.key)
    GROUP BY th.key HAVING bool_or(th.priority <> 'alacsony')${o.withoutGames ? ` AND NOT bool_or(EXISTS (SELECT 1 FROM games g WHERE g.id = th.game_id AND g.deleted_at IS NULL))` : ''}   -- csak alacsony prioritású (pl. kulcskérés) témából nem javasolunk projektet
    ORDER BY max(th.last_message_at) DESC LIMIT 30`);
  // ha már van ilyen nevű projekt, ne javasoljuk újra (a szálat kézzel lehet hozzákapcsolni)
  const names = new Set((await q<{ n: string }>(`SELECT lower(name) AS n FROM projects WHERE deleted_at IS NULL`)).map((x) => x.n));
  return rows.filter((r) => !names.has(topicFromSubject(r.name, r.name).toLowerCase())).map(({ senders, ...r }) => {
    const ext = (senders ?? []).find((a) => !isTeamAddress(a)) ?? '';
    const domain = ext.split('@')[1] ?? '';
    const free = isFreeMailDomain(domain);
    return { ...r, domain: free ? '' : domain, org: free ? '' : domain.split('.').slice(-2, -1)[0] ?? '' };
  });
}

/** Projekt létrehozása egy témából: minden szála hozzákapcsolódik. */
export async function projectFromTopic(key: string, kind: 'futo' | 'asztalon', userId: string): Promise<string> {
  if (!key.startsWith('t:')) throw new ConflictError('BAD_KEY', 'Ehhez a témához már tartozik projekt.');
  const s = (await topicSuggestions()).find((x) => x.key === key);
  const threads = await q<{ id: string }>(`SELECT t.id FROM mail_threads t WHERE t.project_id IS NULL AND ${TOPIC_KEY_SQL} = $1`, [key]);
  if (!threads.length) throw new ConflictError('NOT_FOUND', 'A téma közben megváltozott – frissítsd az oldalt.');
  const name = s?.name ? topicFromSubject(s.name, s.name) : key.slice(2);
  const id = await createProject(kind, {
    name, partner: s?.org ? s.org.charAt(0).toUpperCase() + s.org.slice(1) : '', keywords: [name],
    partner_domains: s?.domain ? [s.domain] : [], ball: s?.answered ? 'naluk' : 'nalunk', description: s?.gist ?? '',
  }, userId, { fromThreadId: threads[0].id });
  for (const t of threads.slice(1)) {
    await q(`UPDATE mail_threads SET project_id = $2, project_suggestion = NULL, linked_at = now() WHERE id = $1 AND project_id IS NULL`, [t.id, id]);
  }
  if (threads.length > 1) await q(`INSERT INTO project_events (project_id, user_id, kind, text) VALUES ($1,$2,'level',$3)`, [id, userId, `${threads.length - 1} további levélszál kapcsolva a témából.`]);
  return id;
}

export async function dismissTopic(key: string, userId: string) {
  await q(`INSERT INTO topic_dismissals (topic_key, dismissed_by) VALUES ($1,$2) ON CONFLICT (topic_key) DO NOTHING`, [key, userId]);
  await audit({ userId, action: 'topic_dismissed', entityType: 'topic', entityId: key });
}

/** A „Nem kell” témák, amelyekhez van még 60 napon belüli, projekt nélküli levelezés – később is visszatehetők (Dani 2026-12-28). A friss döntés elöl. */
export async function dismissedTopics(): Promise<{ key: string; name: string; at: Date }[]> {
  return q(`WITH th AS (
      SELECT ${TOPIC_KEY_SQL} AS key, coalesce(nullif(t.topic, ''), t.subject) AS name, t.last_message_at FROM mail_threads t
      WHERE t.project_id IS NULL AND t.category = 'normal' AND t.hidden_at IS NULL AND t.last_message_at > now() - interval '60 days')
    SELECT d.topic_key AS key, (array_agg(th.name ORDER BY th.last_message_at DESC))[1] AS name, d.at
    FROM topic_dismissals d JOIN th ON th.key = d.topic_key GROUP BY d.topic_key, d.at ORDER BY d.at DESC LIMIT 50`);
}

/** Húzásos döntés visszavonása (Dani 2026-12-26): „Nem kell” → újra a listában; az imént létrehozott projekt a kukába, a levelei leválnak. Csak a saját, egy órán belüli. */
export async function undoTopic(key: string, projectId: string | null, userId: string) {
  if (!projectId) await q(`DELETE FROM topic_dismissals WHERE topic_key = $1`, [key]);
  else {
    const own = await q1(`SELECT 1 FROM audit_log WHERE action = 'project_created' AND entity_id = $1 AND user_id = $2 AND at > now() - interval '1 hour'`, [projectId, userId]);
    if (!own) throw new ConflictError('TOO_LATE', 'Már nem vonható vissza itt – a projekt oldalán teheted a kukába.');
    await trashProject(projectId, userId);
    await q(`UPDATE mail_threads SET project_id = NULL WHERE project_id = $1`, [projectId]);
  }
  await audit({ userId, action: 'topic_choice_undone', entityType: 'topic', entityId: key, details: { projectId } });
}

/**
 * Témanév pótlása azoknál a szálaknál, amelyeket az AI nem dolgozott fel (pl. az utolsó levél a miénk volt).
 * Egy AI-hívás legfeljebb 40 szálra; AI nélkül a tárgyból becsül.
 */
export async function fillMissingTopics(limit = 40): Promise<number> {
  const rows = await q<{ id: string; subject: string; from_addr: string | null; body: string | null }>(`
    SELECT t.id, t.subject, m.from_addr, left(m.body_text, 300) AS body FROM mail_threads t
    LEFT JOIN LATERAL (SELECT from_addr, body_text FROM mail_messages WHERE thread_id = t.id ORDER BY sent_at LIMIT 1) m ON true
    WHERE t.topic IS NULL ORDER BY t.last_message_at DESC NULLS LAST LIMIT $1`, [limit]);
  if (!rows.length) return 0;
  const p = aiProvider() as { nameTopics?: (items: { id: string; subject: string; from: string; snippet: string }[]) => Promise<Record<string, string>> };
  let names: Record<string, string> = {};
  if (p.nameTopics) {
    try { names = await p.nameTopics(rows.map((r) => ({ id: r.id, subject: r.subject, from: r.from_addr ?? '', snippet: r.body ?? '' }))); } catch { names = {}; }
  }
  for (const r of rows) {
    const t = (names[r.id] || topicFromSubject(r.subject, (r.from_addr ?? '').split('@')[1]?.split('.')[0] ?? '')).slice(0, 80);
    await q('UPDATE mail_threads SET topic = $2 WHERE id = $1 AND topic IS NULL', [r.id, t || '—']);
  }
  return rows.length;
}
