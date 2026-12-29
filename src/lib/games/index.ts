import { SCOUT_BIG_SQL, SCOUT_PASSED_SQL } from '../scout-filter';
import { createHash } from 'node:crypto';
import { withBackoff } from '../ai/budget';
import { runGameExtract, runGameStage } from '../ai/index';
import { audit } from '../audit';
import { q, q1, tx } from '../db';
import { deckTextsFor } from '../decks';
import { isTeamAddress, normEmail } from '../email';
import type { Evaluation } from '../evaluation';
import { historyCutoff } from '../history';
import type { MessageRow, StoreCheck } from '../inbox';
import { storeLinks } from '../storecheck';
import { extractLinks } from '../topics-util';
import { quoteFound } from '../tracking';
import { CLOSED, classifyLink, FIELD_LABEL, fiveParts, normName, normUrl, platformGroup, type Stage, STAGE_LABEL } from './util';

/**
 * Játékadatbázis (1a): minden játéknak egy adatlapja van, akárhonnan jön (pitch-postafiók, Steam-felderítés, kézi link, CSV).
 * Összevonás store-azonosító / normalizált URL szerint; névegyezésnél csak akkor, ha a feladó vagy a projekt is ugyanaz –
 * bizonytalan esetben NEM vonunk össze, hanem javaslatot teszünk. Minden adat forrással és dátummal; a régi érték megmarad.
 */
export type GameRow = {
  id: string; name: string; norm_name: string; aliases: string[]; developer: string; platforms: string[]; platform_group: string; genre: string;
  release_state: string; has_demo: boolean; region: string; languages: string[]; origin: string; stage: Stage; stage_by: 'ai' | 'kezi'; stage_reason: string;
  stage_quote: string; stage_at: string | null; ball: string; next_step: string; first_contact_at: string | null; last_contact_at: string | null;
  rebuilt_key: string | null; merged_into: string | null; created_at: string; updated_at: string; release_on?: string | null;
  /** felderített Quest-játék (migráció 067): VR-jelleg, kiadó (külön a fejlesztőtől), a chat profilja (fejlesztő / stúdió forrással), „Érdekel / Nem érdekel” (módosítható) */
  scout_vr?: 'vr_only' | 'vr_supported' | null; store_check?: StoreCheck | null; meta_check?: unknown; meta_checked_at?: string | null; publisher?: string; scout_profile?: unknown; scout_decision?: 'erdekel' | 'nem_erdekel' | null;
  release_watch?: 'megjelent' | 'early_access' | null; release_watch_on?: string | null; release_watch_ea?: boolean; publisher_check?: unknown; studio_size?: unknown;
  scout_decided_at?: string | null; scout_decided_by?: string | null;
};

const FREE_MAIL = /@(gmail|googlemail|outlook|hotmail|live|yahoo|icloud|me|proton|protonmail|gmx|mail|yandex|aol|freemail|citromail)\./i;
const domainOf = (e: string) => (FREE_MAIL.test(e) ? null : normEmail(e).split('@')[1] ?? null);

export async function createGame(g: { name: string; origin: 'pitch' | 'scout' | 'kezi' | 'csv' | 'versenytars'; developer?: string; publisher?: string; platforms?: string[]; vr?: boolean; genre?: string;
  releaseState?: string; hasDemo?: boolean; stage?: Stage; aliases?: string[] }): Promise<string> {
  const platforms = g.platforms ?? [];
  const r = await q1<{ id: string }>(`INSERT INTO games (name, norm_name, aliases, developer, platforms, platform_group, genre, release_state, has_demo, origin, stage, publisher)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
  [g.name.trim().slice(0, 120), normName(g.name), g.aliases ?? [], (g.developer ?? '').slice(0, 200), platforms, platformGroup(platforms, g.vr), g.genre ?? '', g.releaseState ?? '',
    !!g.hasDemo, g.origin, g.stage ?? (g.origin === 'scout' || g.origin === 'versenytars' ? 'felderitve' : 'uj_megkereses'), (g.publisher ?? '').slice(0, 200)]);
  return r!.id;
}

/** Link hozzáadása (ismétlés nélkül). Ha a store-azonosító már egy MÁSIK játékhoz tartozik, azt adja vissza (ütközés). */
export async function addLink(gameId: string, url: string, o: { label?: string; sourceType: 'email' | 'scout' | 'kezi' | 'csv' | 'store'; sourceRef?: string | null; sourceAt?: Date | string | null }): Promise<{ conflictGameId: string | null }> {
  const c = classifyLink(url, o.label);
  const norm = normUrl(url);
  if (c.externalId && (c.kind === 'steam' || c.kind === 'quest' || c.kind === 'store')) {
    const other = await q1<{ game_id: string }>(`SELECT game_id FROM game_links WHERE kind = $1 AND external_id = $2`, [c.kind, c.externalId]);
    if (other && other.game_id !== gameId) return { conflictGameId: other.game_id };
  }
  await q(`INSERT INTO game_links (game_id, kind, url, norm_url, external_id, source_type, source_ref, source_at, checked_at)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8, CASE WHEN $6 IN ('scout','store') THEN now() END) ON CONFLICT DO NOTHING`,
  [gameId, c.kind, url.slice(0, 600), norm, c.kind === 'steam' || c.kind === 'quest' || c.kind === 'store' ? c.externalId : null, o.sourceType, o.sourceRef ?? null, o.sourceAt ?? null]);
  if (c.kind === 'demo') await q(`UPDATE games SET has_demo = true WHERE id = $1`, [gameId]);
  return { conflictGameId: null };
}

/** Létező játék store-azonosító vagy normalizált URL alapján. */
export async function findGameByLink(url: string): Promise<string | null> {
  const c = classifyLink(url);
  const r = c.externalId && (c.kind === 'steam' || c.kind === 'quest' || c.kind === 'store')
    ? await q1<{ game_id: string }>(`SELECT game_id FROM game_links WHERE kind = $1 AND external_id = $2`, [c.kind, c.externalId])
    : c.kind === 'steam' || c.kind === 'quest' || c.kind === 'store' ? await q1<{ game_id: string }>(`SELECT game_id FROM game_links WHERE norm_url = $1 LIMIT 1`, [normUrl(url)]) : null;
  return r ? await liveId(r.game_id) : null;
}
/** Összevont játéknál a megmaradt adatlap azonosítója. */
async function liveId(id: string): Promise<string> {
  for (let i = 0, cur = id; i < 10; i++) {
    const g = await q1<{ merged_into: string | null }>(`SELECT merged_into FROM games WHERE id = $1`, [cur]);
    if (!g?.merged_into) return cur;
    cur = g.merged_into;
  }
  return id;
}

/**
 * Adat felvétele forrással. Ha ugyanarra a mezőre más érték jön, a korábbi (régebbi forrásdátumú) érték „lecserélt” lesz,
 * de visszakereshető marad (pl. 50 000 USD → 20 000 USD). Ugyanaz az érték ugyanabból a forrásból nem kerül be kétszer.
 */
export async function addFact(gameId: string, f: { field: string; value: string; kind: 'teny' | 'allitas' | 'becsles' | 'belso'; sourceType: 'store' | 'email' | 'deck' | 'kezi' | 'csv' | 'ai' | 'belso' | 'kep';
  /** képnél: a melléklet sorszáma a levélben */ sourceIdx?: number | null; sourceRef?: string | null; sourceAt?: Date | string | null; quote?: string }): Promise<boolean> {
  const value = f.value.trim().slice(0, 200);
  if (!value) return false;
  const at = f.sourceAt ? new Date(f.sourceAt) : new Date();
  return tx(async (c) => {
    const cur = (await c.query<{ id: string; value: string; source_at: Date | null }>(`SELECT id, value, source_at FROM game_facts WHERE game_id = $1 AND field = $2 AND superseded_at IS NULL FOR UPDATE`, [gameId, f.field])).rows;
    if (cur.some((x) => x.value.toLowerCase() === value.toLowerCase())) return false;
    if (await c.query(`SELECT 1 FROM game_facts WHERE game_id = $1 AND field = $2 AND lower(value) = lower($3) AND coalesce(source_ref, '') = coalesce($4, '')`, [gameId, f.field, value, f.sourceRef ?? null]).then((r) => r.rowCount)) return false;
    const newer = cur.filter((x) => (x.source_at ? x.source_at.getTime() : 0) > at.getTime());
    const supersededAt = newer.length ? new Date(Math.min(...newer.map((x) => x.source_at!.getTime()))) : null;
    await c.query(`INSERT INTO game_facts (game_id, field, value, kind, source_type, source_ref, source_at, quote, superseded_at, source_idx) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [gameId, f.field, value, f.kind, f.sourceType, f.sourceRef ?? null, at, (f.quote ?? '').slice(0, 400), supersededAt, f.sourceIdx ?? null]);
    if (!supersededAt && cur.length) {
      await c.query(`UPDATE game_facts SET superseded_at = $3 WHERE game_id = $1 AND field = $2 AND superseded_at IS NULL AND id = ANY($4)`, [gameId, f.field, at, cur.map((x) => x.id)]);
      await c.query(`INSERT INTO game_events (game_id, at, kind, text, source_type, source_ref, dedupe_key) VALUES ($1,$2,'valtozas',$3,$4,$5,$6) ON CONFLICT DO NOTHING`,
        [gameId, at, `Megváltozott (${FIELD_LABEL[f.field] ?? f.field}): ${cur.map((x) => x.value).join(' / ')} → ${value}`, f.sourceType, f.sourceRef ?? null, `valtozas:${f.field}:${value}`]);
    }
    return true;
  });
}

