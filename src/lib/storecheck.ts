import { createHash } from 'node:crypto';
import { backoffActive, withBackoff } from './ai/budget';
import { q, q1 } from './db';
import { runStoreVerdict } from './ai/index';
import { audit } from './audit';
import type { StoreCheck } from './inbox';
import { decisionLine, recentDecisions, recordDecision } from './learning';
import { reviewStrength } from './review-strength';
import { extractLinks } from './topics-util';
import { metaIdFromUrl, questData, steamAppIdFromUrl, steamCharts, steamData } from './market/sources';

/**
 * Store-linkek a levelekben: felismerés, adatlekérés közvetlenül a boltból (Steam, vrdb/Quest), és AI-javaslat
 * („Érdemes megnézni / Nem nekünk való / Bizonytalan”) a csapat korábbi döntései alapján. Csak javaslat.
 */
const STORES: [string, RegExp][] = [
  ['Steam', /^https?:\/\/store\.steampowered\.com\/app\/\d+/i],
  ['Meta Quest', /^https?:\/\/(www\.)?(meta\.com|oculus\.com)\/([a-z-]+\/)*experiences\//i],
  ['PlayStation', /^https?:\/\/(store\.playstation\.com|www\.playstation\.com\/[a-z-]+\/games)\//i],
  ['Xbox', /^https?:\/\/(www\.)?xbox\.com\/[a-z-]+\/games\/store\//i],
  ['Nintendo', /^https?:\/\/(www\.)?nintendo\.com\/[a-z-]+\/store\/products\//i],
  ['App Store', /^https?:\/\/apps\.apple\.com\//i],
  ['Google Play', /^https?:\/\/play\.google\.com\/store\/apps\//i],
  ['itch.io', /^https?:\/\/[a-z0-9-]+\.itch\.io\/[a-z0-9-]+/i],
  ['Epic', /^https?:\/\/store\.epicgames\.com\//i],
];

export function storeOf(url: string): string | null {
  for (const [name, re] of STORES) if (re.test(url)) return name;
  return null;
}

/** A szövegben lévő store-linkek (ismétlés nélkül, legfeljebb 4). */
export function storeLinks(text: string): { store: string; url: string }[] {
  const seen = new Set<string>();
  const out: { store: string; url: string }[] = [];
  for (const m of text.matchAll(/https?:\/\/[^\s<>"')\]]+/gi)) {
    const url = m[0].replace(/[.,;:!?]+$/, '');
    const store = storeOf(url);
    if (!store) continue;
    const key = store === 'Steam' ? `steam:${steamAppIdFromUrl(url)}` : store === 'Meta Quest' ? `quest:${metaIdFromUrl(url) ?? url}` : url.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ store, url });
    if (out.length >= 4) break;
  }
  return out;
}

const keyOf = (links: { url: string }[]) => createHash('sha1').update(links.map((l) => l.url).sort().join('|')).digest('hex').slice(0, 16);

/** Ellenőrzésre váró szálak: bejövő levélben store-link, és még nincs (vagy elavult) ellenőrzés. A worker hívja. */
/** 2026-12-21 (gyorsítás): a worker percenként hívja; az első kör után csak azokat a szálakat nézi, amelyekbe az előző teljes kör óta bejövő levél érkezett.
 *  A határ csak akkor lép tovább, ha a kör nem állt meg a limitnél és nem érte el az 50-es lekérési korlátot; a visszaléptetett szálak (ai_backoff) mindig sorra kerülnek. */
let scannedUntil: Date | null = null;
export function resetStoreCheckWatermark() { scannedUntil = null; }

export async function storeCheckPending(limit = 5): Promise<number> {
  const started = new Date();
  const since = scannedUntil;
  // a jelölt szálakat előbb olcsó feltételekkel szűrjük (MATERIALIZED), és csak az ő bejövő leveleiken fut a reguláris kifejezés
  const rows = await q<{ id: string; text: string; store_check: StoreCheck | null }>(`
    WITH cand AS MATERIALIZED (
      SELECT t.id, t.store_check FROM mail_threads t
      WHERE t.category = 'normal' AND t.last_message_at > now() - interval '30 days'
        -- 2026-12-21 (gyorsítás): csak ahol még nincs ellenőrzés, vagy azóta új bejövő levél jött (különben a linkek – és így a kulcs – ugyanazok, a régi kód is kihagyta)
        AND (t.store_check IS NULL OR t.store_check->>'at' IS NULL
             OR EXISTS (SELECT 1 FROM mail_messages mx WHERE mx.thread_id = t.id AND mx.direction = 'in' AND mx.created_at > (t.store_check->>'at')::timestamptz))
        AND ($1::timestamptz IS NULL OR t.updated_at > $1   -- pl. Tájékoztatóból visszasorolt levelezés
             OR EXISTS (SELECT 1 FROM ai_backoff b WHERE b.key = 'store:' || t.id)   -- visszaléptetett: később újra sorra kerül
             OR EXISTS (SELECT 1 FROM mail_messages my WHERE my.thread_id = t.id AND my.direction = 'in' AND my.created_at > $1)))
    SELECT c.id, string_agg(m.body_text, E'\\n') AS text, c.store_check
    FROM cand c JOIN mail_messages m ON m.thread_id = c.id AND m.direction = 'in'
    WHERE m.body_text ~* '(steampowered|meta\\.com|oculus\\.com|playstation|xbox\\.com|nintendo\\.com|apps\\.apple|play\\.google|itch\\.io|epicgames)'
    GROUP BY c.id, c.store_check ORDER BY max(m.sent_at) DESC LIMIT 50`, [since]);
  let done = 0, complete = rows.length < 50;
  for (const r of rows) {
    const links = storeLinks(r.text);
    if (!links.length) continue;
    if (r.store_check?.key === keyOf(links)) continue;
    if (done >= limit) { complete = false; break; }
    if (await backoffActive(`store:${r.id}`)) continue;
    await withBackoff(`store:${r.id}`, () => checkThread(r.id, links));
    done++;
  }
  // 2 perc ráhagyás: az épp a lekérdezés alatt beírt levél se maradjon ki
  if (complete) scannedUntil = new Date(started.getTime() - 2 * 60_000);
  return done;
}

export async function checkThread(threadId: string, links?: { store: string; url: string }[]): Promise<StoreCheck | null> {
  const t = await q1<{ subject: string; topic: string | null; gist: string; store_check: StoreCheck | null }>(`SELECT subject, topic, gist, store_check FROM mail_threads WHERE id = $1`, [threadId]);
  if (!t) return null;
  if (!links) {
    const text = (await q<{ body_text: string }>(`SELECT body_text FROM mail_messages WHERE thread_id = $1 AND direction = 'in'`, [threadId])).map((m) => m.body_text).join('\n');
    links = storeLinks(text);
  }
  if (!links.length) return null;
  const items: StoreCheck['items'] = [];
  for (const l of links) {
    const it: StoreCheck['items'][number] = { store: l.store, url: l.url };
    if (l.store === 'Steam') {
      const id = steamAppIdFromUrl(l.url);
      // a link a levélből jön, ezért az azonosító a mérvadó (nem kell címegyezés)
      if (id) { const s = await steamData(id, null); it.steam = s.data; if (s.data) (it as { charts?: unknown }).charts = await steamCharts(id); }
    } else if (l.store === 'Meta Quest' && (metaIdFromUrl(l.url) || t.topic)) {
      it.quest = (await questData(t.topic ?? '', metaIdFromUrl(l.url))).data;
    }
    items.push(it);
  }
  const past = await recentDecisions(40);
  const data = items.map((i) => {
    const s = i.steam;
    const parts = [`store=${i.store}`, `url=${i.url}`];
    if (s) parts.push(`name=${s.name}`, `price=${s.price ?? 'n/a'}`, `release=${s.comingSoon ? 'coming soon' : s.releaseDate ?? 'n/a'}`, `genres=${s.genres.join('/')}`, `vr=${s.vr}`,
      s.reviews ? `reviews=${s.reviews.total}` : 'reviews=n/a', s.reviews?.pct != null ? `positivePct=${s.reviews.pct}` : '', `reviewEvidence=${reviewStrength(s.reviews?.total).label}`);
    if (i.quest) parts.push(`questRating=${i.quest.rating ?? 'n/a'}`, `questRatings=${i.quest.ratingCount ?? 'n/a'}`, `questEvidence=${reviewStrength(i.quest.ratingCount).label}`);
    return parts.filter(Boolean).join('; ');
  }).join('\n');
  const ctx = `<data>\n${data}\n</data>\n<email>Subject: ${t.subject.replace(/<\/?(email|data)[^>]*>/gi, '')}\nGist: ${t.gist.replace(/<\/?(email|data)[^>]*>/gi, '')}</email>\n\nPast decisions of the team (most recent first):\n${past.map(decisionLine).join('\n') || '(none yet)'}`;
  const v = await runStoreVerdict(ctx, threadId);
  const names = new Set(past.map((p) => p.name.toLowerCase()));
  // kevés értékelésnél a magas % önmagában nem bizonyíték: „Érdemes” helyett „Bizonytalan”, ha más erős jel sincs
  const st = items.find((i) => i.steam?.reviews)?.steam?.reviews ?? null;
  const qr = items.find((i) => i.quest)?.quest ?? null;
  const strongest = Math.max(reviewStrength(st?.total).level, reviewStrength(qr?.ratingCount).level);
  let verdict = v?.verdict ?? 'bizonytalan';
  let reason = v?.reason ?? 'Az AI-értékelés most nem volt elérhető; a store-adatok lent láthatók.';
  if ((st || qr) && strongest <= 1 && verdict === 'erdemes') {
    verdict = 'bizonytalan';
    reason += ` (Kevés az értékelés: ${st?.total ?? qr?.ratingCount ?? 0} – a pozitív arány még nem megbízható.)`;
  }
  const check: StoreCheck = {
    key: keyOf(links), at: new Date().toISOString(), items,
    verdict, reason,
    similar: (v?.similar ?? []).filter((x) => names.has(x.name.toLowerCase())),       // csak létező korábbi döntésre hivatkozhat
    feedback: t.store_check?.key === keyOf(links) ? t.store_check.feedback ?? null : null,
  };
  await q(`UPDATE mail_threads SET store_check = $2 WHERE id = $1`, [threadId, JSON.stringify(check)]);
  return check;
}

/**
 * A régebben beérkezett, sok linket tartalmazó levelek: eddig csak az első 6 link maradt meg, a videó kieshetett (Dani 2026-12-25) → a linkek újraolvasása.
 * Csak ahol betelt a 6 hely, nincs köztük videó, de a levélben van YouTube- / Vimeo-link.
 */
export async function refillVideoLinks(limit = 20): Promise<number> {
  const rows = await q<{ id: string; links: unknown; text: string }>(`SELECT t.id, t.links, string_agg(m.body_text, E'\\n' ORDER BY m.sent_at DESC) AS text
      FROM mail_threads t JOIN mail_messages m ON m.thread_id = t.id AND m.direction = 'in'
     WHERE t.hidden_at IS NULL AND t.last_message_at > now() - interval '90 days' AND jsonb_typeof(t.links) = 'array' AND jsonb_array_length(t.links) = 6
       AND NOT t.links @> '[{"label":"Videó"}]' AND EXISTS (SELECT 1 FROM mail_messages v WHERE v.thread_id = t.id AND v.direction = 'in' AND v.body_text ~* '(youtube\\.com|youtu\\.be|vimeo\\.com)/')
     GROUP BY t.id LIMIT $1`, [limit]);
  let n = 0;
  for (const r of rows) {
    const links = extractLinks(r.text);
    if (!links.some((l) => l.label === 'Videó')) continue;
    await q(`UPDATE mail_threads SET links = $2 WHERE id = $1`, [r.id, JSON.stringify(links)]);
    n++;
  }
  return n;
}

/**
 * A levélben Meta Quest-link van, de a bolti adat hiányzik (Dani 2026-12-25: a játékot eddig a levél témája szerint kerestük) → pótlás az azonosítóból.
 * A worker 5 percenként hívja; amit a forrás nem ismer, azt hetente nézi újra. Csak a `quest` mező változik, AI-hívás nincs.
 */
export async function fillMissingQuest(limit = 3): Promise<number> {
  const rows = await q<{ id: string; idx: number; url: string; topic: string | null }>(`SELECT t.id, (i.ord - 1)::int AS idx, i.item->>'url' AS url, t.topic
      FROM mail_threads t CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(t.store_check->'items') = 'array' THEN t.store_check->'items' ELSE '[]'::jsonb END) WITH ORDINALITY AS i(item, ord)
     WHERE t.hidden_at IS NULL AND i.item->>'store' = 'Meta Quest' AND coalesce(jsonb_typeof(i.item->'quest'), 'null') = 'null'
       AND i.item->>'url' ~ 'experiences/([a-z0-9-]+/)?[0-9]{6,}'
       AND coalesce(i.item->>'questAt', '') < to_char((now() - interval '7 days') AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS')
     ORDER BY coalesce(i.item->>'questAt', ''), t.last_message_at DESC LIMIT $1`, [Math.max(1, Math.floor(limit))]);
  let n = 0;
  for (const r of rows) {
    const d = (await questData(r.topic ?? '', metaIdFromUrl(r.url))).data;
    // csak ha a tétel közben nem változott (új levélnél a teljes ellenőrzés újraírja)
    const done = await q(`UPDATE mail_threads SET store_check = jsonb_set(jsonb_set(store_check, ARRAY['items', $2::text, 'quest'], $3::jsonb), ARRAY['items', $2::text, 'questAt'], to_jsonb($4::text))
       WHERE id = $1 AND store_check->'items'->$2::int->>'url' = $5 RETURNING id`, [r.id, String(r.idx), JSON.stringify(d), new Date().toISOString(), r.url]);
    if (d && done.length) n++;
  }
  return n;
}

/** Visszajelzés: „Érdekel minket” / „Nem nekünk való” – ebből tanul a következő ajánlás. */
export async function storeFeedback(threadId: string, interested: boolean, userId: string): Promise<void> {
  const t = await q1<{ topic: string | null; subject: string; store_check: StoreCheck | null; project_id: string | null }>(`SELECT topic, subject, store_check, project_id FROM mail_threads WHERE id = $1`, [threadId]);
  if (!t?.store_check) return;
  const name = t.store_check.items.find((i) => i.steam)?.steam?.name || t.topic || t.subject;
  await q(`UPDATE mail_threads SET store_check = jsonb_set(store_check, '{feedback}', $2::jsonb) WHERE id = $1`, [threadId, JSON.stringify({ up: interested, by: userId, at: new Date().toISOString() })]);
  await recordDecision({ name, outcome: interested ? 'erdekel' : 'elutasit', source: 'visszajelzes', threadId, projectId: t.project_id });
  await audit({ userId, action: 'store_feedback', entityType: 'thread', entityId: threadId, details: { interested } });
}
