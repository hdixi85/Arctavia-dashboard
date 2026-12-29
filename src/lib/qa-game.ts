import { q } from './db';
import { type FeaturedVideo, storeTrailer, videoFromUrl, videoKey } from './featured';
import type { GameTrailer } from './game-cards';
import { gameTags } from './qa-filter-data';
import { withVimeo } from './vimeo';

/**
 * Amit a tesztelő a játékról lát – a Slack-főüzenetben és az appban ugyanabból az adatból (Dani 2026-12-23: „hasonló arculat jelenjen meg” mindenkinél).
 *  - Leírás és kép: csak a játék SAJÁT bolti oldaláról (egyező bolti azonosító) – a levélben említett másik játéké nem.
 *  - Videó: a bolti trailer; ha nincs, a fejlesztő levelében kapott YouTube- / Vimeo-link (Dani 2026-12-23: „igen”). A levelezésből más nem kerül ide.
 */
export type TesterGame = { name: string; genre: string; description: string | null; image: string | null; videos: FeaturedVideo[]; mainStore: null;
  /** megnyitható link a Slackhez */ videoUrl: string | null; videoFrom: 'bolt' | 'fejleszto' | null;
  /** mire készült a játék, pl. „Quest + PC VR” (Dani 2026-12-29); null = nem tudjuk */ madeFor: string | null };

type Row = { id: string; name: string; genre: string; trailer: GameTrailer | null; description: string | null; image: string | null; links: string[] | null };

const https = (u: string | null | undefined) => (u && /^https:\/\/[^\s<>|"]+$/.test(u) ? u : null);

export async function testerGames(gameIds: string[]): Promise<Map<string, TesterGame>> {
  const out = new Map<string, TesterGame>();
  if (!gameIds.length) return out;
  const rows = await q<Row>(`SELECT g.id, g.name, g.genre, g.trailer, s.description, s.image,
      (SELECT array_agg(x.url ORDER BY x.at) FROM (
        SELECT l.url, l.created_at AS at FROM game_links l WHERE l.game_id = g.id AND l.kind = 'trailer'
        UNION ALL SELECT e->>'url', t.last_message_at FROM mail_threads t, jsonb_array_elements(CASE WHEN jsonb_typeof(t.links) = 'array' THEN t.links ELSE '[]'::jsonb END) e
          WHERE t.game_id = g.id AND t.hidden_at IS NULL AND NOT t.internal) x) AS links
    FROM games g LEFT JOIN LATERAL (
      SELECT nullif(it->'steam'->>'shortDescription', '') AS description, coalesce(it->'steam'->>'screenshot', it->'steam'->>'headerImage') AS image
        FROM (SELECT g.store_check AS sc UNION ALL SELECT mt.store_check FROM mail_threads mt WHERE mt.game_id = g.id AND mt.hidden_at IS NULL) src,
          jsonb_array_elements(CASE WHEN jsonb_typeof(src.sc->'items') = 'array' THEN src.sc->'items' ELSE '[]'::jsonb END) it
       WHERE EXISTS (SELECT 1 FROM game_links l WHERE l.game_id = g.id AND l.kind = 'steam' AND l.external_id = it->'steam'->>'appId')
       ORDER BY (coalesce(it->'steam'->>'shortDescription', '') <> '') DESC, it->'steam'->>'fetchedAt' DESC NULLS LAST LIMIT 1) s ON true
   WHERE g.id = ANY($1::uuid[])`, [gameIds]);
  const tags = await gameTags(gameIds);
  for (const r of rows) {
    const plat = tags.get(r.id);
    const own = storeTrailer(r.trailer);
    const mailed = (r.links ?? []).flatMap((u) => { const v = https(u) ? videoFromUrl(u) : null; return v ? [{ u, v }] : []; });
    const videos = [...new Map([...(own ? [own] : []), ...mailed.map((m) => m.v)].map((v) => [videoKey(v), v] as const)).values()].slice(0, 5);
    // a Steam-trailer sokszor csak folyam (HLS), amit böngészőben megnyitni nem lehet → ilyenkor a bolti oldal linkje
    const store = own ? https(r.trailer?.mp4) ?? https(r.trailer?.webm) ?? https(r.trailer?.page) : null;
    out.set(r.id, { name: r.name, genre: r.genre, description: r.description ? unescapeHtml(r.description) : null, image: https(r.image) ?? https(r.trailer?.poster), videos, mainStore: null,
      videoUrl: store ?? mailed[0]?.u ?? null, videoFrom: store ? 'bolt' : mailed.length ? 'fejleszto' : null,
      madeFor: plat && (!plat.plats.includes('egyeb') || !/nem ismert/.test(plat.platLabel)) ? plat.platLabel : null });
  }
  const ids = [...out.keys()], full = await withVimeo([...out.values()]);
  return new Map(ids.map((id, i) => [id, full[i]] as const));
}

/** A bolti leírásban lévő HTML-jelölések visszaalakítása sima szöveggé. */
const unescapeHtml = (s: string) => s.replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