export async function addEvent(gameId: string, e: { at: Date | string; kind: string; text: string; sourceType?: string; sourceRef?: string | null; dedupe?: string }) {
  await q(`INSERT INTO game_events (game_id, at, kind, text, source_type, source_ref, dedupe_key) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING`,
    [gameId, e.at, e.kind, e.text.slice(0, 400), e.sourceType ?? 'email', e.sourceRef ?? null, e.dedupe ?? null]);
}

/** Levél-jog nélküli nézet (2026-12-17, kódátnézés): a levelekből készült bejegyzések (válaszunk / levelük részlete, belső visszajelzés,
 *  levélből írt AI-indok), a levélből idézett adatok, a partner címei és a szakasz idézete nem látszik. A bolti, kézi és CSV-adat marad. */
export function gameWithoutMail<T extends { threads: unknown[]; events: { source_type: string }[]; facts: { source_type: string }[]; contacts: unknown[]; links?: { source_type: string; kind: string }[]; merges?: unknown[]; game: { stage_quote: string | null; stage_reason?: string; studio_size?: unknown } }>(d: T): T {
  return {
    ...d,
    threads: [],
    events: d.events.filter((e) => ['kezi', 'store', 'scout', 'csv', 'osszevonas', 'valtozas'].includes(e.source_type)),
    facts: d.facts.filter((f) => ['store', 'kezi', 'csv'].includes(f.source_type)),
    contacts: [],
    // 2026-12-28: a levélben kapott link (pl. build, pitch deck; a nyilvános bolti oldal marad), a szakasz indoklása, a stúdió becsült mérete és az összevonási javaslat indoka is levélből jön
    ...(d.links ? { links: d.links.filter((l) => l.source_type !== 'email' || ['steam', 'quest', 'store'].includes(l.kind)) } : {}), ...(d.merges ? { merges: [] } : {}),
    game: gameRowWithoutMail(d.game),
  };
}

/** A játéklista sora levél-jog nélkül. */
export const gameRowWithoutMail = <T extends object>(g: T): T => ({ ...g, stage_quote: '', ...('stage_reason' in g ? { stage_reason: '' } : {}), ...('studio_size' in g ? { studio_size: null } : {}), ...('scout_profile' in g ? { scout_profile: null } : {}) });

export async function suggestMerge(a: string, b: string, reason: string) {
  const [x, y] = a < b ? [a, b] : [b, a];
  await q(`INSERT INTO game_merge_suggestions (game_a, game_b, reason) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`, [x, y, reason]);
}

// ---------------------------------------------------------------------------------------------
// Szálak → játékok
// ---------------------------------------------------------------------------------------------
type ThreadInfo = { id: string; subject: string; topic: string | null; project_id: string | null; links: { label: string; url: string }[]; internal: boolean;
  is_pitch: boolean; last_message_id: string | null; store_check: StoreCheck | null; mail_kind: string | null };

/** A worker hívja: a még meg nem vizsgált (vagy azóta új levelet kapott) üzleti szálak hozzárendelése játékhoz. */
export async function linkThreadsPending(limit = 10): Promise<number> {
  const rows = await q<{ id: string; last_message_id: string }>(`SELECT t.id, t.last_message_id FROM mail_threads t
    WHERE t.last_message_id IS NOT NULL AND t.game_checked_message_id IS DISTINCT FROM t.last_message_id AND t.hidden_at IS NULL
      AND (t.internal OR (t.category = 'normal' AND NOT (t.state = 'nem_igenyel' AND t.no_reply_suggested AND NOT t.state_overridden)))
      AND NOT EXISTS (SELECT 1 FROM ai_backoff b WHERE b.key = 'game:' || t.id || ':' || t.last_message_id AND (b.fails >= 5 OR b.retry_at > now()))
    ORDER BY t.internal, t.last_message_at LIMIT $1`, [limit]);
  let n = 0;
  for (const r of rows) { if (await withBackoff(`game:${r.id}:${r.last_message_id}`, () => linkThread(r.id))) n++; }
  return n;
}

