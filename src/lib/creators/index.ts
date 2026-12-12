import { audit } from '../audit';
import { q, q1, tx } from '../db';
import { isValidEmail, normEmail } from '../email';
import { ConflictError } from '../errors';
import { parseCsv } from '../games/scout';
import { normName } from '../games/util';
import { fitScores, measure, normHandleUrl, platformOf, type FitResult, type Profile, type Video } from './util';
import { youtubeKey, ytChannel, ytRecentVideos, ytSearchChannels } from './youtube';

/**
 * Creator Network (1c): creatorok és csatornáik (platformonként külön – a követőszámokat nem adjuk össze), mérés
 * formátumonként, kampány-fit. Csak engedélyezett forrás: YouTube Data API, kézi felvitel, CSV. Nyilvános üzleti
 * kontakt a forrásával; privát címet nem találgatunk. Tiltólista: blokkolt creator nem kereshető meg.
 */
export type CreatorRow = { id: string; name: string; country: string; languages: string[]; focus: string[]; business_email: string | null; email_source: string | null;
  notes: string; blocked: boolean; blocked_reason: string; origin: string; created_at: string };
export type ChannelRow = { id: string; creator_id: string; platform: string; handle: string; url: string; external_id: string | null; followers: number | null;
  followers_at: string | null; source: string; measured_at: string | null };
export type StatRow = { channel_id: string; format: string; sample_n: number; avg_views: string | null; median_views: string | null; period_from: string | null; period_to: string | null;
  flags: { insufficient: boolean; outliers: string[]; tooFresh: number; noViews: number; olderOrOver: number }; measured_at: string };

async function findChannel(platform: string, url: string, externalId: string | null) {
  return q1<{ id: string; creator_id: string }>(`SELECT id, creator_id FROM creator_channels WHERE norm_url = $1 OR (platform = $2 AND external_id = $3 AND $3 IS NOT NULL)`,
    [normHandleUrl(platform, url), platform, externalId]);
}

