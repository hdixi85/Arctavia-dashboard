import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { audit } from './audit';
import { addPost, ContentError, parsePostUrl } from './content';
import { q, q1, tx } from './db';
import { ConflictError } from './errors';
import { AUTO_ITEM, assetsOf, CHANNEL_LABEL, CHANNEL_RULES, CHANNELS, type Channel, claimProblems, composePost, confirmedTexts, type EventRow, eventsOf, type ItemRow, mustProfile, notify, type Problem, type Profile, storeTexts, trackedLink } from './marketing-plan';
import { incompleteParts } from './placeholders';
import { headFile, r2Ready, R2Error } from './r2';
import { decrypt, encrypt } from './secrets';
import { publishStopped } from './stops';
import { budapestDay } from './time';
import { budapestParts, fromBudapest } from './tz';
import { ytConnected, YtError, ytToken } from './youtube-account';
import { type StepResult, uploadVideo, videoState } from './youtube-upload';

/**
 * Videó kitétele (Dani 2026-12-29: „csak az általam jóváhagyott videó mehessen ki”).
 *  - YouTube-ra az app tölti fel (gombra, az elfogadott heti csomag szerint, vagy automatikus módban) – MINDEN módban csak ember (admin vagy a játék felelős marketingese) által jóváhagyott, változatlan fájlt. Kitenni gombbal csak admin tud.
 *  - A többi helyen ember teszi ki: az app adja a fájlt, a szöveget és az egyedi linket, ő visszaírja a poszt linkjét.
 *  - Kitétel előtt közvetlenül mindent újra ellenőriz (jóváhagyás, jog, embargó, lejárt akció, napi határ, vészleállítás). Ha bizonytalan, hogy kint van-e, soha nem próbálja újra magától.
 */
type Who = { id: string; role: string };
export type PubStatus = 'varakozik' | 'feltoltes' | 'kesz' | 'hiba' | 'ellenorizni' | 'visszavonva';
export type PubRow = { id: string; video_id: string; game_id: string; channel: Channel; source: 'gomb' | 'csomag' | 'auto' | 'kezi'; item_id: string | null; code: string; title: string; body: string; link: string; meta_link: string; privacy: 'public' | 'unlisted'; etag: string;
  scheduled_at: string; status: PubStatus; error: string; session_enc: string; sent_bytes: string; last_sent: boolean; attempts: number; lease_until: string | null; post_id: string | null; external_id: string | null; url: string; note: string; why_status: 'nincs' | 'claude_irja' | 'kesz' | 'hiba';
  why: { why: string; lesson: string; sure: 'eros' | 'gyenge' } | null; approved_by: string | null; approved_at: string | null; created_at: string; started_at: string | null; finished_at: string | null; checked_at: string | null };
type Vid = { id: string; game_id: string; title: string; channel: Channel; human: 'igen' | 'nem' | null; human_at: string | null; archived_at: string | null; asset_id: string | null; file_id: string | null; key: string | null; size: string | null; etag: string | null; content_type: string | null; f_status: string | null; result: { title: string; caption: string } | null };
const V_SQL = `SELECT v.id, v.game_id, v.title, v.channel, v.human, v.human_at, v.archived_at, v.asset_id, v.file_id, v.result, f.key, f.size, f.etag, f.content_type, f.status AS f_status FROM marketing_videos v LEFT JOIN media_files f ON f.id = v.file_id`;
const mustAdmin = (u: Who) => { if (u.role !== 'admin') throw new ConflictError('FORBIDDEN', 'Videót kitenni csak admin tud.'); };
export const newCode = () => `v${randomBytes(5).toString('hex')}`;