export async function linkThread(threadId: string): Promise<string | null> {
  const t = await q1<ThreadInfo & { game_id: string | null }>(`SELECT id, subject, topic, project_id, game_id, links, internal, is_pitch, last_message_id, store_check, mail_kind FROM mail_threads WHERE id = $1`, [threadId]);
  if (!t) return null;
  const msgs = await q<MessageRow>(`SELECT * FROM mail_messages WHERE thread_id = $1 ORDER BY sent_at, created_at`, [threadId]);
  const done = async (gameId: string | null) => {
    // ha erről a szál–játék párról már kimondták, hogy rossz, nem kötjük újra hozzá
    if (gameId && await q1(`SELECT 1 FROM thread_game_reviews WHERE thread_id = $1 AND game_id = $2 AND outcome = 'rossz'`, [threadId, gameId])) gameId = null;
    await q(`UPDATE mail_threads SET game_id = coalesce($2, game_id), game_checked_message_id = $3 WHERE id = $1`, [threadId, gameId, t.last_message_id]);
    if (gameId) {
      await q(`UPDATE games SET rebuilt_key = NULL, updated_at = now() WHERE id = $1`, [gameId]);
      if (t.project_id) await q(`UPDATE projects SET game_id = $2 WHERE id = $1 AND game_id IS NULL`, [t.project_id, gameId]);
    }
    return gameId;
  };

  // Dani 2026-12-19: nem játékról szóló üzleti ajánlat (adatlicenc, szolgáltatás) – nem lesz belőle játék-adatlap
  if (t.mail_kind === 'adatlicenc' || t.mail_kind === 'szolgaltatas') return done(null);

  // proaktív fejlesztő-megkeresés (2026-12-20): a mi megkereső levelünk szála ahhoz a játékhoz tartozik, amelyikről írtunk (nem lesz belőle új adatlap)
  const dev = await q1<{ game_id: string }>(`SELECT d.game_id FROM dev_outreach d JOIN mail_threads mt ON mt.provider_thread_id = d.provider_thread_id
    WHERE mt.id = $1 AND d.provider_thread_id IS NOT NULL ORDER BY d.sent_at DESC NULLS LAST LIMIT 1`, [threadId]);
  if (dev) return done(dev.game_id);

  // Belső levelezés (pl. Márk tesztje): csak akkor kötjük, ha pontosan EGY ismert játék neve szerepel benne
  if (t.internal) {
    const text = normName(`${t.subject} ${msgs.map((m) => m.body_text).join(' ')}`);
    const games = await q<{ id: string; norm_name: string; aliases: string[] }>(`SELECT id, norm_name, aliases FROM games WHERE merged_into IS NULL AND deleted_at IS NULL`);
    const hits = games.filter((g) => [g.norm_name, ...g.aliases.map(normName)].some((n) => n.length >= 4 && ` ${text} `.includes(` ${n} `)));
    if (hits.length !== 1) return done(null);
    for (const m of msgs) await addEvent(hits[0].id, { at: m.sent_at, kind: 'belso', text: `${m.from_name || m.from_addr}: ${m.body_text.replace(/\s+/g, ' ').slice(0, 300)}`, sourceType: 'belso', sourceRef: m.id, dedupe: `msg:${m.id}` });
    return done(hits[0].id);
  }

  const inbound = msgs.filter((m) => m.direction === 'in');
  const links = [...(t.links ?? []), ...storeLinks(inbound.map((m) => m.body_text).join('\n')).map((l) => ({ label: l.store, url: l.url }))];
  let gameId: string | null = null;
  for (const l of links) { gameId = gameId ?? await findGameByLink(l.url); }
  // a levelezésnek már van játéka: új levélnél is az marad (különben átnevezés után a tárgyból új, rossz nevű adatlap lenne – 2026-12-28)
  if (!gameId && t.game_id && !(await q1(`SELECT 1 FROM thread_game_reviews WHERE thread_id = $1 AND game_id = $2 AND outcome = 'rossz'`, [threadId, t.game_id]))) {
    const cur = await liveId(t.game_id);
    if (await q1(`SELECT 1 FROM games WHERE id = $1 AND deleted_at IS NULL`, [cur])) gameId = cur;
  }

  const decks = await deckTextsFor(threadId);
  const ctx = [`Topic: ${t.topic || t.subject}`, `Subject: ${t.subject}`,
    ...msgs.slice(-8).map((m) => `<email direction="${m.direction === 'in' ? 'partner' : 'Arctavia'}" from="${m.from_addr.replace(/[<>"]/g, '')}" date="${new Date(m.sent_at).toISOString().slice(0, 10)}">\n${m.body_text.slice(0, 3500).replace(/<\/?(email|deck|data)[^>]*>/gi, '')}\n</email>`),
    ...decks.map((d) => `<deck file="${d.name.replace(/[<>"]/g, '')}">\n${d.text.slice(0, 6000).replace(/<\/?(email|deck|data)[^>]*>/gi, '')}\n</deck>`)].join('\n\n');
  const ex = await runGameExtract(ctx, threadId);
  if (!ex) return null;                                                  // AI-hiba: a következő körben újra
  if (!ex.aboutGame && !gameId) return done(null);

  const name = (ex.gameName || t.topic || '').trim();
  const senderDomains = new Set(inbound.map((m) => domainOf(m.reply_to || m.from_addr)).filter(Boolean) as string[]);
  if (!gameId && t.project_id) gameId = (await q1<{ game_id: string | null }>(`SELECT game_id FROM projects WHERE id = $1`, [t.project_id]))?.game_id ?? null;
  if (!gameId && name) {
    const nn = normName(name);
    const same = (await q<{ id: string; norm_name: string; aliases: string[] }>(`SELECT id, norm_name, aliases FROM games WHERE merged_into IS NULL AND deleted_at IS NULL AND (norm_name = $1 OR cardinality(aliases) > 0)`, [nn]))
      .filter((g) => g.norm_name === nn || g.aliases.some((a) => normName(a) === nn));
    for (const g of same) {
      const doms = await q<{ email: string }>(`SELECT email FROM game_contacts WHERE game_id = $1`, [g.id]);
      if (doms.some((d) => { const x = domainOf(d.email); return x && senderDomains.has(x); }) || (await q1(`SELECT 1 FROM game_contacts WHERE game_id = $1 AND email = ANY($2)`, [g.id, inbound.map((m) => normEmail(m.from_addr))]))) { gameId = g.id; break; }
    }
    if (!gameId && same.length) {
      // azonos név, de más feladó (pl. game scout, közvetítő) → külön adatlap + összevonási javaslat, a felhasználó dönt
      gameId = await createGame({ name, origin: 'pitch', developer: ex.developer, platforms: ex.platforms, genre: ex.genre, releaseState: ex.releaseState, hasDemo: ex.hasDemo, aliases: ex.aliases });
      for (const g of same) await suggestMerge(g.id, gameId, `Azonos név („${name}”), de más feladótól érkezett – lehet közvetítő vagy game scout.`);
    }
  }
  if (!gameId && name) {
    gameId = await createGame({ name, origin: 'pitch', developer: ex.developer, platforms: ex.platforms, genre: ex.genre, releaseState: ex.releaseState, hasDemo: ex.hasDemo, aliases: ex.aliases });
    // ugyanattól a cégtől már van más nevű játék → lehet átnevezés: csak javaslat
    if (senderDomains.size) {
      const sib = await q<{ game_id: string; name: string }>(`SELECT DISTINCT c.game_id, g.name FROM game_contacts c JOIN games g ON g.id = c.game_id
        WHERE g.merged_into IS NULL AND g.deleted_at IS NULL AND g.id <> $1 AND split_part(c.email, '@', 2) = ANY($2)`, [gameId, [...senderDomains]]);
      for (const s of sib) await suggestMerge(s.game_id, gameId, `Ugyanattól a cégtől (${[...senderDomains].join(', ')}) más néven („${s.name}” / „${name}”) – lehet átnevezett játék vagy egy másik címük.`);
    }
  }
  if (gameId && await q1(`SELECT 1 FROM thread_game_reviews WHERE thread_id = $1 AND game_id = $2 AND outcome = 'rossz'`, [threadId, gameId])) gameId = null;
  if (!gameId) return done(null);

  // hiányzó alapadatok kitöltése (a meglévőt nem írjuk felül), aliasok, linkek
  const g = (await q1<GameRow>(`SELECT * FROM games WHERE id = $1`, [gameId]))!;
  const aliases = [...new Set([...g.aliases, ...ex.aliases, ...(name && normName(name) !== g.norm_name ? [name] : [])].map((a) => a.trim()).filter(Boolean))].slice(0, 10);
  const platforms = g.platforms.length ? g.platforms : ex.platforms;
  await q(`UPDATE games SET aliases = $2, developer = CASE WHEN developer = '' THEN $3 ELSE developer END, platforms = $4, platform_group = $5,
      genre = CASE WHEN genre = '' THEN $6 ELSE genre END, release_state = CASE WHEN $7 <> '' THEN $7 ELSE release_state END, has_demo = has_demo OR $8,
      origin = CASE WHEN origin = 'scout' THEN 'pitch' ELSE origin END, stage = CASE WHEN stage = 'felderitve' THEN 'uj_megkereses' ELSE stage END, updated_at = now() WHERE id = $1`,
  [gameId, aliases, ex.developer, platforms, platformGroup(platforms, g.platform_group === 'vr'), ex.genre, ex.releaseState, ex.hasDemo]);
  for (const l of links) {
    const r = await addLink(gameId, l.url, { label: l.label, sourceType: 'email', sourceRef: inbound[inbound.length - 1]?.id ?? null, sourceAt: inbound[inbound.length - 1]?.sent_at ?? null });
    if (r.conflictGameId) await suggestMerge(r.conflictGameId, gameId, `Ugyanaz a store-link (${l.url}) két adatlapon.`);
  }
  // adatok: csak szó szerinti idézettel, ami tényleg szerepel a levelekben / a deckben
  const texts = msgs.map((m) => m.body_text);
  for (const f of ex.facts) {
    const inDeck = decks.find((d) => quoteFound(f.quote, [d.text]));
    const msg = msgs.find((m) => quoteFound(f.quote, [m.body_text]));
    if (!f.quote || (!inDeck && !msg) || !quoteFound(f.quote, [...texts, ...decks.map((d) => d.text)])) continue;
    const ours = msg?.direction === 'out';
    await addFact(gameId, { field: f.field, value: f.value, kind: ours ? 'belso' : 'allitas', sourceType: msg ? 'email' : 'deck', sourceRef: msg?.id ?? inDeck?.name ?? null,
      sourceAt: msg?.sent_at ?? inbound[inbound.length - 1]?.sent_at ?? null, quote: f.quote });
  }
  for (const m of inbound) {
    const e = normEmail(m.reply_to || m.from_addr);
    if (isTeamAddress(e)) continue;
    await q(`INSERT INTO game_contacts (game_id, email, name, first_at, last_at) VALUES ($1,$2,$3,$4,$4)
      ON CONFLICT (game_id, email) DO UPDATE SET name = CASE WHEN game_contacts.name = '' THEN EXCLUDED.name ELSE game_contacts.name END,
        first_at = least(game_contacts.first_at, EXCLUDED.first_at), last_at = greatest(game_contacts.last_at, EXCLUDED.last_at)`, [gameId, e, m.from_name ?? '', m.sent_at]);
  }
  return done(gameId);
}

// ---------------------------------------------------------------------------------------------
// Adatlap újraépítése: idővonal, kapcsolat-dátumok, mutatók, állapot (AI), pontszám
// ---------------------------------------------------------------------------------------------
export async function rebuildPending(limit = 5): Promise<number> {
  const rows = await q<{ id: string }>(`SELECT id FROM games g WHERE merged_into IS NULL AND deleted_at IS NULL AND rebuilt_key IS NULL AND NOT EXISTS (SELECT 1 FROM ai_backoff b WHERE b.key = 'rebuild:' || g.id AND (b.fails >= 5 OR b.retry_at > now())) ORDER BY updated_at LIMIT $1`, [limit]);
  for (const r of rows) await withBackoff(`rebuild:${r.id}`, () => rebuildGame(r.id));
  return rows.length;
}