/** Creator felvétele csatorna-linkkel. YouTube-nál (ha van API-kulcs) a nyilvános adatokat az API-ból tölti; különben kézi adatok. Nem duplikál. */
export async function addCreator(input: { url: string; name?: string; followers?: number | null; country?: string; languages?: string[]; focus?: string[];
  businessEmail?: string; emailSource?: string; origin?: 'kezi' | 'csv' | 'youtube'; creatorId?: string }, userId: string | null): Promise<{ id: string; existed: boolean; measured: boolean; note?: string }> {
  const platform = platformOf(input.url);
  let ext: string | null = null, name = (input.name ?? '').trim(), followers = input.followers ?? null, country = input.country ?? '', source = input.origin === 'csv' ? 'csv' : 'kezi';
  let url = input.url.trim(), handle = '', note: string | undefined;
  let yt: Awaited<ReturnType<typeof ytChannel>> = null;
  if (platform === 'youtube' && youtubeKey()) {
    try { yt = await ytChannel(url); } catch (e) { note = (e as Error).message.slice(0, 160); }
    if (yt) { ext = yt.id; name = name || yt.title; followers = yt.subscribers; country = country || yt.country; url = yt.url; handle = yt.handle; source = 'youtube_api'; }
  }
  const existing = await findChannel(platform, url, ext) ?? (url !== input.url.trim() ? await findChannel(platform, input.url.trim(), null) : null);
  if (existing) return { id: existing.creator_id, existed: true, measured: false, note: 'Ez a csatorna már szerepel.' };
  if (!name) throw new Error('Add meg a creator nevét (ehhez a csatornához nincs automatikus adat).');
  const email = input.businessEmail?.trim() ? normEmail(input.businessEmail) : null;
  if (email && !isValidEmail(email)) throw new Error('Érvénytelen üzleti e-mail-cím.');
  if (email && !input.emailSource?.trim()) throw new Error('Az üzleti e-mailhez add meg, hol tette közzé (link) – privát címet nem tárolunk.');
  const creatorId = input.creatorId ?? (await q1<{ id: string }>(`SELECT id FROM creators WHERE norm_name = $1 AND deleted_at IS NULL LIMIT 1`, [normName(name)]))?.id
    ?? (await q1<{ id: string }>(`INSERT INTO creators (name, norm_name, country, languages, focus, business_email, email_source, origin) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
      [name.slice(0, 120), normName(name), country, input.languages ?? [], (input.focus ?? []).map((f) => f.toLowerCase()), email, input.emailSource?.trim() || null, input.origin ?? (source === 'youtube_api' ? 'youtube' : 'kezi')]))!.id;
  const ch = await q1<{ id: string }>(`INSERT INTO creator_channels (creator_id, platform, handle, url, norm_url, external_id, followers, followers_at, source) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
    [creatorId, platform, handle, url, normHandleUrl(platform, url), ext, followers, followers === null ? null : new Date(), source]);
  let measured = false;
  if (yt?.uploads) { await measureYoutube(ch!.id, yt.uploads).then(() => { measured = true; }).catch((e) => { note = (e as Error).message.slice(0, 160); }); }
  await audit({ userId, action: 'creator_added', entityType: 'creator', entityId: creatorId, details: { platform, url } });
  return { id: creatorId, existed: false, measured, note };
}

/** YouTube-mérés: a legutóbbi feltöltésekből formátumonként (rövid / hosszú / élő) külön minta. */
export async function measureYoutube(channelId: string, uploads?: string) {
  const ch = await q1<ChannelRow>(`SELECT * FROM creator_channels WHERE id = $1`, [channelId]);
  if (!ch || ch.platform !== 'youtube' || !ch.external_id) return;
  let pl = uploads;
  if (!pl) {
    const c = await ytChannel(ch.external_id);
    if (!c) return;
    pl = c.uploads ?? undefined;
    await q(`UPDATE creator_channels SET followers = $2, followers_at = now() WHERE id = $1`, [channelId, c.subscribers]);
  }
  if (!pl) return;
  const vids = await ytRecentVideos(pl);
  for (const v of vids) await upsertVideo(channelId, { externalId: v.id, title: v.title, url: v.url, format: v.format, publishedAt: v.publishedAt, views: v.views, source: 'youtube_api' });
  await recomputeStats(channelId);
}

export async function upsertVideo(channelId: string, v: { externalId: string; title: string; url: string; format: string; publishedAt: Date | null; views: number | null; source: string }) {
  await q(`INSERT INTO channel_videos (channel_id, external_id, title, url, format, published_at, views, source, measured_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8, now())
    ON CONFLICT (channel_id, external_id) DO UPDATE SET title = EXCLUDED.title, views = EXCLUDED.views, format = EXCLUDED.format, published_at = coalesce(EXCLUDED.published_at, channel_videos.published_at), measured_at = now()`,
  [channelId, v.externalId.slice(0, 200), v.title.slice(0, 300), v.url.slice(0, 600), v.format, v.publishedAt, v.views, v.source]);
}

export async function recomputeStats(channelId: string, now = new Date()) {
  const vids = await q<{ external_id: string; format: string; published_at: Date | null; views: number | null; title: string }>(`SELECT external_id, format, published_at, views, title FROM channel_videos WHERE channel_id = $1`, [channelId]);
  const stats = measure(vids.map((v): Video => ({ id: v.external_id, format: v.format, publishedAt: v.published_at ? new Date(v.published_at) : null, views: v.views, title: v.title })), now);
  await tx(async (c) => {
    await c.query(`DELETE FROM channel_stats WHERE channel_id = $1`, [channelId]);
    for (const s of stats) await c.query(`INSERT INTO channel_stats (channel_id, format, sample_n, avg_views, median_views, period_from, period_to, flags, measured_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8, now())`,
      [channelId, s.format, s.sampleN, s.avg, s.median, s.from, s.to, JSON.stringify(s.flags)]);
    await c.query(`UPDATE creator_channels SET measured_at = now() WHERE id = $1`, [channelId]);
  });
}

/**
 * CSV-import. Creatorok: name, url, platform, followers, country, language(s), focus, business_email, email_source,
 * és üzenetküldő kontaktok: x, discord, instagram_dm (+ contact_source: hol tette közzé).
 * Videóminta (pl. TikTok / Instagram kézi méréshez): channel_url, video_url, published (YYYY-MM-DD), views, format.
 */
export async function importCreatorsCsv(text: string, userId: string) {
  const rows = parseCsv(text);
  let created = 0, existing = 0, videos = 0;
  const errors: { row: number; error: string }[] = [];
  const touched = new Set<string>();
  const num = (s: string | undefined) => { const t = (s ?? '').replace(/[\s,]/g, ''); return t === '' ? null : Number.isFinite(Number(t)) ? Math.round(Number(t)) : NaN; };
  for (const [i, r] of rows.entries()) {
    try {
      if (r.video_url) {
        const chUrl = r.channel_url || r.url || '';
        const ch = await findChannel(platformOf(chUrl), chUrl, null);
        if (!ch) throw new Error('Ismeretlen csatorna – előbb vedd fel a creatort.');
        const views = num(r.views);
        if (Number.isNaN(views)) throw new Error('A nézettség nem szám.');
        const fmt = (r.format || '').toLowerCase();
        await upsertVideo(ch.id, { externalId: r.video_url, title: r.title ?? '', url: r.video_url, format: ['short', 'long', 'live', 'reel', 'tiktok'].includes(fmt) ? fmt : 'egyeb',
          publishedAt: r.published ? new Date(r.published) : null, views, source: 'csv' });
        touched.add(ch.id); videos++;
        continue;
      }
      const followers = num(r.followers);
      if (Number.isNaN(followers)) throw new Error('A követőszám nem szám.');
      const x = await addCreator({ url: r.url || r.channel_url || '', name: r.name, followers, country: r.country ?? '', languages: (r.languages || r.language || '').split(/[|/;]/).map((s) => s.trim()).filter(Boolean),
        focus: (r.focus || '').split(/[|/;]/).map((s) => s.trim()).filter(Boolean), businessEmail: r.business_email, emailSource: r.email_source, origin: 'csv' }, userId);
      if (x.existed) existing++; else created++;
      for (const [col, kind] of [['x', 'x'], ['discord', 'discord'], ['instagram_dm', 'instagram']] as const)
        if (r[col]?.trim()) await addContact(x.id, { kind, value: r[col], source: r.contact_source ?? '' }, userId);
    } catch (e) { errors.push({ row: i + 2, error: (e as Error).message.slice(0, 160) }); }
  }
  for (const id of touched) await recomputeStats(id);
  await audit({ userId, action: 'creators_csv_import', entityType: 'creator', details: { created, existing, videos, errors: errors.length } });
  return { created, existing, videos, errors };
}

export async function setBlocked(creatorId: string, blocked: boolean, reason: string, userId: string) {
  await q(`UPDATE creators SET blocked = $2, blocked_reason = $3, updated_at = now() WHERE id = $1`, [creatorId, blocked, blocked ? reason.slice(0, 200) : '']);
  await audit({ userId, action: blocked ? 'creator_blocked' : 'creator_unblocked', entityType: 'creator', entityId: creatorId, details: { reason } });
}

export async function youtubeSearch(query: string) {
  const res = await ytSearchChannels(query);
  const known = new Set((await q<{ external_id: string }>(`SELECT external_id FROM creator_channels WHERE platform = 'youtube' AND external_id = ANY($1)`, [res.map((r) => r.id)])).map((r) => r.external_id));
  return res.map((r) => ({ ...r, url: `https://www.youtube.com/channel/${r.id}`, known: known.has(r.id) }));
}

// ---------------------------------------------------------------------------------------------
// Lista: csatornánként mutatók, fit-pont, rendezés
// ---------------------------------------------------------------------------------------------
export type CreatorListItem = CreatorRow & {
  channels: (ChannelRow & { stats: StatRow[]; examples: { title: string; url: string; views: number | null }[]; lastVideoAt: string | null })[];
  lastOutreach: { at: string; status: string } | null; fit: FitResult | null; contacts: ContactRow[]; relevant: number;
};
export type ContactRow = { id: string; creator_id: string; kind: string; value: string; url: string | null; source: string };
export type CreatorFilter = { q?: string; platform?: string; country?: string; language?: string; profile?: Profile; gameId?: string; sort?: string; showBlocked?: boolean;
  genre?: string; minFollowers?: number | null; maxFollowers?: number | null; minMedian?: number | null; active?: boolean; relevant?: boolean };

export async function listCreators(f: CreatorFilter, now = new Date()) {
  const where = ['c.deleted_at IS NULL'];
  const p: unknown[] = [];
  if (!f.showBlocked) where.push('NOT c.blocked');
  if (f.q) { p.push(`%${normName(f.q)}%`); where.push(`(c.norm_name LIKE $${p.length} OR EXISTS (SELECT 1 FROM creator_channels x WHERE x.creator_id = c.id AND lower(x.handle) LIKE $${p.length}) OR array_to_string(c.focus, ' ') LIKE $${p.length})`); }
  if (f.platform) { p.push(f.platform); where.push(`EXISTS (SELECT 1 FROM creator_channels x WHERE x.creator_id = c.id AND x.platform = $${p.length})`); }
  if (f.country) { p.push(f.country.toUpperCase()); where.push(`upper(c.country) = $${p.length}`); }
  if (f.language) { p.push(f.language.toLowerCase()); where.push(`$${p.length} = ANY(SELECT lower(l) FROM unnest(c.languages) l)`); }
  const creators = await q<CreatorRow>(`SELECT c.* FROM creators c WHERE ${where.join(' AND ')} ORDER BY c.created_at DESC LIMIT 300`, p);
  const ids = creators.map((c) => c.id);
  const [channels, stats, vids, outreach, contacts] = await Promise.all([
    q<ChannelRow>(`SELECT * FROM creator_channels WHERE creator_id = ANY($1) ORDER BY platform`, [ids]),
    q<StatRow>(`SELECT s.* FROM channel_stats s JOIN creator_channels ch ON ch.id = s.channel_id WHERE ch.creator_id = ANY($1)`, [ids]),
    q<{ channel_id: string; title: string; url: string; views: number | null; published_at: string | null }>(`SELECT v.channel_id, v.title, v.url, v.views, v.published_at FROM channel_videos v
      JOIN creator_channels ch ON ch.id = v.channel_id WHERE ch.creator_id = ANY($1) ORDER BY v.published_at DESC NULLS LAST`, [ids]),
    q<{ creator_id: string; at: string; status: string }>(`SELECT DISTINCT ON (creator_id) creator_id, at, status FROM creator_outreach WHERE creator_id = ANY($1) ORDER BY creator_id, at DESC`, [ids]),
    q<ContactRow>(`SELECT id, creator_id, kind, value, url, source FROM creator_contacts WHERE creator_id = ANY($1) ORDER BY kind, created_at`, [ids]),
  ]);
  const game = f.gameId ? await q1<{ name: string; genre: string; platform_group: Profile }>(`SELECT name, genre, platform_group FROM games WHERE id = $1`, [f.gameId]) : null;
  const profile: Profile = f.profile ?? game?.platform_group ?? 'egyeb';
  const genreTerms = (f.genre ?? '').split(/[,/;]/).map((x) => x.trim().toLowerCase()).filter((x) => x.length >= 3);
  const terms = [game?.name, ...(game?.genre ?? '').split(/[,/]/), ...genreTerms].map((x) => (x ?? '').trim().toLowerCase()).filter((x) => x.length >= 3);
  const isRel = (title: string) => terms.some((t) => title.toLowerCase().includes(t)) || (profile === 'vr' && /\b(vr|quest|oculus)\b/i.test(title));
  let items: CreatorListItem[] = creators.map((c) => {
    let relevant = 0;
    const chs = channels.filter((ch) => ch.creator_id === c.id).map((ch) => {
      const vs = vids.filter((v) => v.channel_id === ch.id);
      const rel = vs.filter((v) => isRel(v.title));
      relevant += rel.length;
      return { ...ch, stats: stats.filter((s) => s.channel_id === ch.id), examples: (rel.length ? rel : vs).slice(0, 3).map((v) => ({ title: v.title, url: v.url, views: v.views })), lastVideoAt: vs[0]?.published_at ?? null };
    });
    // a téma (focus) is számít relevánsnak, ha a műfaj / játék neve benne van
    if (!relevant && terms.some((t) => c.focus.some((x) => x.includes(t)))) relevant = 1;
    return { ...c, fit: null, lastOutreach: outreach.find((o) => o.creator_id === c.id) ?? null, contacts: contacts.filter((k) => k.creator_id === c.id), relevant, channels: chs };
  });
  // szűrők: méretsáv és medián csatornánként (platformok nincsenek összeadva – elég, ha egy csatornája megfelel)
  const inBand = (v: number | null) => v !== null && (f.minFollowers == null || v >= f.minFollowers) && (f.maxFollowers == null || v <= f.maxFollowers);
  if (f.minFollowers != null || f.maxFollowers != null) items = items.filter((c) => c.channels.some((ch) => inBand(ch.followers)));
  if (f.minMedian != null) items = items.filter((c) => c.channels.some((ch) => ch.stats.some((s) => s.median_views !== null && Number(s.median_views) >= f.minMedian!)));
  if (f.active) items = items.filter((c) => c.channels.some((ch) => ch.lastVideoAt && now.getTime() - new Date(ch.lastVideoAt).getTime() <= 30 * 86400_000));
  if (f.relevant && (terms.length || profile === 'vr')) items = items.filter((c) => c.relevant > 0);
  // fit: csatornánként (azonos platform + formátum összevetésével); a creator fit-pontja a legjobb csatornájáé
  const fitIn = items.flatMap((c) => c.channels.map((ch) => {
    const primary = [...ch.stats].sort((a, b) => b.sample_n - a.sample_n)[0];
    return { id: `${c.id}|${ch.id}`, focus: c.focus, titles: vids.filter((v) => v.channel_id === ch.id).slice(0, 20).map((v) => v.title), languages: c.languages, platform: ch.platform,
      format: primary?.format ?? null, followers: ch.followers, medianViews: primary?.median_views === null || primary?.median_views === undefined ? null : Number(primary.median_views),
      lastVideoAt: ch.lastVideoAt ? new Date(ch.lastVideoAt) : null };
  }));
  const fits = fitScores(fitIn, { profile, gameGenre: game?.genre, gameName: game?.name, language: f.language });
  for (const c of items) {
    const mine = fits.filter((x) => x.id.startsWith(c.id + '|'));
    c.fit = mine.sort((a, b) => (b.score ?? -1) - (a.score ?? -1))[0] ?? null;
  }
  const maxOf = (c: CreatorListItem, k: 'followers' | 'avg') => Math.max(-1, ...c.channels.map((ch) => (k === 'followers' ? ch.followers ?? -1 : Math.max(-1, ...ch.stats.map((s) => (s.avg_views === null ? -1 : Number(s.avg_views)))))));
  if (f.sort === 'kovetok') items.sort((a, b) => maxOf(b, 'followers') - maxOf(a, 'followers'));
  else if (f.sort === 'nezettseg') items.sort((a, b) => maxOf(b, 'avg') - maxOf(a, 'avg'));
  else items.sort((a, b) => (b.fit?.score ?? -1) - (a.fit?.score ?? -1));
  return { items, profile, game, terms, truncated: creators.length >= 300 };
}

export async function creatorDetail(id: string) {
  const c = await q1<CreatorRow>(`SELECT * FROM creators WHERE id = $1 AND deleted_at IS NULL`, [id]);
  if (!c) return null;
  const channels = await q<ChannelRow>(`SELECT * FROM creator_channels WHERE creator_id = $1 ORDER BY platform`, [id]);
  const stats = await q<StatRow>(`SELECT * FROM channel_stats WHERE channel_id = ANY($1)`, [channels.map((x) => x.id)]);
  const videos = await q<{ channel_id: string; title: string; url: string; format: string; published_at: string | null; views: number | null; source: string }>(
    `SELECT channel_id, title, url, format, published_at, views, source FROM channel_videos WHERE channel_id = ANY($1) ORDER BY published_at DESC NULLS LAST LIMIT 100`, [channels.map((x) => x.id)]);
  const outreach = await q<{ id: string; at: string; status: string; note: string; game_name: string | null }>(`SELECT o.id, o.at, o.status, o.note, g.name AS game_name FROM creator_outreach o
    LEFT JOIN games g ON g.id = o.game_id WHERE o.creator_id = $1 ORDER BY o.at DESC LIMIT 30`, [id]);
  const contacts = await q<ContactRow>(`SELECT id, creator_id, kind, value, url, source FROM creator_contacts WHERE creator_id = $1 ORDER BY kind, created_at`, [id]);
  return { creator: c, channels: channels.map((ch) => ({ ...ch, stats: stats.filter((s) => s.channel_id === ch.id), videos: videos.filter((v) => v.channel_id === ch.id) })), outreach, contacts };
}

/** A worker hívja: a YouTube-csatornák újramérése havonta egyszer (a Budapest szerinti hónap elejétől) vagy kézi kérésre – API-kulccsal, kis adagokban (V1.4). */
/**
 * A creatorlista általános frissítése (V1.8 11. fejezet, V1.4): havonta egyszer – minden hónap 1-jétől (Budapest) adagokban –,
 * vagy kézi „Kreatorlista frissítése” után. Nincs napi / heti általános frissítés. A sikertelen csatornát legfeljebb 6 óránként
 * próbálja újra; amíg van sikertelen, az „utolsó sikeres frissítés” dátuma nem változik.
 */
type RefreshState = { lastSuccessAt: string | null; cycle: string | null; requestedAt: string | null; requestedBy: string | null };
export async function creatorRefreshState(): Promise<RefreshState & { pending: number; cutoff: string }> {
  const st = (await q1<{ value: RefreshState }>(`SELECT value FROM app_settings WHERE key = 'creators.refresh'`))?.value ?? { lastSuccessAt: null, cycle: null, requestedAt: null, requestedBy: null };
  const r = (await q1<{ cutoff: string; pending: number }>(`WITH c AS (SELECT greatest(date_trunc('month', now() AT TIME ZONE 'Europe/Budapest') AT TIME ZONE 'Europe/Budapest',
        coalesce($1::timestamptz, '-infinity')) AS cutoff)
      SELECT c.cutoff, (SELECT count(*)::int FROM creator_channels WHERE platform = 'youtube' AND external_id IS NOT NULL AND (measured_at IS NULL OR measured_at < c.cutoff)) AS pending FROM c`,
    [st.requestedAt]))!;
  return { ...st, cutoff: new Date(r.cutoff).toISOString(), pending: r.pending };
}
async function saveRefreshState(st: RefreshState) {
  await q(`INSERT INTO app_settings (key, value, updated_at) VALUES ('creators.refresh', $1, now()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [JSON.stringify(st)]);
}
/** Kézi „Kreatorlista frissítése”: az összes YouTube-csatorna újramérése most (adagokban, a kvótát kímélve). */
export async function requestCreatorRefresh(userId: string) {
  const st = await creatorRefreshState();
  await saveRefreshState({ lastSuccessAt: st.lastSuccessAt, cycle: st.cycle, requestedAt: new Date().toISOString(), requestedBy: userId });
  await q(`UPDATE creator_channels SET measure_attempt_at = NULL WHERE platform = 'youtube'`);
  await audit({ userId, action: 'creator_refresh_requested', entityType: 'creator', entityId: null, details: {} });
}
export async function remeasurePending(limit = 5): Promise<number> {
  if (!youtubeKey()) return 0;
  const st = await creatorRefreshState();
  const rows = await q<{ id: string }>(`SELECT id FROM creator_channels WHERE platform = 'youtube' AND external_id IS NOT NULL AND (measured_at IS NULL OR measured_at < $1)
      AND (measure_attempt_at IS NULL OR measure_attempt_at < now() - interval '6 hours') ORDER BY measured_at NULLS FIRST LIMIT $2`, [st.cutoff, limit]);
  for (const r of rows) {
    await q(`UPDATE creator_channels SET measure_attempt_at = now() WHERE id = $1`, [r.id]);
    await measureYoutube(r.id).catch(() => {});
  }
  // a kör akkor sikeres, ha minden csatorna friss (egy sikertelen is visszatartja a dátumot)
  const after = await creatorRefreshState();
  if (after.pending === 0 && (rows.length > 0 || after.lastSuccessAt === null)) {
    await saveRefreshState({ lastSuccessAt: new Date().toISOString(), cycle: after.cutoff, requestedAt: null, requestedBy: null });
  }
  return rows.length;
}

/** Üzenetküldő kontakt (X, Instagram, Discord, TikTok, egyéb) – csak nyilvánosan megadott, forrással. */
export async function addContact(creatorId: string, k: { kind: string; value: string; url?: string; source?: string }, userId: string) {
  const kind = ['x', 'instagram', 'discord', 'tiktok', 'egyeb'].includes(k.kind) ? k.kind : null;
  if (!kind) throw new ConflictError('BAD_KIND', 'Ismeretlen csatorna.');
  const value = k.value.trim().slice(0, 200);
  if (!value) throw new ConflictError('EMPTY', 'Add meg a felhasználónevet vagy a profil linkjét.');
  const url = (k.url?.trim() || (/^https?:\/\//i.test(value) ? value : kind === 'x' ? `https://x.com/${value.replace(/^@/, '')}` : kind === 'instagram' ? `https://www.instagram.com/${value.replace(/^@/, '')}/`
    : kind === 'tiktok' ? `https://www.tiktok.com/@${value.replace(/^@/, '')}` : '')) || null;
  const r = await q1<{ id: string }>(`INSERT INTO creator_contacts (creator_id, kind, value, url, source) VALUES ($1,$2,$3,$4,$5)
    ON CONFLICT (creator_id, kind, lower(value)) DO UPDATE SET url = coalesce(EXCLUDED.url, creator_contacts.url), source = CASE WHEN EXCLUDED.source <> '' THEN EXCLUDED.source ELSE creator_contacts.source END
    RETURNING id`, [creatorId, kind, value, url, (k.source ?? '').trim().slice(0, 300)]);
  await audit({ userId, action: 'creator_contact_added', entityType: 'creator', entityId: creatorId, details: { kind } });
  return r!.id;
}
export async function removeContact(creatorId: string, contactId: string, userId: string) {
  await q(`DELETE FROM creator_contacts WHERE id = $1 AND creator_id = $2`, [contactId, creatorId]);
  await audit({ userId, action: 'creator_contact_removed', entityType: 'creator', entityId: creatorId });
}