// ---------------------------------------------------------------------------------------------
// Beállítás: napi felső határ
// ---------------------------------------------------------------------------------------------
export const DEFAULT_DAILY = 3, MAX_DAILY = 10;
export async function dailyMax(): Promise<number> {
  const r = await q1<{ value: { dailyMax?: number } }>(`SELECT value FROM app_settings WHERE key = 'video.publish'`);
  return r?.value?.dailyMax ?? DEFAULT_DAILY;
}
export async function setDailyMax(n: number, user: Who): Promise<void> {
  mustAdmin(user);
  await q(`INSERT INTO app_settings (key, value, updated_by, updated_at) VALUES ('video.publish', $1, $2, now()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`, [JSON.stringify({ dailyMax: n }), user.id]);
  await audit({ userId: user.id, action: 'video_daily_max', entityType: 'settings', entityId: 'video.publish', details: { n } });
}
const doneToday = async (now: Date) => (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM video_publications WHERE channel = 'youtube' AND source <> 'kezi' AND status IN ('feltoltes', 'ellenorizni', 'kesz') AND (started_at AT TIME ZONE 'Europe/Budapest')::date = $1::date`, [budapestDay(now)]))!.n;

export const ModeInput = z.object({ mode: z.enum(['gomb', 'terv', 'auto']), hour: z.number().int().min(0).max(23) });
export async function setVideoMode(gameId: string, i: z.infer<typeof ModeInput>, user: Who): Promise<void> {
  mustAdmin(user);
  const p = await mustProfile(gameId);
  if (i.mode !== 'gomb' && p.status !== 'aktiv') throw new ConflictError('INVALID', 'Előbb aktiváld a játék marketingprofilját.');
  // az időbélyeg csak módváltáskor változik: csak az ezután jóváhagyott videó mehet ki magától
  await q(`UPDATE marketing_profiles SET video_mode_at = CASE WHEN video_mode = $2 THEN video_mode_at ELSE now() END, video_mode_by = CASE WHEN video_mode = $2 THEN video_mode_by ELSE $4 END, video_mode = $2, video_hour = $3, updated_at = now() WHERE game_id = $1`, [gameId, i.mode, i.hour, user.id]);
  await audit({ userId: user.id, action: 'video_mode', entityType: 'game', entityId: gameId, details: { from: p.video_mode, to: i.mode, hour: i.hour } });
}

// ---------------------------------------------------------------------------------------------
// Ellenőrzés
// ---------------------------------------------------------------------------------------------
/** A bolti link a poszt egyedi jelével (Steam UTM). */
export function codedLink(storeUrl: string | null | undefined, channel: Channel, code: string): string {
  if (!storeUrl) return '';
  const l = trackedLink(storeUrl, channel, 'video');
  if (!l || !l.startsWith('https://store.steampowered.com/')) return l;
  const u = new URL(l); u.searchParams.set('utm_content', code);
  return u.toString();
}
/** A heti csomag linkje megtartja a hét jelölését, csak a poszt egyedi jele kerül hozzá. */
const withCode = (link: string, code: string) => { if (!link.startsWith('https://store.steampowered.com/')) return link; const u = new URL(link); u.searchParams.set('utm_content', code); return u.toString(); };
export const META_LINK = /^https:\/\/vr\.meta\.me\/s\/[\w-]+\/?$/;
/** A platformra kerülő teljes szöveg. */
export const fullText = (p: Pick<PubRow, 'channel' | 'body' | 'link' | 'meta_link'>) => [p.body.trim(), ...(CHANNEL_RULES[p.channel].clickable ? [p.link, p.meta_link] : [])].filter(Boolean).join('\n\n');

/** Miért nem mehet ki most ez a videó ezzel a szöveggel (üres: mehet). */
export function publishProblems(v: Pick<Vid, 'human' | 'archived_at' | 'f_status'>, p: Pick<PubRow, 'channel' | 'title' | 'body' | 'link' | 'meta_link'>, profile: Profile, events: EventRow[], at: Date, assetOk: boolean): Problem[] {
  const out: Problem[] = [], add = (code: Problem['code'], text: string) => { out.push({ code, text }); };
  const r = CHANNEL_RULES[p.channel], all = `${p.title}\n${p.body}`, day = budapestDay(at);
  if (v.archived_at || v.human !== 'igen') add('jog', 'a videót még senki nem hagyta jóvá');
  if (v.f_status !== 'kesz') add('anyag', 'a videófájl nincs a videótárban');
  if (!assetOk) add('jog', 'a videó felhasználási joga nincs jóváhagyva');
  if (profile.status !== 'aktiv') add('profil', 'a játék marketingprofilja nem aktív');
  if (!profile.rights_ok) add('jog', 'a játék publikálási joga nincs rögzítve');
  if (profile.embargo_until && at < new Date(profile.embargo_until)) add('embargo', 'az embargó még nem járt le');
  if (r.titleMax !== null && !p.title.trim()) add('szoveg', 'hiányzik a cím');
  if (r.titleMax !== null && p.title.trim().length > r.titleMax) add('szoveg', `túl hosszú cím (legfeljebb ${r.titleMax} karakter)`);
  if (!p.body.trim()) add('szoveg', 'nincs szöveg');
  if (fullText(p).length > r.max) add('szoveg', `túl hosszú szöveg (legfeljebb ${r.max} karakter)`);
  if (p.channel === 'youtube' && /[<>]/.test(all)) add('szoveg', 'a YouTube-címben és -szövegben nem lehet < vagy > jel');
  if (incompleteParts(all).length) add('szoveg', 'kitöltendő rész van benne');
  if (/https?:\/\//i.test(all)) add('szoveg', 'linket ne írj a szövegbe, a bolti linket az app teszi bele');
  // a lejárt akció szövege és dátuma már nem számít megerősített állításnak
  out.push(...claimProblems(all, { confirmed: confirmedTexts(profile, events.filter((e) => e.kind !== 'akcio' || (e.ends_on ?? e.starts_on) >= day)), store: storeTexts(profile), avoidTerms: profile.avoid_terms }));
  return out;
}
async function check(v: Vid, p: Pick<PubRow, 'channel' | 'title' | 'body' | 'link' | 'meta_link'>, at: Date): Promise<Problem[]> {
  const [profile, events, assets] = [await mustProfile(v.game_id), await eventsOf(v.game_id), await assetsOf(v.game_id)];
  return publishProblems(v, p, profile, events, at, assets.some((a) => a.video_id === v.id && a.rights_ok && !a.archived_at));
}
const textOf = (p: Problem[]) => [...new Set(p.map((x) => x.text))].join(', ');

// ---------------------------------------------------------------------------------------------
// Sorba állítás, visszavonás, kézi kitétel
// ---------------------------------------------------------------------------------------------
export const QueueInput = z.object({ channel: z.enum(CHANNELS), title: z.string().trim().max(300).default(''), body: z.string().trim().max(5000), privacy: z.enum(['public', 'unlisted']).default('public'), at: z.string().datetime({ offset: true }).nullable().default(null),
  metaLink: z.string().trim().max(200).default('') });
/** YouTube: sorba áll, az app tölti fel. Más hely: az app elkészíti a szöveget és az egyedi linket, ember teszi ki. */
export async function queueVideo(videoId: string, i: z.infer<typeof QueueInput>, user: Who, now = new Date()): Promise<string> {
  mustAdmin(user);
  const v = await q1<Vid>(`${V_SQL} WHERE v.id = $1`, [videoId]);
  if (!v || v.archived_at) throw new ConflictError('NOT_FOUND', 'Nincs ilyen videó.');
  if (i.metaLink && !META_LINK.test(i.metaLink)) throw new ConflictError('INVALID', 'A Meta rövid linkje így néz ki: https://vr.meta.me/s/…');
  const at = i.at ? new Date(i.at) : now, manual = i.channel !== 'youtube';
  if (at.getTime() < now.getTime() - 5 * 60_000) throw new ConflictError('INVALID', 'Az időpont már elmúlt.');
  if (at.getTime() > now.getTime() + 60 * 86_400_000) throw new ConflictError('INVALID', 'Legfeljebb 60 nappal előre időzíthető.');
  if (!manual && !(await ytConnected())) throw new ConflictError('NO_YOUTUBE', 'Előbb kösd össze a YouTube-csatornát (Beállítások → Marketing).');
  const code = newCode(), profile = await mustProfile(v.game_id);
  const row = { channel: i.channel, title: i.title, body: i.body, link: codedLink(profile.store_facts?.url, i.channel, code), meta_link: i.metaLink };
  const bad = await check(v, row, at);
  if (bad.length) throw new ConflictError('PROBLEMS', `Így nem mehet ki: ${textOf(bad)}.`);
  // ugyanaz a fájl (más sorként feltöltve sem) nem mehet ki kétszer ugyanoda
  const twin = await q1<{ title: string }>(`SELECT v.title FROM video_publications p JOIN marketing_videos v ON v.id = p.video_id WHERE p.channel = $1 AND p.status <> 'visszavonva' AND p.video_id <> $2 AND p.game_id = $3 AND p.etag <> '' AND p.etag = $4`, [i.channel, videoId, v.game_id, v.etag ?? '']);
  if (twin) throw new ConflictError('EXISTS', `Ugyanez a videófájl már szerepel itt: ${CHANNEL_LABEL[i.channel]} („${twin.title}”).`);
  const r = await q1<{ id: string }>(`INSERT INTO video_publications (video_id, game_id, channel, source, code, title, body, link, meta_link, privacy, etag, scheduled_at, approved_by, approved_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, now())
      ON CONFLICT (video_id, channel) WHERE status <> 'visszavonva' DO NOTHING RETURNING id`, [v.id, v.game_id, i.channel, manual ? 'kezi' : 'gomb', code, i.title, i.body, row.link, i.metaLink, i.privacy, v.etag ?? '', at, user.id]);
  if (!r) throw new ConflictError('EXISTS', `Ez a videó a(z) ${CHANNEL_LABEL[i.channel]} helyen már szerepel.`);
  await audit({ userId: user.id, action: 'video_publish_queued', entityType: 'video_publication', entityId: r.id, details: { videoId, channel: i.channel, at: at.toISOString(), privacy: i.privacy } });
  return r.id;
}

export const PubAction = z.discriminatedUnion('action', [
  z.object({ action: z.literal('cancel') }),
  z.object({ action: z.literal('retry'), notThere: z.boolean().default(false) }),
  z.object({ action: z.literal('posted'), url: z.string().trim().min(8).max(600) }),
  z.object({ action: z.literal('metaLink'), metaLink: z.string().trim().max(200) }),
]);
export async function pubAction(id: string, a: z.infer<typeof PubAction>, user: Who, now = new Date()): Promise<void> {
  mustAdmin(user);
  await tx(async (c) => {
    const p = (await c.query<PubRow>(`SELECT * FROM video_publications WHERE id = $1 FOR UPDATE`, [id])).rows[0];
    if (!p) throw new ConflictError('NOT_FOUND', 'Nincs ilyen kitétel.');
    if (a.action === 'cancel') {
      if (p.status !== 'varakozik' && p.status !== 'hiba') throw new ConflictError('STATE', 'Ez már nem vonható vissza.');
      await c.query(`UPDATE video_publications SET status = 'visszavonva', finished_at = now() WHERE id = $1`, [id]);
    } else if (a.action === 'retry') {
      if (p.status === 'ellenorizni' && !a.notThere) throw new ConflictError('CHECK', 'Előbb nézd meg a YouTube Stúdióban, hogy tényleg nincs-e kint.');
      if (p.status !== 'hiba' && p.status !== 'ellenorizni') throw new ConflictError('STATE', 'Ezt most nem kell újrapróbálni.');
      await c.query(`UPDATE video_publications SET status = 'varakozik', error = '', session_enc = '', sent_bytes = 0, last_sent = false, attempts = 0, lease_until = NULL, scheduled_at = greatest(scheduled_at, $2) WHERE id = $1`, [id, now]);
    } else if (a.action === 'metaLink') {
      if (a.metaLink && !META_LINK.test(a.metaLink)) throw new ConflictError('INVALID', 'A Meta rövid linkje így néz ki: https://vr.meta.me/s/…');
      await c.query(`UPDATE video_publications SET meta_link = $2 WHERE id = $1`, [id, a.metaLink]);
    } else {
      if (!((p.source === 'kezi' && p.status === 'varakozik') || p.status === 'ellenorizni')) throw new ConflictError('STATE', 'Ehhez most nem kell link.');
      const u = parsePostUrl(a.url);
      if ('error' in u) throw new ConflictError('INVALID', u.error);
      if (u.platform !== p.channel || !u.externalId) throw new ConflictError('INVALID', `A kitett poszt saját ${CHANNEL_LABEL[p.channel]}-linkjét másold be.`);
      await c.query(`UPDATE video_publications SET status = 'kesz', external_id = $2, url = $4, error = '', session_enc = '', started_at = coalesce(started_at, $3), finished_at = $3 WHERE id = $1`, [id, u.externalId, now, u.url]);
    }
    await audit({ userId: user.id, action: `video_publish_${a.action}`, entityType: 'video_publication', entityId: id, details: { channel: p.channel, from: p.status } }, c);
  });
  if (a.action === 'posted') await linkDone(now);
}

// ---------------------------------------------------------------------------------------------
// Háttérfolyamat
// ---------------------------------------------------------------------------------------------
/** A kitett videó a Tartalmak naplójába kerül (innen jönnek a számok), a fájl 90 nap múlva törlődik, a csomag tétele „Kitéve” lesz. Külön lépés: hibája a kitételt nem érinti. */
async function linkDone(now: Date): Promise<number> {
  const rows = await q<PubRow>(`SELECT * FROM video_publications WHERE status = 'kesz' AND post_id IS NULL AND external_id IS NOT NULL ORDER BY finished_at LIMIT 10`);
  let n = 0;
  for (const p of rows) {
    const old = await q1<{ id: string; game_id: string | null }>(`SELECT id, game_id FROM content_posts WHERE platform = $1 AND external_id = $2 AND deleted_at IS NULL`, [p.channel, p.external_id]);
    let post = old?.id ?? null;
    if (old) await q(`UPDATE content_posts SET game_id = coalesce(game_id, $2) WHERE id = $1`, [old.id, p.game_id]);
    else {
      try { post = (await addPost({ url: p.url, gameId: p.game_id, publishedAt: new Date(p.finished_at ?? now).toISOString(), title: p.title || null }, p.approved_by)).id; }
      catch (e) { if (!(e instanceof ContentError)) throw e; console.error('videó a Tartalmakba:', e.message); continue; }
    }
    await q(`UPDATE video_publications SET post_id = $2 WHERE id = $1`, [p.id, post]);
    await q(`UPDATE media_files SET delete_after = $2::timestamptz + interval '90 days' WHERE id = (SELECT file_id FROM marketing_videos WHERE id = $1) AND status = 'kesz'`, [p.video_id, p.finished_at ?? now]);
    if (p.item_id) await q(`UPDATE marketing_items SET status = 'kiteve', post_id = $2, posted_at = $3, updated_at = now() WHERE id = $1 AND status IN ('jovahagyva', 'elmaradt')`, [p.item_id, post, p.finished_at ?? now]);
    n++;
  }
  return n;
}

async function fail(p: PubRow, error: string, unsure = false): Promise<void> {
  const r = await q(`UPDATE video_publications SET status = $2, error = $3, lease_until = NULL, session_enc = CASE WHEN $2 = 'hiba' THEN '' ELSE session_enc END, finished_at = now() WHERE id = $1 AND status IN ('varakozik', 'feltoltes') RETURNING id`, [p.id, unsure ? 'ellenorizni' : 'hiba', error]);
  if (!r.length) return;
  const g = (await mustProfile(p.game_id)).game_name;
  await notify(null, unsure ? '🎬 Nézd meg, kint van-e a videó' : '🎬 Egy videó nem ment ki', `${g} – ${p.title}: ${error}`, `/marketing/${p.game_id}?n=videok`);
}

/** Az elfogadott heti csomag esedékes YouTube-tételei (csak ahol az admin bekapcsolta). */
async function planDue(now: Date): Promise<number> {
  const due = await q<ItemRow & { game_id: string; video_id: string; etag: string; approved_by: string | null }>(`SELECT i.*, k.game_id, av2.id AS video_id, f.etag, aa2.approved_by FROM marketing_items i JOIN marketing_packages k ON k.id = i.package_id JOIN marketing_assets az2 ON az2.id = i.asset_id JOIN marketing_videos av2 ON av2.id = az2.video_id
      JOIN media_files f ON f.id = av2.file_id JOIN marketing_approvals aa2 ON aa2.id = i.approval_id
      WHERE i.status = 'jovahagyva' AND i.scheduled_at <= $1 AND i.scheduled_at > $1::timestamptz - interval '48 hours' AND ${AUTO_ITEM} AND NOT EXISTS (SELECT 1 FROM video_publications x WHERE x.item_id = i.id AND x.status <> 'visszavonva') ORDER BY i.scheduled_at LIMIT 5`, [now]);
  let n = 0;
  for (const i of due) {
    const code = newCode();
    // a szöveg a jóváhagyott tétel; a link nem kerül bele kétszer, csak a poszt egyedi jele
    const body = composePost({ ...i, link: '' }), link = withCode(i.link, code);
    n += (await q(`INSERT INTO video_publications (video_id, game_id, channel, source, item_id, code, title, body, link, etag, scheduled_at, approved_by, approved_at) VALUES ($1, $2, 'youtube', 'csomag', $3, $4, $5, $6, $7, $8, $9, $10, now()) ON CONFLICT DO NOTHING RETURNING id`,
      [i.video_id, i.game_id, i.id, code, i.title, body, link, i.etag, i.scheduled_at, i.approved_by])).length;
  }
  return n;
}
/** Automatikus mód: játékonként naponta legfeljebb egy, a bekapcsolás UTÁN jóváhagyott YouTube-videó, a beállított órában, a Claude címével és szövegével. */
async function autoDue(now: Date): Promise<number> {
  const h = budapestParts(now).h, day = budapestDay(now);
  const games = await q<{ game_id: string }>(`SELECT p.game_id FROM marketing_profiles p JOIN games g ON g.id = p.game_id AND g.deleted_at IS NULL WHERE p.video_mode = 'auto' AND p.status = 'aktiv' AND $1 BETWEEN p.video_hour AND p.video_hour + 2
      AND NOT EXISTS (SELECT 1 FROM video_publications x WHERE x.game_id = p.game_id AND x.channel = 'youtube' AND x.status <> 'visszavonva' AND (x.scheduled_at AT TIME ZONE 'Europe/Budapest')::date = $2::date)`, [h, day]);
  let n = 0;
  for (const g of games) {
    const v = await q1<Vid>(`${V_SQL} JOIN marketing_profiles p ON p.game_id = v.game_id WHERE v.game_id = $1 AND v.kind = 'uj' AND v.channel = 'youtube' AND v.human = 'igen' AND v.human_at >= p.video_mode_at AND v.archived_at IS NULL AND f.status = 'kesz'
        AND NOT EXISTS (SELECT 1 FROM video_publications x WHERE x.video_id = v.id AND x.channel = 'youtube') AND NOT EXISTS (SELECT 1 FROM marketing_items i WHERE i.asset_id = v.asset_id AND i.status IN ('tervezet', 'javitasra', 'jovahagyva', 'kiteve')) ORDER BY v.human_at LIMIT 1`, [g.game_id]);
    if (!v) continue;
    const code = newCode(), profile = await mustProfile(v.game_id), title = (v.result?.title || v.title).trim(), body = (v.result?.caption ?? '').trim();
    n += (await q(`INSERT INTO video_publications (video_id, game_id, channel, source, code, title, body, link, etag, scheduled_at, approved_by, approved_at) SELECT $1, $2, 'youtube', 'auto', $3, $4, $5, $6, $7, $8, human_by, human_at FROM marketing_videos WHERE id = $1 ON CONFLICT DO NOTHING RETURNING id`,
      [v.id, v.game_id, code, title, body, codedLink(profile.store_facts?.url, 'youtube', code), v.etag, now])).length;
  }
  return n;
}

const LEASE_MS = 6 * 60_000, RUN_MS = 4 * 60_000, MAX_FAILS = 12;
const wait = (p: PubRow, text: string) => q(`UPDATE video_publications SET error = $2, lease_until = NULL WHERE id = $1 AND status IN ('varakozik', 'feltoltes')`, [p.id, text]);
/** Egy esedékes YouTube-feltöltés egy köre (nagy videónál több körben, félbeszakadás után onnan folytatva). */
async function uploadOne(now: Date): Promise<StepResult['kind'] | 'nincs' | 'var'> {
  if (!r2Ready() || await publishStopped()) return 'nincs';
  const p = (await q<PubRow>(`UPDATE video_publications SET lease_until = $1::timestamptz + make_interval(secs => $2) WHERE id = (SELECT id FROM video_publications WHERE channel = 'youtube' AND source <> 'kezi' AND (status = 'feltoltes' OR (status = 'varakozik' AND scheduled_at <= $1))
      AND (lease_until IS NULL OR lease_until < $1) ORDER BY status = 'feltoltes' DESC, scheduled_at LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING *`, [now, LEASE_MS / 1000]))[0];
  if (!p) return 'nincs';
  const v = (await q1<Vid>(`${V_SQL} WHERE v.id = $1`, [p.video_id]))!;
  if (p.status === 'varakozik' && new Date(p.scheduled_at).getTime() < now.getTime() - 48 * 3600_000) { await fail(p, 'Két napig nem tudott kimenni, ezért már nem küldöm ki magától. Ha még aktuális, indítsd újra.'); return 'hiba'; }
  // az utolsó darab elküldése után már kint lehet: ilyenkor csak az állapotát kérdezzük meg, nem ellenőrzünk újra
  if (!p.last_sent) {
    const bad = await check(v, p, now);
    if (bad.length) { await fail(p, `Közben gond lett: ${textOf(bad)}.`); return 'hiba'; }
    const cap = p.status === 'varakozik' ? await dailyMax() : null;
    if (cap !== null && await doneToday(now) >= cap) {
      // holnap reggel újra megnézzük; a várakozás oka látszik
      const t = budapestParts(now);
      await q(`UPDATE video_publications SET error = $3, lease_until = NULL, scheduled_at = $2 WHERE id = $1`, [p.id, new Date(fromBudapest(t.y, t.mo, t.d, 9, 0).getTime() + 86_400_000), cap === 0 ? 'A napi határ 0, ezért most semmi nem megy ki.' : 'Mára megvan a napi határ, holnap megy ki.']);
      return 'var';
    }
  }
  try {
    const token = await ytToken();
    if (!p.last_sent) {
      const h = await headFile(v.key!);
      if (!h || h.etag !== p.etag || h.size !== Number(v.size)) { await fail(p, 'A fájl nem ugyanaz, mint amit jóváhagytál. Töltsd fel újra.'); return 'hiba'; }
    }
    if (p.status === 'varakozik') {
      if (!(await q(`UPDATE video_publications SET status = 'feltoltes', error = '', started_at = coalesce(started_at, $2) WHERE id = $1 AND status = 'varakozik' RETURNING id`, [p.id, now])).length) return 'var';
    }
    const until = Date.now() + RUN_MS;
    const r = await uploadVideo({
      token, key: v.key!, size: Number(v.size), type: v.content_type!, title: p.title, description: fullText(p), privacy: p.privacy,
      session: p.session_enc ? decrypt(p.session_enc, 'youtube-upload') : null, lastSent: p.last_sent,
      // a feltöltés címét MÉG az első bájt előtt elmentjük: félbeszakadás után ugyanazt folytatjuk, nem kezdünk másikat
      onSession: async (url) => { await q(`UPDATE video_publications SET session_enc = $2 WHERE id = $1`, [p.id, encrypt(url, 'youtube-upload')]); },
      onSent: async (bytes) => { await q(`UPDATE video_publications SET sent_bytes = $2, attempts = 0, lease_until = now() + make_interval(secs => $3) WHERE id = $1`, [p.id, bytes, LEASE_MS / 1000]); },
      /** minden darab előtt: nem vonták-e vissza, nincs-e vészleállítás; az utolsó előtt megjelöljük, hogy innentől kint lehet */
      before: async (last) => {
        if (Date.now() > until || await publishStopped()) return false;
        return (await q(`UPDATE video_publications SET last_sent = last_sent OR $2 WHERE id = $1 AND status = 'feltoltes' AND EXISTS (SELECT 1 FROM marketing_videos v WHERE v.id = video_id AND v.human = 'igen' AND v.archived_at IS NULL) RETURNING id`, [p.id, last])).length > 0;
      },
    });
    if (r.kind === 'kesz') {
      const note = r.privacy && r.privacy !== p.privacy ? 'A YouTube privátként tette ki, ezért még nem látszik. Nézd meg a YouTube Stúdióban, miért.' : '';
      await q(`UPDATE video_publications SET status = 'kesz', external_id = $2, url = 'https://www.youtube.com/watch?v=' || $2, note = $3, error = '', session_enc = '', sent_bytes = $4, lease_until = NULL, finished_at = now() WHERE id = $1`, [p.id, r.id, note, Number(v.size)]);
      await audit({ userId: p.approved_by, action: 'video_published', entityType: 'video_publication', entityId: p.id, details: { channel: 'youtube', videoId: r.id, source: p.source, privacy: r.privacy } });
      await notify(null, note ? '🎬 Feltöltve, de még nem látszik' : '🎬 Kiment a videó a YouTube-ra', `${(await mustProfile(p.game_id)).game_name} – ${p.title}${note ? `: ${note}` : ''}`, `/marketing/${p.game_id}?n=videok`);
    } else if (r.kind === 'szunet') await q(`UPDATE video_publications SET lease_until = NULL WHERE id = $1`, [p.id]);
    else if (r.kind === 'ujra') await q(`UPDATE video_publications SET session_enc = '', sent_bytes = 0, lease_until = NULL, attempts = attempts + 1, error = 'A feltöltés megszakadt, elölről kezdem.' WHERE id = $1`, [p.id]);
    else await fail(p, r.text, r.kind === 'bizonytalan');
    return r.kind;
  } catch (e) {
    if (e instanceof YtError && (e.code === 'lejart' || e.code === 'nincs')) {
      if (p.error !== e.message) await notify(null, '🎬 A YouTube-kapcsolatot újra kell kötni', 'Addig egyetlen videó sem megy ki. Beállítások → Marketing → YouTube.', '/beallitasok?f=marketing#videotar');
      await wait(p, e.message); return 'var';
    }
    if (!(e instanceof YtError) && !(e instanceof R2Error)) throw e;
    if (p.attempts + 1 >= MAX_FAILS) {
      const cur = (await q1<{ last_sent: boolean }>(`SELECT last_sent FROM video_publications WHERE id = $1`, [p.id]))!;
      await fail(p, cur.last_sent ? 'A feltöltés végén megszakadt a kapcsolat, és nem tudni, kint van-e. Nézd meg a YouTube Stúdióban.' : `Többször sem sikerült: ${e.message}`, cur.last_sent); return 'hiba';
    }
    // egyre ritkábban próbálja újra (1, 2, 4 … legfeljebb 30 perc)
    await q(`UPDATE video_publications SET error = $2, attempts = attempts + 1, lease_until = $3 WHERE id = $1`, [p.id, `${e.message} Magától újrapróbálom.`, new Date(now.getTime() + Math.min(30, 2 ** p.attempts) * 60_000)]);
    return 'var';
  }
}
/** Kitétel után 20 perccel egyszer megnézzük, tényleg látszik-e. */
async function verifyDone(now: Date): Promise<void> {
  const p = await q1<PubRow>(`SELECT * FROM video_publications WHERE channel = 'youtube' AND source <> 'kezi' AND status = 'kesz' AND checked_at IS NULL AND finished_at < $1::timestamptz - interval '20 minutes' ORDER BY finished_at LIMIT 1`, [now]);
  if (!p?.external_id || !(await ytConnected())) return;
  const s = await videoState(await ytToken(), p.external_id);
  if (!s) return;                                         // most nem válaszolt: később újra
  const note = s.missing ? 'A YouTube szerint ez a videó nincs meg. Nézd meg a YouTube Stúdióban.' : s.rejected ? `A YouTube elutasította a videót (${s.rejected}).` : s.privacy !== p.privacy ? 'A YouTube privátként tette ki, ezért még nem látszik. Nézd meg a YouTube Stúdióban, miért.' : '';
  await q(`UPDATE video_publications SET checked_at = $2, note = $3 WHERE id = $1`, [p.id, now, note]);
  if (note && note !== p.note) await notify(null, '🎬 Gond van egy kitett videóval', `${(await mustProfile(p.game_id)).game_name} – ${p.title}: ${note}`, `/marketing/${p.game_id}?n=videok`);
}

export async function publishTick(now = new Date()): Promise<{ queued: number; upload: string; linked: number }> {
  const queued = await planDue(now) + await autoDue(now);
  const upload = await uploadOne(now);
  const linked = await linkDone(now);
  try { await verifyDone(now); } catch (e) { if (!(e instanceof YtError)) throw e; }
  return { queued, upload, linked };
}