export async function rebuildGame(gameId: string): Promise<void> {
  const g = await q1<GameRow>(`SELECT * FROM games WHERE id = $1`, [gameId]);
  if (!g || g.merged_into) return;
  const threads = await q<{ id: string; subject: string; internal: boolean; store_check: StoreCheck | null }>(`SELECT id, subject, internal, store_check FROM mail_threads WHERE game_id = $1`, [gameId]);
  const msgs = threads.length ? await q<MessageRow & { internal: boolean; subj: string }>(`SELECT m.*, t.internal, t.subject AS subj FROM mail_messages m JOIN mail_threads t ON t.id = m.thread_id
    WHERE t.game_id = $1 ORDER BY m.sent_at, m.created_at`, [gameId]) : [];
  const key = createHash('sha1').update(msgs.map((m) => m.id).join(',') + '|' + (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM game_facts WHERE game_id = $1`, [gameId]))!.n
    + '|' + ((await q1<{ at: string }>(`SELECT max(e.updated_at) AS at FROM game_evaluations e JOIN mail_threads t ON t.id = e.thread_id WHERE t.game_id = $1`, [gameId]))?.at ?? '')).digest('hex').slice(0, 16);

  // idővonal a levelekből (ismétlés nélkül)
  const firstIn = msgs.find((m) => m.direction === 'in' && !m.internal);
  if (firstIn) await addEvent(gameId, { at: firstIn.sent_at, kind: 'elso', text: `Első megkeresés: „${firstIn.subj}” (${firstIn.from_name || firstIn.from_addr})`, sourceRef: firstIn.id, dedupe: 'elso' });
  for (const m of msgs) {
    if (m.internal) continue;
    if (m.direction === 'out') await addEvent(gameId, { at: m.sent_at, kind: 'valasz', text: `Válaszunk: ${m.body_text.replace(/\s+/g, ' ').slice(0, 160)}`, sourceRef: m.id, dedupe: `msg:${m.id}` });
    else if (m.attachments.length) await addEvent(gameId, { at: m.sent_at, kind: 'anyag', text: `Anyag érkezett: ${m.attachments.map((a) => a.name).join(', ')}`, sourceRef: m.id, dedupe: `att:${m.id}` });
    else if (m !== firstIn) await addEvent(gameId, { at: m.sent_at, kind: 'level', text: `Levél tőlük: ${m.body_text.replace(/\s+/g, ' ').slice(0, 160)}`, sourceRef: m.id, dedupe: `msg:${m.id}` });
  }
  const ext = msgs.filter((m) => !m.internal);
  await q(`UPDATE games SET first_contact_at = $2, last_contact_at = $3 WHERE id = $1`, [gameId, ext[0]?.sent_at ?? null, ext[ext.length - 1]?.sent_at ?? null]);

  // bolti mutatók napi pillanatképe (a levelezésből indított store-ellenőrzésből)
  for (const t of threads) for (const it of t.store_check?.items ?? []) {
    if (it.steam) await snapshot(gameId, 'steam', { reviews_total: it.steam.reviews?.total ?? null, positive_pct: it.steam.reviews?.pct ?? null, ccu_avg: it.charts?.last30?.avg ?? null, ccu_peak: it.charts?.last30?.peak ?? null }, it.steam.fetchedAt);
    if (it.quest) await snapshot(gameId, 'quest', { rating: it.quest.rating ?? null, rating_count: it.quest.ratingCount ?? null }, it.quest.fetchedAt);
  }

  // állapot a teljes levelezésből – kézzel beállított vagy lezárt állapot régi levél miatt NEM változik
  if (ext.length) {
    const cutoff = await historyCutoff();
    const lastIn = [...ext].reverse().find((m) => m.direction === 'in');
    const newInboundSince = (at: string | null) => !!lastIn && (!at || new Date(lastIn.sent_at) > new Date(at)) && new Date(lastIn.sent_at) >= cutoff;
    const locked = (g.stage_by === 'kezi' || CLOSED.has(g.stage)) && g.stage_at && !newInboundSince(g.stage_at);
    if (!locked) {
      const ctx = msgs.slice(-30).map((m) => `<email direction="${m.internal ? 'internal' : m.direction === 'in' ? 'partner' : 'Arctavia'}" date="${new Date(m.sent_at).toISOString().slice(0, 10)}" subject="${m.subj.replace(/[<>"]/g, '')}">\n${m.body_text.slice(0, 900).replace(/<\/?(email|data)[^>]*>/gi, '')}\n</email>`).join('\n');
      const st = await runGameStage(`Game: ${g.name}\n\n${ctx}`);
      if (st && quoteFound(st.quote, msgs.map((m) => m.body_text))) {
        if (st.stage !== g.stage) await addEvent(gameId, { at: new Date(), kind: 'allapot', text: `Állapot: ${STAGE_LABEL[g.stage]} → ${STAGE_LABEL[st.stage]} – ${st.reason}`, sourceType: 'ai', dedupe: `allapot:${key}` });
        await q(`UPDATE games SET stage = $2, stage_by = 'ai', stage_reason = $3, stage_quote = $4, stage_at = CASE WHEN stage = $2 THEN coalesce(stage_at, now()) ELSE now() END, ball = $5, next_step = $6 WHERE id = $1`,
          [gameId, st.stage, st.reason, st.quote, st.ball, st.nextStep]);
      }
    }
  }
  await scoreGame(gameId);
  await q(`UPDATE games SET rebuilt_key = $2 WHERE id = $1`, [gameId, key]);
}

async function snapshot(gameId: string, store: 'steam' | 'quest', v: Record<string, number | null>, at: string, meta: { filter?: string | null; sourceUrl?: string | null; currency?: string | null } = {}) {
  const day = new Date(at || Date.now()).toISOString().slice(0, 10);
  await q(`INSERT INTO game_metrics (game_id, store, day, reviews_total, positive_pct, ccu_avg, ccu_peak, rating, rating_count, positive, negative, filter, source_url, fetched_at,
      list_price, final_price, discount_pct, currency)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
    ON CONFLICT (game_id, store, day) DO UPDATE SET reviews_total = EXCLUDED.reviews_total, positive_pct = EXCLUDED.positive_pct, ccu_avg = EXCLUDED.ccu_avg,
      ccu_peak = EXCLUDED.ccu_peak, rating = EXCLUDED.rating, rating_count = EXCLUDED.rating_count, positive = EXCLUDED.positive, negative = EXCLUDED.negative,
      filter = EXCLUDED.filter, source_url = EXCLUDED.source_url, fetched_at = EXCLUDED.fetched_at,
      list_price = EXCLUDED.list_price, final_price = EXCLUDED.final_price, discount_pct = EXCLUDED.discount_pct, currency = EXCLUDED.currency`,
  [gameId, store, day, v.reviews_total ?? null, v.positive_pct ?? null, v.ccu_avg ?? null, v.ccu_peak ?? null, v.rating ?? null, v.rating_count ?? null,
    v.positive ?? null, v.negative ?? null, meta.filter ?? null, meta.sourceUrl ?? null, at || new Date().toISOString(),
    v.list_price ?? null, v.final_price ?? null, v.discount_pct ?? null, meta.currency ?? null]);
}
export { snapshot as recordMetrics };

/** Ötrészes pontszám a legfrissebb értékelésből és a bolti adatból. */
export async function scoreGame(gameId: string) {
  const ev = await q1<{ data: Evaluation }>(`SELECT e.data FROM game_evaluations e JOIN mail_threads t ON t.id = e.thread_id WHERE t.game_id = $1 ORDER BY e.updated_at DESC LIMIT 1`, [gameId]);
  const m = await q1<{ reviews_total: number | null; positive_pct: string | null }>(`SELECT reviews_total, positive_pct FROM game_metrics WHERE game_id = $1 AND store = 'steam' ORDER BY day DESC LIMIT 1`, [gameId]);
  const s = fiveParts(ev?.data.criteria ?? null, m ? { reviews: m.reviews_total, pct: m.positive_pct === null ? null : Number(m.positive_pct) } : null);
  await q(`INSERT INTO game_scores (game_id, score, coverage, confidence, verdict, parts, basis, at) VALUES ($1,$2,$3,$4,$5,$6,$7, now())
    ON CONFLICT (game_id) DO UPDATE SET score = EXCLUDED.score, coverage = EXCLUDED.coverage, confidence = EXCLUDED.confidence, verdict = EXCLUDED.verdict, parts = EXCLUDED.parts, basis = EXCLUDED.basis, at = now()`,
  [gameId, s.score, s.coverage, s.confidence, s.verdict, JSON.stringify(s.parts), ev ? 'értékelés + bolti adat' : m ? 'csak bolti adat' : 'nincs adat']);
  return s;
}

// ---------------------------------------------------------------------------------------------
// Kézi műveletek: állapot, összevonás, javaslat elutasítása
// ---------------------------------------------------------------------------------------------
export async function setStageManual(gameId: string, stage: Stage, ball: string, nextStep: string, userId: string) {
  await q(`UPDATE games SET stage = $2, stage_by = 'kezi', stage_at = now(), stage_reason = 'Kézzel beállítva.', stage_quote = '', ball = $3, next_step = $4, updated_at = now() WHERE id = $1`, [gameId, stage, ball, nextStep]);
  await addEvent(gameId, { at: new Date(), kind: 'allapot', text: `Állapot kézzel: ${STAGE_LABEL[stage]}${nextStep ? ` – következő lépés: ${nextStep}` : ''}`, sourceType: 'kezi' });
  await audit({ userId, action: 'game_stage_set', entityType: 'game', entityId: gameId, details: { stage } });
}

