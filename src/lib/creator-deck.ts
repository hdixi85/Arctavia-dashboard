import { audit } from './audit';
import { q, q1 } from './db';
import { ConflictError } from './errors';
import { type FeaturedVideo, videoFromUrl, videoKey } from './featured';
import { isValidEmail } from './email';
import { CHANNEL_LABEL, FOLLOWER_WORD, type Channel } from './influencers/util';
import { okResult } from './outreach-requests';

/**
 * Talált creatorok húzással (Dani 2026-12-31: „a creatorok is úgy működjenek … jobbra balra húzogatom … undo … megnézhessem, miket dobtam el”).
 * Jobbra: ugyanaz, mint az „OK – felvesz és megkeres” (a Claude írja, 12 óra után magától mehet ki; minden levélszabály változatlan). Balra: eldobjuk – nem tiltólista.
 */
export type CreatorCard = { resultId: string; name: string; url: string; line: string; badges: string[]; why: string; videos: FeaturedVideo[]; links: { label: string; url: string }[]; hasEmail: boolean; gameId: string | null };
type Row = { id: string; channel: Channel; norm_key: string; name: string; url: string; followers: string | null; avg_views: number | null; language: string; score: number | null; topics: string; why: string;
  relevance: { title: string; url: string; date?: string }[]; contacts: { kind: string; value: string }[]; game_id: string | null; total: number };

/** Profilonként a legfrissebb találat; kimarad, aki már a Creatorok listában van, akiről már döntöttünk, és a demó-keresés. */
const OPEN = `SELECT DISTINCT ON (r.channel, r.norm_key) r.*, s.game_id FROM influencer_results r JOIN influencer_searches s ON s.id = r.search_id
  WHERE NOT s.demo AND r.url IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM influencer_results x WHERE x.channel = r.channel AND x.norm_key = r.norm_key AND x.creator_id IS NOT NULL)
    AND NOT EXISTS (SELECT 1 FROM creator_channels cc WHERE cc.url = r.url)
    AND NOT EXISTS (SELECT 1 FROM creator_choices c WHERE c.channel = r.channel AND c.norm_key = r.norm_key AND c.undone_at IS NULL)
  ORDER BY r.channel, r.norm_key, r.created_at DESC`;
const n = (x: number | string) => Number(x).toLocaleString('hu-HU');