/**
 * A szűrt, rangsorolt lista CSV-ben (Excelhez: pontosvessző, UTF-8 BOM). Csatornánként egy sor – a követőszámok platformonként
 * külön maradnak. A hiányzó érték üres cella, nem nulla.
 */
export function creatorsCsv(items: CreatorListItem[]): string {
  const cell = (v: unknown) => { const t = v === null || v === undefined ? '' : String(v); return /[;"\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
  const head = ['Rang', 'Név', 'Fit (0–100)', 'Adatbiztonság', 'Miért', 'Platform', 'Csatorna', 'Csatorna link', 'Követők / feliratkozók', 'Követőszám forrása', 'Követőszám dátuma',
    'Formátum', 'Átlagos nézettség', 'Medián nézettség', 'Minta (videó)', 'Időszak eleje', 'Időszak vége', 'Releváns videók', 'Példavideó', 'Példavideó link', 'Ország', 'Nyelvek', 'Témák',
    'Üzleti e-mail', 'E-mail forrása', 'Egyéb kontakt', 'Utolsó megkeresés', 'Tiltólistán'];
  const d = (s: string | null) => (s ? new Date(s).toISOString().slice(0, 10) : '');
  const rows: unknown[][] = [];
  items.forEach((c, i) => {
    const base = (ch: CreatorListItem['channels'][number] | null, st: StatRow | null) => [i + 1, c.name, c.fit?.score ?? '', c.fit?.confidence ?? '', c.fit?.why ?? '',
      ch?.platform ?? '', ch?.handle ?? '', ch?.url ?? '', ch?.followers ?? '', ch?.source ?? '', d(ch?.followers_at ?? null),
      st?.format ?? '', st?.avg_views ?? '', st?.median_views ?? '', st?.sample_n ?? '', d(st?.period_from ?? null), d(st?.period_to ?? null), c.relevant,
      ch?.examples[0]?.title ?? '', ch?.examples[0]?.url ?? '', c.country, c.languages.join(', '), c.focus.join(', '), c.business_email ?? '', c.email_source ?? '',
      c.contacts.map((k) => `${k.kind}: ${k.value}`).join(' | '), c.lastOutreach ? `${d(c.lastOutreach.at)} ${c.lastOutreach.status}` : '', c.blocked ? 'igen' : ''];
    if (!c.channels.length) { rows.push(base(null, null)); return; }
    for (const ch of c.channels) {
      if (!ch.stats.length) rows.push(base(ch, null));
      for (const st of ch.stats) rows.push(base(ch, st));
    }
  });
  return '\uFEFF' + [head, ...rows].map((r) => r.map(cell).join(';')).join('\r\n') + '\r\n';
}