/** Két adatlap összevonása (a „keep” marad); a levelek, linkek, adatok, idővonal és kapcsolattartók átkerülnek. */
/** Két adatlap összevonása. userId = null: a Claude döntött (note = az indoklás; a döntést az audit és a játék története rögzíti). */
export async function mergeGames(keepId: string, dropId: string, userId: string | null, note?: string) {
  if (keepId === dropId) return;
  await tx(async (c) => {
    const drop = (await c.query<GameRow>(`SELECT * FROM games WHERE id = $1 FOR UPDATE`, [dropId])).rows[0];
    const keep = (await c.query<GameRow>(`SELECT * FROM games WHERE id = $1 FOR UPDATE`, [keepId])).rows[0];
    if (!drop || !keep || drop.merged_into || keep.merged_into) return;
    await c.query(`UPDATE mail_threads SET game_id = $1 WHERE game_id = $2`, [keepId, dropId]);
    await c.query(`UPDATE projects SET game_id = $1 WHERE game_id = $2`, [keepId, dropId]);
    await c.query(`DELETE FROM game_links d USING game_links k WHERE d.game_id = $2 AND k.game_id = $1 AND (k.norm_url = d.norm_url OR (k.kind = d.kind AND k.external_id = d.external_id))`, [keepId, dropId]);
    await c.query(`UPDATE game_links SET game_id = $1 WHERE game_id = $2`, [keepId, dropId]);
    await c.query(`UPDATE game_facts SET game_id = $1 WHERE game_id = $2`, [keepId, dropId]);
    await c.query(`UPDATE game_events SET game_id = $1, dedupe_key = CASE WHEN dedupe_key IS NULL THEN NULL ELSE dedupe_key || ':m' || left($2::text, 8) END WHERE game_id = $2`, [keepId, dropId]);
    await c.query(`INSERT INTO game_contacts (game_id, email, name, role, first_at, last_at) SELECT $1, email, name, role, first_at, last_at FROM game_contacts WHERE game_id = $2 ON CONFLICT DO NOTHING`, [keepId, dropId]);
    await c.query(`INSERT INTO game_metrics (game_id, store, day, reviews_total, positive_pct, ccu_avg, ccu_peak, rating, rating_count, positive, negative, filter, source_url, fetched_at,
        list_price, final_price, discount_pct, currency)
      SELECT $1, store, day, reviews_total, positive_pct, ccu_avg, ccu_peak, rating, rating_count, positive, negative, filter, source_url, fetched_at,
        list_price, final_price, discount_pct, currency FROM game_metrics WHERE game_id = $2 ON CONFLICT DO NOTHING`, [keepId, dropId]);
    // értékelés-minta és bejelentések: másolat (a régi elemzések a régi azonosítóra hivatkoznak, ezért az eredeti is marad)
    await c.query(`INSERT INTO store_reviews (game_id, store, review_id, lang, voted_up, created_at, playtime_min, free, early_access, votes_up, text, fetched_at)
      SELECT $1, store, review_id, lang, voted_up, created_at, playtime_min, free, early_access, votes_up, text, fetched_at FROM store_reviews WHERE game_id = $2 ON CONFLICT DO NOTHING`, [keepId, dropId]);
    await c.query(`INSERT INTO game_announcements (game_id, store, gid, title, url, published_at, first_seen_at)
      SELECT $1, store, gid, title, url, published_at, first_seen_at FROM game_announcements WHERE game_id = $2 ON CONFLICT DO NOTHING`, [keepId, dropId]);
    await c.query(`UPDATE competitor_analyses SET status = 'hiba', error = 'A játékot összevonták – kérj új elemzést.' WHERE game_id = $1 AND status IN ('gyujtes','chatre_var')`, [dropId]);
    await c.query(`UPDATE competitor_analyses SET game_id = $1 WHERE game_id = $2`, [keepId, dropId]);
    await c.query(`UPDATE competitor_alerts SET game_id = CASE WHEN game_id = $2 THEN $1 ELSE game_id END, competitor_id = CASE WHEN competitor_id = $2 THEN $1 ELSE competitor_id END
      WHERE $2 IN (game_id, competitor_id)`, [keepId, dropId]);
    await c.query(`UPDATE games SET release_on = $2 WHERE id = $1 AND release_on IS NULL`, [keepId, drop.release_on ?? null]);
    // játékteszt (8.): ütköző nyitott feladat (ugyanaz a tesztelő mindkét játéknál) visszavonva, a többi átkerül; az értékelés változatlan marad
    await c.query(`UPDATE qa_assignments SET status = 'cancelled', updated_at = now() WHERE game_id = $2 AND status IN ('assigned','in_progress')
      AND tester_id IN (SELECT tester_id FROM qa_assignments WHERE game_id = $1 AND status IN ('assigned','in_progress'))`, [keepId, dropId]);
    await c.query(`UPDATE qa_assignments SET game_id = $1 WHERE game_id = $2`, [keepId, dropId]);
    await c.query(`UPDATE qa_reports SET game_id = $1 WHERE game_id = $2`, [keepId, dropId]);
    // „Tesztelésre javasolt” (QA 2. rész): ha mindkét játéknak van nyitott javaslata, a megszűnőé lezárul (egy játékhoz egy nyitott javaslat)
    await c.query(`UPDATE qa_suggestions SET status = 'elvetve', decided_at = now(), auto_note = 'A játékot összevonták.' WHERE game_id = $2 AND status = 'nyitott'
      AND EXISTS (SELECT 1 FROM qa_suggestions k WHERE k.game_id = $1 AND k.status = 'nyitott')`, [keepId, dropId]);
    await c.query(`UPDATE qa_suggestions SET game_id = $1 WHERE game_id = $2`, [keepId, dropId]);
    await c.query(`UPDATE game_keys d SET game_id = $1 WHERE d.game_id = $2 AND NOT EXISTS (SELECT 1 FROM game_keys k WHERE k.game_id = $1 AND k.key_hash = d.key_hash)`, [keepId, dropId]);
    // versenytárs-kapcsolatok átkerülnek (önmagára mutató és ismétlődő kapcsolat nélkül)
    await c.query(`INSERT INTO game_competitors (game_id, competitor_id, status, position, note, added_by, added_at, archived_at)
      SELECT CASE WHEN game_id = $2 THEN $1 ELSE game_id END, CASE WHEN competitor_id = $2 THEN $1 ELSE competitor_id END, status, position, note, added_by, added_at, archived_at
        FROM game_competitors WHERE $2 IN (game_id, competitor_id)
         AND (CASE WHEN game_id = $2 THEN $1 ELSE game_id END) <> (CASE WHEN competitor_id = $2 THEN $1 ELSE competitor_id END)
      ON CONFLICT DO NOTHING`, [keepId, dropId]);
    await c.query(`DELETE FROM game_competitors WHERE $1 IN (game_id, competitor_id)`, [dropId]);
    const aliases = [...new Set([...keep.aliases, ...drop.aliases, ...(drop.norm_name !== keep.norm_name ? [drop.name] : [])])].slice(0, 10);
    await c.query(`UPDATE games SET aliases = $2, developer = CASE WHEN developer = '' THEN $3 ELSE developer END, genre = CASE WHEN genre = '' THEN $4 ELSE genre END,
      has_demo = has_demo OR $5, rebuilt_key = NULL, updated_at = now() WHERE id = $1`, [keepId, aliases, drop.developer, drop.genre, drop.has_demo]);
    // felderített Quest-játék: platformok, kiadó, bolti adat, profil és a csapat döntése (eltérő döntésnél az „Érdekel” marad – Dani 2026-12-17), a döntés-történet és a pont átkerül
    const decision = keep.scout_decision === 'erdekel' || drop.scout_decision === 'erdekel' ? 'erdekel' : keep.scout_decision ?? drop.scout_decision ?? null;
    const fromDrop = decision !== (keep.scout_decision ?? null);
    await c.query(`UPDATE games SET platforms = ARRAY(SELECT DISTINCT x FROM unnest(platforms || $2::text[]) x), platform_group = CASE WHEN $3 = 'vr' THEN 'vr' ELSE platform_group END,
        publisher = CASE WHEN publisher = '' THEN $4 ELSE publisher END, store_check = coalesce(store_check, $5::jsonb), scout_vr = coalesce(scout_vr, $6),
        scout_profile = coalesce(scout_profile, $7::jsonb), scout_profile_at = coalesce(scout_profile_at, $8),
        scout_decision = $9, scout_decided_at = CASE WHEN $10 THEN $11 ELSE scout_decided_at END, scout_decided_by = CASE WHEN $10 THEN $12::uuid ELSE scout_decided_by END,
        meta_check = coalesce(meta_check, $13::jsonb), meta_checked_at = CASE WHEN meta_check IS NULL THEN $14::timestamptz ELSE meta_checked_at END
      WHERE id = $1`, [keepId, drop.platforms, drop.platform_group, drop.publisher ?? '', drop.store_check ? JSON.stringify(drop.store_check) : null, drop.scout_vr ?? null,
      drop.scout_profile ? JSON.stringify(drop.scout_profile) : null, (drop as { scout_profile_at?: string | null }).scout_profile_at ?? null,
      decision, fromDrop, drop.scout_decided_at ?? null, drop.scout_decided_by ?? null, drop.meta_check ? JSON.stringify(drop.meta_check) : null, drop.meta_checked_at ?? null]);
    await c.query(`UPDATE game_scout_decisions SET game_id = $1 WHERE game_id = $2`, [keepId, dropId]);
    if (keep.scout_decision && drop.scout_decision && keep.scout_decision !== drop.scout_decision)
      await c.query(`INSERT INTO game_scout_decisions (game_id, decision, previous, decided_by) VALUES ($1, 'erdekel', $2, $3)`, [keepId, keep.scout_decision, userId]);
    await c.query(`UPDATE publisher_scores SET game_id = $1 WHERE game_id = $2 AND thread_id IS NULL`, [keepId, dropId]);
    // 2026-12-20 (átnézés): MINDEN más, játékhoz kötött adat is átkerül (pénzügyi kalkuláció, marketingnapló és -keret, saját havi eladás, projektkereső,
    // tartalmak, creator-együttműködések / -megkeresések, bolti ellenőrzések, social, megjelenés utáni mérés …) – eddig ezek a megszűnő adatlapon maradtak.
    // A táblák listáját az adatbázis adja (új tábla sem marad ki). Egyedi kulcs-ütközésnél (pl. ugyanarra a hónapra már van keret) az a sor a régi adatlapon
    // marad – nem vész el, és az audit jelzi.
    const stuck = await moveRemainingGameRefs(c, keepId, dropId);
    await c.query(`UPDATE social_accounts SET game_ids = ARRAY(SELECT DISTINCT x FROM unnest(array_replace(game_ids, $2::uuid, $1::uuid)) x) WHERE $2::uuid = ANY(game_ids)`, [keepId, dropId]);
    await c.query(`UPDATE games SET release_watch = coalesce(release_watch, $2), release_watch_on = coalesce(release_watch_on, $3), release_watch_ea = release_watch_ea OR coalesce($4, false),
        release_watch_at = coalesce(release_watch_at, $5), publisher_check = coalesce(publisher_check, $6::jsonb), publisher_checked_at = coalesce(publisher_checked_at, $7),
        trailer = coalesce(trailer, $8::jsonb), trailer_at = coalesce(trailer_at, $9) WHERE id = $1`,
      [keepId, (drop as Record<string, unknown>).release_watch ?? null, (drop as Record<string, unknown>).release_watch_on ?? null, (drop as Record<string, unknown>).release_watch_ea ?? null,
        (drop as Record<string, unknown>).release_watch_at ?? null, jsonOrNull((drop as Record<string, unknown>).publisher_check), (drop as Record<string, unknown>).publisher_checked_at ?? null,
        jsonOrNull((drop as Record<string, unknown>).trailer), (drop as Record<string, unknown>).trailer_at ?? null]);
    if (stuck.length) await c.query(`INSERT INTO game_events (game_id, at, kind, text, source_type) VALUES ($1, now(), 'osszevonas', $2, 'kezi')`,
      [keepId, `Összevonáskor ütközés miatt a régi adatlapon maradt: ${stuck.join(', ')}`.slice(0, 500)]);
    await c.query(`UPDATE games SET merged_into = $1, updated_at = now() WHERE id = $2`, [keepId, dropId]);
    await c.query(`UPDATE game_merge_suggestions SET status = 'osszevonva', decided_by = $3 WHERE (game_a = $1 AND game_b = $2) OR (game_a = $2 AND game_b = $1)`, [keepId, dropId, userId]);
    await c.query(`INSERT INTO game_events (game_id, at, kind, text, source_type) VALUES ($1, now(), 'osszevonas', $2, $3)`,
      [keepId, userId ? `Összevonva ezzel: „${drop.name}”` : `Összevonva (Claude) ezzel: „${drop.name}” – ${(note ?? '').slice(0, 300)}`, userId ? 'kezi' : 'ai']);
  });
  await audit({ userId, action: userId ? 'games_merged' : 'games_merged_ai', entityType: 'game', entityId: keepId, details: { dropId, ...(note ? { note } : {}) } });
}
const jsonOrNull = (v: unknown) => (v === null || v === undefined ? null : JSON.stringify(v));
/** Az összevonásban külön (másolással vagy szabállyal) kezelt hivatkozások – ezekhez az általános áthelyezés nem nyúl. */
const MERGE_HANDLED = new Set(['games.merged_into', 'creators.merged_into', 'game_merge_suggestions.game_a', 'game_merge_suggestions.game_b', 'game_competitors.game_id',
  'game_competitors.competitor_id', 'competitor_alerts.game_id', 'competitor_alerts.competitor_id', 'game_contacts.game_id', 'game_metrics.game_id', 'store_reviews.game_id',
  'game_announcements.game_id', 'game_keys.game_id']);