const toCard = (r: Row): CreatorCard => {
  const videos = [...new Map((r.relevance ?? []).map((x) => videoFromUrl(x.url)).filter((v): v is FeaturedVideo => !!v).map((v) => [videoKey(v), v] as const)).values()].slice(0, 3);
  return { resultId: r.id, name: r.name, url: r.url, gameId: r.game_id, videos, why: r.topics || r.why || '',
    line: [CHANNEL_LABEL[r.channel] ?? r.channel, r.language, r.followers !== null ? `${n(r.followers)} ${FOLLOWER_WORD[r.channel] ?? 'követő'}` : 'követőszám nem ismert'].filter(Boolean).join(' · '),
    badges: [r.score !== null ? `${r.score} pont` : 'nincs pont', ...(r.avg_views !== null ? [`átlag ${n(r.avg_views)} nézés`] : [])],
    links: (r.relevance ?? []).filter((x) => /^https?:\/\//.test(x.url)).slice(0, 3).map((x) => ({ label: x.title, url: x.url })),
    hasEmail: (r.contacts ?? []).some((c) => c.kind === 'email' && isValidEmail(c.value)) };
};

export async function creatorDeckCount(): Promise<number> {
  return (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM (${OPEN}) x`))!.n;
}
export async function creatorDeck(limit = 40): Promise<{ cards: CreatorCard[]; total: number }> {
  // az e-mail-cím a profil bármelyik korábbi találatából jöhet (ugyanígy vesszük fel a listára is)
  const rows = await q<Row>(`SELECT x.*, count(*) OVER ()::int AS total, coalesce((SELECT jsonb_agg(e) FROM influencer_results o, jsonb_array_elements(o.contacts) e WHERE o.channel = x.channel AND o.norm_key = x.norm_key), '[]'::jsonb) AS contacts
    FROM (${OPEN.replace('r.*,', 'r.id, r.channel, r.norm_key, r.name, r.url, r.followers, r.avg_views, r.language, r.score, r.topics, r.why, r.relevance,')}) x ORDER BY x.score DESC NULLS LAST, x.followers DESC NULLS LAST, x.name LIMIT $1`, [limit]);
  return { cards: rows.map(toCard), total: rows[0]?.total ?? 0 };
}

export type DroppedCreator = { resultId: string; name: string; at: string; line: string; url: string | null };
export async function droppedCreators(limit = 100): Promise<DroppedCreator[]> {
  return (await q<{ result_id: string; name: string; at: string; channel: Channel; url: string | null }>(`SELECT c.result_id, c.name, c.created_at AS at, c.channel, r.url FROM creator_choices c JOIN influencer_results r ON r.id = c.result_id
    WHERE c.choice = 'nem' AND c.undone_at IS NULL ORDER BY c.created_at DESC LIMIT $1`, [limit])).map((r) => ({ resultId: r.result_id, name: r.name, at: r.at, url: r.url, line: CHANNEL_LABEL[r.channel] ?? r.channel }));
}

const live = (r: { channel: string; norm_key: string }) => q1<{ id: string; choice: string; game_id: string | null; creator_id: string | null; request_id: string | null; created_at: string }>(
  `SELECT * FROM creator_choices WHERE channel = $1 AND norm_key = $2 AND undone_at IS NULL`, [r.channel, r.norm_key]);
const resultOf = async (id: string) => {
  const r = await q1<{ id: string; channel: string; norm_key: string; name: string }>(`SELECT id, channel, norm_key, name FROM influencer_results WHERE id = $1`, [id]);
  if (!r) throw new ConflictError('NOT_FOUND', 'Nincs ilyen creator a találatok között.');
  return r;
};

/** Döntés. Az eldobottból „Mégis érdekel” is ide jön: a régi „nem” helyére lép. Visszaad egy mondatot, mi történt. */
export async function chooseCreator(resultId: string, choice: 'erdekel' | 'nem', gameId: string | null, userId: string): Promise<{ text: string }> {
  const r = await resultOf(resultId);
  if (choice === 'erdekel' && !gameId) throw new ConflictError('NO_GAME', 'Előbb válaszd ki, melyik játékhoz keressük meg.');
  const old = await live(r);
  if (old && (old.choice === choice || old.choice === 'erdekel')) throw new ConflictError('ALREADY', 'Erről a creatorról már döntöttél – frissítsd az oldalt.');
  if (old) await q(`UPDATE creator_choices SET undone_at = now() WHERE id = $1 AND undone_at IS NULL`, [old.id]);
  const row = await q1<{ id: string }>(`INSERT INTO creator_choices (channel, norm_key, result_id, name, choice, game_id, user_id) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING RETURNING id`,
    [r.channel, r.norm_key, r.id, r.name, choice, choice === 'erdekel' ? gameId : null, userId]);
  if (!row) throw new ConflictError('ALREADY', 'Erről a creatorról már döntöttél – frissítsd az oldalt.');
  if (choice === 'nem') { await audit({ userId, action: 'creator_dropped', entityType: 'influencer_result', entityId: r.id }); return { text: 'Eldobva – levél nem megy.' }; }
  try {
    const ok = await okResult(r.id, { gameId: gameId!, goal: 'bemutatkozas', brand: 'arctavia' }, userId);
    await q(`UPDATE creator_choices SET creator_id = $2, request_id = $3 WHERE id = $1`, [row.id, ok.creatorId, ok.requestId]);
    return { text: ok.skipped ? `Felvéve a Creatorok közé, de levél nem készül: ${ok.skipped}` : 'Érdekel – a Claude megírja a levelet.' };
  } catch (e) {   // nem sikerült: a döntés se maradjon meg, különben eltűnne a kártya levél nélkül
    await q(`DELETE FROM creator_choices WHERE id = $1`, [row.id]);
    if (old) await q(`UPDATE creator_choices SET undone_at = NULL WHERE id = $1`, [old.id]);
    throw e;
  }
}

/** Visszavonás: a még ki nem ment levél is leáll, és a csak emiatt felvett creator lekerül a listáról. Már küldés alatt lévő / kiment levélnél nem lehet. */
export async function undoCreator(resultId: string, userId: string): Promise<void> {
  const r = await resultOf(resultId), c = await live(r);
  if (!c) throw new ConflictError('NOTHING', 'Nincs mit visszavonni.');
  if (c.request_id) {
    // vagy a kérést vesszük vissza (a Claude még nem írta meg), vagy a kész levelet – mindkettő feltételes, hogy a küldéssel ne ütközhessen
    const req = await q(`UPDATE outreach_requests SET status = 'kihagyva', note = 'Visszavonva.', done_at = now() WHERE id = $1 AND status = 'chatre_var' RETURNING id`, [c.request_id]);
    if (!req.length) {
      const st = await q1<{ status: string; draft_id: string | null; d: string | null }>(`SELECT o.status, o.draft_id, d.status AS d FROM outreach_requests o LEFT JOIN outreach_drafts d ON d.id = o.draft_id WHERE o.id = $1`, [c.request_id]);
      if (st?.status === 'kesz' && !st.draft_id) throw new ConflictError('BUSY', 'A levél épp most készül el – próbáld újra egy perc múlva.');
      if (st?.draft_id && st.d !== 'elvetve') {
        const d = await q(`UPDATE outreach_drafts SET status = 'elvetve', auto_send_at = NULL, queued_at = NULL, updated_at = now() WHERE id = $1 AND status IN ('piszkozat', 'jovahagyva', 'kezi_atvetel', 'sorban', 'sikertelen') RETURNING id`, [st.draft_id]);
        if (!d.length) throw new ConflictError('TOO_LATE', 'Már nem vonható vissza: a levél kiment, vagy épp megy ki.');
      }
    }
  }
  const done = await q(`UPDATE creator_choices SET undone_at = now() WHERE id = $1 AND undone_at IS NULL RETURNING id`, [c.id]);
  if (!done.length) throw new ConflictError('NOTHING', 'Ezt közben már visszavonták.');
  if (c.creator_id) {
    await q(`UPDATE influencer_results SET creator_id = NULL WHERE channel = $1 AND norm_key = $2 AND creator_id = $3`, [r.channel, r.norm_key, c.creator_id]);
    // csak amit ez a húzás hozott létre, és azóta semmi más nem kötődik hozzá
    await q(`DELETE FROM creators k WHERE k.id = $1 AND k.created_at >= $2 AND NOT k.blocked AND k.notes = ''
      AND NOT EXISTS (SELECT 1 FROM outreach_drafts d WHERE d.creator_id = k.id AND d.status <> 'elvetve') AND NOT EXISTS (SELECT 1 FROM outreach_requests o WHERE o.creator_id = k.id AND o.status = 'chatre_var')
      AND NOT EXISTS (SELECT 1 FROM creator_deals x WHERE x.creator_id = k.id) AND (SELECT count(*) FROM creator_channels h WHERE h.creator_id = k.id) <= 1`, [c.creator_id, c.created_at]);
  }
  await audit({ userId, action: 'creator_choice_undone', entityType: 'influencer_result', entityId: r.id, details: { choice: c.choice } });
}