/** A maradék játék-hivatkozások áthelyezése a megtartott adatlapra; ütköző sorok egyenként (mentési ponttal) – visszaadja, hol maradt sor. */
async function moveRemainingGameRefs(c: import('pg').PoolClient, keepId: string, dropId: string): Promise<string[]> {
  const cols = (await c.query<{ t: string; col: string }>(`SELECT table_name AS t, column_name AS col FROM information_schema.columns
      WHERE table_schema = 'public' AND data_type = 'uuid' AND (column_name = 'game_id' OR (column_name = 'competitor_id' AND table_name LIKE 'competitor%'))
      ORDER BY table_name, column_name`)).rows.filter((x) => !MERGE_HANDLED.has(`${x.t}.${x.col}`));
  const stuck: string[] = [];
  for (const { t, col } of cols) {
    const id = (x: string) => '"' + x.replace(/"/g, '""') + '"';
    await c.query('SAVEPOINT mv');
    try { await c.query(`UPDATE ${id(t)} SET ${id(col)} = $1 WHERE ${id(col)} = $2`, [keepId, dropId]); await c.query('RELEASE SAVEPOINT mv'); continue; }
    catch (e) { await c.query('ROLLBACK TO SAVEPOINT mv'); if ((e as { code?: string }).code !== '23505') throw e; }
    // egyedi kulcs-ütközés: soronként, az ütköző sor marad
    const rows = (await c.query<{ ct: string }>(`SELECT ctid::text AS ct FROM ${id(t)} WHERE ${id(col)} = $1`, [dropId])).rows;
    let left = 0;
    for (const r of rows) {
      await c.query('SAVEPOINT mv1');
      try { await c.query(`UPDATE ${id(t)} SET ${id(col)} = $1 WHERE ctid = $2::tid`, [keepId, r.ct]); await c.query('RELEASE SAVEPOINT mv1'); }
      catch (e) { await c.query('ROLLBACK TO SAVEPOINT mv1'); if ((e as { code?: string }).code !== '23505') throw e; left++; }
    }
    await c.query('RELEASE SAVEPOINT mv');
    if (left) stuck.push(`${t} (${left})`);
  }
  return stuck;
}

export async function rejectMerge(id: string, userId: string) {
  await q(`UPDATE game_merge_suggestions SET status = 'elutasitva', decided_by = $2 WHERE id = $1 AND status = 'nyitott'`, [id, userId]);
}

// ---------------------------------------------------------------------------------------------
// Lekérdezések a felülethez
// ---------------------------------------------------------------------------------------------
export type GameListItem = GameRow & { /** mi kerestük (különben minket kerestek, vagy kézzel vettük fel) */ found?: boolean; /** elutasítottuk (levélben jött játék) */ rejected?: boolean; score: number | null; coverage: number | null; confidence: string | null; verdict: string | null; steam_reviews: number | null;
  steam_pct: string | null; threads: number; header_image: string | null;
  /** a játék levelezései közül a legjobb legutóbbi Publisher Score (Dani 2026-12-16: a régi pontszám helyett ez látszik) */
  ps_min: string | null; ps_max: string | null; ps_prescreen: 'atment' | 'nem_ment_at' | 'adat_kell' | null; ps_trust: number | null; ps_thread: string | null };

/**
 * Az „Új vizsgált játékok” köre (Dani 2026-12-17): Quest VR-játék (felderítés / kézi link / CSV), levelezés nélkül – a csapat döntésétől függetlenül;
 * továbbá a projektkereső Quest nélküli VR-játéka (Dani 2026-12-18: „Jelenjenek”) – csak ha projektkereső-találathoz kötött;
 * továbbá a megjelent / Early Access figyelés játéka (Dani 2026-12-20: Steamen vagy Questen, vagy mindkettőn).
 */
export const SCOUT_BASE_SQL = `g.platform_group = 'vr' AND g.origin IN ('scout', 'kezi', 'csv')
  AND ('Quest' = ANY(g.platforms) OR g.release_watch IS NOT NULL OR (g.origin = 'scout' AND EXISTS (SELECT 1 FROM project_leads pl0 WHERE pl0.game_id = g.id AND pl0.status = 'jatek')))
  AND NOT EXISTS (SELECT 1 FROM mail_threads t0 WHERE t0.game_id = g.id) AND NOT EXISTS (SELECT 1 FROM marketing_profiles mp0 WHERE mp0.game_id = g.id)`;
/** (A saját, marketinglistán lévő játékunk nem talált játék.) Nyitott: még nem döntöttünk róla (és kézzel sem léptették tovább). */
export const SCOUT_NEW_SQL = `g.scout_decision IS NULL AND g.stage = 'felderitve' AND ${SCOUT_BASE_SQL}`;
/** atment: nyitott és átment a szűrőn (alapnézet); elemzes: nyitott, de (még) nem ment át – a kettő együtt a nyitott (Dani 2026-12-25). */
export type ScoutFilter = 'atment' | 'elemzes' | 'nyitott' | 'erdekel' | 'nem_erdekel' | 'nagy' | 'osszes';
/** A projektkereső állapot-szűrője (Dani 2026-12-20): hamarosan megjelenő / az elmúlt 90 napban megjelent / Early Access / valószínűleg kiadó nélküli. */
export type WatchFilter = 'hamarosan' | 'megjelent' | 'early_access' | 'nincs_kiado';
export const WATCH_FILTERS: WatchFilter[] = ['hamarosan', 'megjelent', 'early_access', 'nincs_kiado'];
export function watchWhere(f: WatchFilter): string {
  if (f === 'megjelent') return `g.release_watch_on >= current_date - 90`;
  if (f === 'early_access') return `g.release_watch_ea`;
  if (f === 'nincs_kiado') return `coalesce((g.publisher_check->>'likelyNone')::boolean, false)`;
  return `(g.release_state = 'hamarosan' OR EXISTS (SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(g.store_check->'items') = 'array' THEN g.store_check->'items' ELSE '[]'::jsonb END) i0
      WHERE i0->'sq'->>'comingSoon' = 'true' OR i0->'steam'->>'comingSoon' = 'true'))`;
}
/** A már elküldött, még meg nem válaszolt megkeresés játéka: a Kereső „Érdekel” listájában marad, amíg a fejlesztő nem válaszol (Dani 2026-12-28). */
export const SCOUT_SENT_SQL = `(g.platform_group = 'vr' AND g.origin IN ('scout', 'kezi', 'csv') AND EXISTS (SELECT 1 FROM dev_outreach o0 WHERE o0.game_id = g.id AND (o0.status IN ('elkuldve', 'visszapattant') OR (o0.status = 'elvetve' AND o0.bounced_at IS NOT NULL)))
  AND NOT EXISTS (SELECT 1 FROM mail_threads t1 WHERE t1.game_id = g.id AND NOT EXISTS (SELECT 1 FROM dev_outreach o1 WHERE o1.game_id = g.id AND o1.provider_thread_id = t1.provider_thread_id)))`;
/** A túl nagy stúdió játéka a nyitottak közül külön listába kerül („nagy”), amíg nem döntöttünk róla. */
export function scoutWhere(f: ScoutFilter): string {
  if (f === 'atment') return `${SCOUT_NEW_SQL} AND ${SCOUT_PASSED_SQL} AND NOT ${SCOUT_BIG_SQL}`;
  if (f === 'elemzes') return `${SCOUT_NEW_SQL} AND NOT ${SCOUT_PASSED_SQL} AND NOT ${SCOUT_BIG_SQL}`;
  if (f === 'nagy') return `${SCOUT_NEW_SQL} AND ${SCOUT_BIG_SQL}`;
  if (f === 'nyitott') return SCOUT_NEW_SQL;
  if (f === 'osszes') return SCOUT_BASE_SQL;
  return f === 'erdekel' ? `g.scout_decision = 'erdekel' AND ((${SCOUT_BASE_SQL}) OR ${SCOUT_SENT_SQL})` : `g.scout_decision = 'nem_erdekel' AND ((${SCOUT_BASE_SQL}) OR ${SCOUT_SENT_SQL})`;
}
/** Élő húzásos döntés a játék bármelyik levelezésén (lead_choices): továbbvittük / elutasítottuk. */
export const leadSql = (choice?: 'tovabb' | 'elutasit') => `EXISTS (SELECT 1 FROM lead_choices lc JOIN mail_threads lt ON lt.id = lc.thread_id
  WHERE lt.game_id = g.id AND lt.hidden_at IS NULL AND lc.status NOT IN ('visszavonva', 'sikertelen')${choice ? ` AND lc.choice = '${choice}'` : ''})`;
/** A továbbvitt játékról később „Nem kell” döntés született (pl. a teszt után „Nem folytatjuk”) – 2026-12-28: a legutolsó döntés számít. */
const LATER_NO = `EXISTS (SELECT 1 FROM lead_choices lc JOIN mail_threads lt ON lt.id = lc.thread_id WHERE lt.game_id = g.id AND lt.hidden_at IS NULL AND lc.choice = 'tovabb' AND lc.status = 'kesz'
  AND (SELECT pd.decision = 'nem_kell' AND pd.created_at > lc.created_at FROM publisher_decisions pd WHERE pd.thread_id = lc.thread_id ORDER BY pd.created_at DESC LIMIT 1))`;
/** „Nem kell” a legutolsó döntés a játék levelezésein, és azóta nem mondtuk húzással, hogy mégis érdekel. */
const NO_SQL = `EXISTS (SELECT 1 FROM (SELECT pd.decision, pd.created_at FROM publisher_decisions pd JOIN mail_threads nt ON nt.id = pd.thread_id WHERE nt.game_id = g.id AND nt.hidden_at IS NULL ORDER BY pd.created_at DESC LIMIT 1) z
  WHERE z.decision = 'nem_kell' AND NOT EXISTS (SELECT 1 FROM lead_choices lc JOIN mail_threads lt ON lt.id = lc.thread_id WHERE lt.game_id = g.id AND lc.choice = 'tovabb' AND lc.status = 'kesz' AND lc.created_at > z.created_at))`;
export const REJECTED_SQL = `(g.stage = 'elutasitott' OR ${leadSql('elutasit')} OR ${LATER_NO} OR ${NO_SQL})`;
/** Az „Elutasított” lista (Dani 2026-12-29: „az elutasított játékok hol vannak?”): a levélben jöttek és a „Nem érdekel” jelölésű találtak egy helyen. */
export const REJECTED_LIST_SQL = `(${REJECTED_SQL} OR (${scoutWhere('nem_erdekel')}))`;
/**
 * A játék útja (Dani 2026-12-29: Kereső → húzás → Játékok → teszt → Projektek) – egy játék egyszerre egy helyen van:
 *  - Kereső / „Minket kerestek” (INCOMING_SQL): levélben jött, és még nem dőlt el, érdekel-e;
 *  - Játékok (ACTIVE_SQL): jobbra húztuk, a szűrő átengedte, tesztre adtuk, „Kell” döntés van rá, mi kerestük és érdekel, vagy kézzel vettük fel;
 *  - Projektek (IN_PROJECT_SQL): élő projektje van (Asztalon vagy futó).
 * Az első szűrésen átment játékhoz nem kell húzni: magától a Játékok közé kerül (Dani: „ezt a lépést automatizációval és jó szűrővel ki lehetne hagyni”).
 */
export const IN_PROJECT_SQL = `(EXISTS (SELECT 1 FROM projects lp WHERE lp.game_id = g.id AND lp.deleted_at IS NULL AND lp.status = 'aktiv')
  OR EXISTS (SELECT 1 FROM mail_threads pt JOIN projects lq ON lq.id = pt.project_id AND lq.deleted_at IS NULL AND lq.status = 'aktiv' WHERE pt.game_id = g.id AND pt.hidden_at IS NULL))`;
/** Mi kerestük meg (akkor is, ha azóta válaszolt, és ezért már levelezésünk van). */
export const FOUND_SQL = `(g.origin = 'scout' OR g.scout_decision IS NOT NULL OR EXISTS (SELECT 1 FROM dev_outreach fo WHERE fo.game_id = g.id))`;
export const RUNNING_STAGE = `g.stage NOT IN ('elutasitott','felfuggesztett','lezart','felderitve')`;
export const ACCEPTED_SQL = `(g.origin <> 'pitch' OR (${FOUND_SQL} AND g.scout_decision IS DISTINCT FROM 'nem_erdekel') OR ${leadSql('tovabb')}
  OR EXISTS (SELECT 1 FROM qa_assignments qa WHERE qa.game_id = g.id AND qa.status <> 'cancelled')
  OR EXISTS (SELECT 1 FROM publisher_decisions kd JOIN mail_threads kt ON kt.id = kd.thread_id WHERE kt.game_id = g.id AND kt.hidden_at IS NULL AND kd.decision = 'kell')
  OR EXISTS (SELECT 1 FROM mail_threads st WHERE st.game_id = g.id AND st.hidden_at IS NULL AND (SELECT s9.prescreen = 'atment' FROM publisher_scores s9 WHERE s9.thread_id = st.id ORDER BY s9.created_at DESC LIMIT 1)))`;
export const INCOMING_SQL = `(${RUNNING_STAGE} AND NOT ${REJECTED_SQL} AND NOT ${IN_PROJECT_SQL} AND NOT ${ACCEPTED_SQL})`;
export const ACTIVE_SQL = `(NOT ${REJECTED_SQL} AND NOT ${IN_PROJECT_SQL} AND ((${RUNNING_STAGE} AND ${ACCEPTED_SQL}) OR (${scoutWhere('erdekel')})))`;
export async function listGames(f: { id?: string; platform?: string; stage?: string; verdict?: string; demo?: boolean; origin?: string; q?: string; sort?: string; limit?: number; scout?: ScoutFilter; watch?: WatchFilter; /** minket kerestek / mi kerestük */ who?: 'ok' | 'mi' }): Promise<GameListItem[]> {
  const where = [`g.merged_into IS NULL`, `g.deleted_at IS NULL`];
  const p: unknown[] = [];
  const add = (sql: string, v: unknown) => { p.push(v); where.push(sql.replace('$?', `$${p.length}`)); };
  if (f.id) add(`g.id = $?`, f.id);   // egyetlen játék (levélnézet játékkártyája, 2026-12-18)
  if (f.platform) add(`g.platform_group = $?`, f.platform);
  // a húzással eldöntött játék lekerül az alaplistáról (Dani 2026-12-28: „ha valamit jobbra húztunk, az miért marad a játékokban?”); név szerinti keresésnél megvan
  if (f.stage === 'aktiv') where.push(f.q?.trim() ? `(${RUNNING_STAGE} OR ${ACTIVE_SQL})` : ACTIVE_SQL);
  else if (f.stage === 'bejovo') where.push(f.q?.trim() ? RUNNING_STAGE : INCOMING_SQL);
  else if (f.stage === 'tovabbvitt') where.push(IN_PROJECT_SQL);
  else if (f.stage === 'elutasitott') where.push(REJECTED_LIST_SQL);
  else if (f.stage) add(`g.stage = $?`, f.stage);
  if (f.who) where.push(f.who === 'mi' ? FOUND_SQL : `NOT ${FOUND_SQL} AND g.origin = 'pitch'`);
  if (f.verdict) add(`s.verdict = $?`, f.verdict);
  if (f.demo) where.push(`g.has_demo`);
  if (f.scout) where.push(scoutWhere(f.scout));
  if (f.watch) where.push(watchWhere(f.watch));
  if (f.origin) add(`g.origin = $?`, f.origin);
  else where.push(`g.origin <> 'versenytars'`);   // a versenytárs-adatlap nem lead: csak a játék Versenytársak részén látszik
  if (f.q?.trim()) {   // név (egységesített alakban) vagy fejlesztő; a két paraméter sorszáma a felvétel UTÁN számolva (2026-12-25: előtte $0 volt, és a kereső hibaoldalra futott)
    p.push(normName(f.q), f.q.trim().toLowerCase());
    where.push(`((g.norm_name LIKE '%' || $${p.length - 1}::text || '%' AND $${p.length - 1}::text <> '') OR lower(g.developer) LIKE '%' || $${p.length}::text || '%')`);
  }
  const order = f.sort === 'uj' ? 'g.created_at DESC' : f.sort === 'utolso' ? 'g.last_contact_at DESC NULLS LAST' : f.sort === 'ertekeles' ? 'm.reviews_total DESC NULLS LAST' : '(ps.score_min + ps.score_max) DESC NULLS LAST, ps.score_min DESC NULLS LAST, g.updated_at DESC';
  p.push(Math.min(f.limit ?? 60, 300));
  return q<GameListItem>(`SELECT g.*, s.score, s.coverage, s.confidence, s.verdict, m.reviews_total AS steam_reviews, m.positive_pct AS steam_pct,
      ps.score_min AS ps_min, ps.score_max AS ps_max, ps.prescreen AS ps_prescreen, ps.trust AS ps_trust, ps.thread_id AS ps_thread,
      (SELECT count(*)::int FROM mail_threads t WHERE t.game_id = g.id) AS threads, ${FOUND_SQL} AS found, ${REJECTED_SQL} AS rejected,
      (SELECT (e.data->'images'->>'header') FROM game_evaluations e JOIN mail_threads t ON t.id = e.thread_id WHERE t.game_id = g.id ORDER BY e.updated_at DESC LIMIT 1) AS header_image
    FROM games g LEFT JOIN game_scores s ON s.game_id = g.id
    LEFT JOIN LATERAL (SELECT reviews_total, positive_pct FROM game_metrics WHERE game_id = g.id AND store = 'steam' ORDER BY day DESC LIMIT 1) m ON true
    LEFT JOIN LATERAL (SELECT y.* FROM (
        SELECT x.thread_id, x.score_min, x.score_max, x.prescreen, x.trust, 0 AS pri FROM (SELECT DISTINCT ON (s2.thread_id) s2.thread_id, s2.score_min, s2.score_max, s2.prescreen, s2.trust
          FROM publisher_scores s2 JOIN mail_threads t2 ON t2.id = s2.thread_id WHERE t2.game_id = g.id AND t2.hidden_at IS NULL ORDER BY s2.thread_id, s2.created_at DESC) x
        UNION ALL
        -- levelezés nélküli (felderített) játék pontja – csak ha nincs levelezésből származó
        SELECT NULL::uuid, s3.score_min, s3.score_max, s3.prescreen, s3.trust, 1 FROM (SELECT score_min, score_max, prescreen, trust FROM publisher_scores
          WHERE thread_id IS NULL AND game_id = g.id ORDER BY created_at DESC LIMIT 1) s3) y
      ORDER BY y.pri, (y.score_min + y.score_max) DESC, y.score_min DESC LIMIT 1) ps ON true
    WHERE ${where.join(' AND ')} ORDER BY ${order} LIMIT $${p.length}`, p);
}

export async function gameDetail(id: string) {
  const g = await q1<GameRow>(`SELECT * FROM games WHERE id = $1`, [id]);
  if (!g) return null;
  const [links, facts, events, contacts, metrics, score, threads, merges, projects] = await Promise.all([
    q<{ id: string; kind: string; url: string; source_type: string; source_at: string | null; checked_at: string | null }>(`SELECT id, kind, url, source_type, source_at, checked_at FROM game_links WHERE game_id = $1 ORDER BY kind, created_at`, [id]),
    q<{ id: string; field: string; value: string; kind: string; source_type: string; source_ref: string | null; source_at: string | null; quote: string; superseded_at: string | null; source_idx: number | null; created_at: string }>(
      `SELECT id, field, value, kind, source_type, source_ref, source_at, quote, superseded_at, source_idx, created_at FROM game_facts WHERE game_id = $1 ORDER BY field, source_at DESC NULLS LAST`, [id]),
    q<{ id: number; at: string; kind: string; text: string; source_type: string; source_ref: string | null }>(`SELECT id, at, kind, text, source_type, source_ref FROM game_events WHERE game_id = $1 ORDER BY at DESC, id DESC LIMIT 200`, [id]),
    q<{ email: string; name: string; role: string; first_at: string | null; last_at: string | null }>(`SELECT email, name, role, first_at, last_at FROM game_contacts WHERE game_id = $1 ORDER BY last_at DESC NULLS LAST`, [id]),
    q<{ store: string; day: string; reviews_total: number | null; positive_pct: string | null; ccu_avg: string | null; rating: string | null; rating_count: number | null }>(`SELECT store, day::text, reviews_total, positive_pct, ccu_avg, rating, rating_count FROM game_metrics WHERE game_id = $1 ORDER BY day`, [id]),
    q1<{ score: number | null; coverage: number; confidence: string; verdict: string; parts: import('./util').ScorePart[]; basis: string; at: string }>(`SELECT * FROM game_scores WHERE game_id = $1`, [id]),
    q<{ id: string; subject: string; last_message_at: string | null; internal: boolean; state: string }>(`SELECT id, subject, last_message_at, internal, state FROM mail_threads WHERE game_id = $1 ORDER BY last_message_at DESC NULLS LAST`, [id]),
    q<{ id: string; other_id: string; other_name: string; reason: string }>(`SELECT s.id, o.id AS other_id, o.name AS other_name, s.reason FROM game_merge_suggestions s
      JOIN games o ON o.id = CASE WHEN s.game_a = $1 THEN s.game_b ELSE s.game_a END WHERE s.status = 'nyitott' AND $1 IN (s.game_a, s.game_b) AND o.merged_into IS NULL`, [id]),
    q<{ id: string; name: string; kind: string; status: string }>(`SELECT id, name, kind, status FROM projects WHERE game_id = $1 AND deleted_at IS NULL`, [id]),
  ]);
  const ps = (await (await import('../publisher-score')).psBriefsForGames([id])).get(id) ?? null;
  return { game: g, links, facts, events, contacts, metrics, score, threads, merges, projects, ps };
}

export async function openMergeSuggestions() {
  return q<{ id: string; a_id: string; a_name: string; b_id: string; b_name: string; reason: string; ai_verdict: string | null; ai_reason: string }>(`SELECT s.id, a.id AS a_id, a.name AS a_name, b.id AS b_id, b.name AS b_name, s.reason,
      s.ai_verdict, s.ai_reason
    FROM game_merge_suggestions s JOIN games a ON a.id = s.game_a JOIN games b ON b.id = s.game_b
    WHERE s.status = 'nyitott' AND a.merged_into IS NULL AND b.merged_into IS NULL AND a.deleted_at IS NULL AND b.deleted_at IS NULL ORDER BY s.created_at DESC LIMIT 50`);
}

export { extractLinks, FIELD_LABEL };
