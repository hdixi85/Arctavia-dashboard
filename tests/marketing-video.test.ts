import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { createGame, mergeGames } from '@/lib/games';
import { pendingForChat } from '@/lib/ingest';
import { addAsset, gameMarketing, ingestMarketing, marketingForChat, MarketingIngest, requestPackage } from '@/lib/marketing-plan';
import { addVideo, gameVideos, IdeaAction, ideaAction, ingestVideos, requestIdea, verifiedThemes, VideoIngest, VideoInput, videoAction, videosForChat, videosOpen, videoTick } from '@/lib/marketing-video';
import { capScores, clock, CRITERIA, fileLink, learn, type LearnVideo, type Measures, median, reviewProblems, type Scores, totalScore, verdictOf } from '@/lib/marketing-video-shared';
import { apiDenied } from '@/lib/permissions';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/** Videók 1. szakasz (V1.8 13., 14.1; Dani 2026-12-23) – az app nem vág és nem publikál. */
const M = (o: Partial<Measures> = {}): Measures => ({ durationS: 30, width: 1080, height: 1920, fps: 60, cuts: 11, longestShotS: 5, firstActionS: 0.5, hasSubtitles: true, hasAudio: true, lufs: -14, ...o });
const S = (p: number | Partial<Record<string, number>> = 0): Scores => Object.fromEntries(CRITERIA.map((c) => [c.key, { points: typeof p === 'number' ? Math.round(c.max * p) : p[c.key] ?? c.max, why: 'Ezt láttam.' }])) as Scores;

describe('tiszta szabályok', () => {
  it('pont és döntés: összesen 100; 80 / 60 a határ; súlyos hiba a ponttól függetlenül megállít', () => {
    expect(CRITERIA.reduce((n, c) => n + c.max, 0)).toBe(100);
    expect(totalScore(S(1))).toBe(100);
    expect([80, 79, 60, 59].map((n) => verdictOf(n, ''))).toEqual(['mehet', 'javitas', 'javitas', 'ne']);
    expect(verdictOf(95, 'Nem létező fegyvert mutat.')).toBe('ne');
  });
  it('a mérés felülírja a túl jó pontot: késői akció, hang nélkül, fekvő TikTok', () => {
    expect(totalScore(capScores(S(1), M(), 'tiktok'))).toBe(100);
    expect(capScores(S(1), M({ firstActionS: 2 }), 'tiktok').hook.points).toBe(15);
    expect(capScores(S(1), M({ firstActionS: 2.1 }), 'tiktok').hook.points).toBe(7);
    expect(capScores(S(1), M({ firstActionS: null }), 'tiktok').hook).toMatchObject({ points: 7 });
    expect(capScores(S(1), M({ hasAudio: false }), 'tiktok').hang.points).toBe(5);
    expect(capScores(S(1), M({ width: 1920, height: 1080 }), 'tiktok').platform.points).toBe(5);
    expect(capScores(S(1), M({ width: 1920, height: 1080 }), 'youtube').platform.points).toBe(10);
    expect(capScores(S(0.2), M({ firstActionS: null }), 'tiktok').hook.points).toBe(3);   // alacsony pontot nem emel
  });
  it('időkód, mérés, pontkeret; 80 pont alatt kell javítási javaslat (csak új videónál)', () => {
    const x = (o: object = {}) => ({ measures: M(), scores: S(1), fixes: [], segments: [], critical: '', ...o });
    const f = (from: number, to: number) => ({ from, to, problem: 'üres rész', fix: 'vágd ki', severity: 'kozepes' as const });
    expect(reviewProblems(x(), 'uj', 'tiktok')).toEqual([]);
    expect(reviewProblems(x({ fixes: [f(28, 31)] }), 'uj', 'tiktok')).toHaveLength(1);
    expect(reviewProblems(x({ fixes: [f(5, 3)] }), 'uj', 'tiktok')).toHaveLength(1);
    expect(reviewProblems(x({ segments: [{ from: 0, to: 40, what: 'harc' }] }), 'uj', 'tiktok')).toHaveLength(1);
    expect(reviewProblems(x({ measures: M({ firstActionS: 31 }) }), 'regi', 'tiktok')).toHaveLength(1);
    expect(reviewProblems(x({ measures: M({ longestShotS: 40 }) }), 'regi', 'tiktok')).toHaveLength(1);
    expect(reviewProblems(x({ measures: M({ cuts: 2, longestShotS: 3 }) }), 'regi', 'tiktok')).toHaveLength(1);   // átlag 10 mp, a leghosszabb nem lehet 3
    expect(reviewProblems(x({ scores: S({ hook: 16 }) }), 'uj', 'tiktok')).toHaveLength(1);
    expect(reviewProblems(x({ scores: S(0.7) }), 'uj', 'tiktok')).toHaveLength(1);
    expect(reviewProblems(x({ scores: S(0.7), fixes: [f(1, 2)] }), 'uj', 'tiktok')).toEqual([]);
    expect(reviewProblems(x({ scores: S(0.7) }), 'regi', 'tiktok')).toEqual([]);
  });
  it('tanulás: medián 5 videótól, összehasonlítás oldalanként 3-tól; platformok és a 7 napos / mai szám nem keveredik', () => {
    const v = (id: string, views: number | null, o: Partial<LearnVideo> = {}): LearnVideo => ({ id, title: id, channel: 'tiktok', measures: M(), hookType: 'akcio', tags: ['harc'], views7: views, viewsLate: null, ...o });
    const late = M({ firstActionS: 4 });
    const four = [v('a', 100), v('b', 200), v('c', 300), v('d', 400)];
    expect(learn(four)[0]).toMatchObject({ n: 4, missing: 1, median: null, comparisons: [] });
    expect(learn([...four, v('e', 500)])[0]).toMatchObject({ n: 5, missing: 0, median: 300, basis: '7nap' });
    const six = [v('a', 900), v('b', 800), v('c', 700), v('d', 100, { measures: late }), v('e', 200, { measures: late }), v('f', 300, { measures: late })];
    const l = learn(six)[0];
    expect(l.comparisons.find((c) => c.key === 'elso_akcio')).toEqual({ key: 'elso_akcio', better: { label: 'akció az első 2 mp-ben', n: 3, median: 800 }, worse: { label: 'később indul az akció', n: 3, median: 200 } });
    expect(l.videos[0]).toMatchObject({ id: 'a', ratio: 1.8 });
    expect(learn(six.map((x, i) => (i === 3 ? { ...x, measures: M() } : x)))[0].comparisons.some((c) => c.key === 'elso_akcio')).toBe(false);   // 4 : 2
    // más platform külön; mérés nélküli videó nem számít nullának
    const two = learn([...six, v('g', 5, { channel: 'youtube' }), v('h', null)]);
    expect(two.map((x) => [x.channel, x.n])).toEqual([['tiktok', 6], ['youtube', 1]]);
    // 2 videónak 7 napos, 5-nek csak mai száma van → a mai az alap, a 7 naposak kimaradnak
    const mix = learn([v('a', 100), v('b', 100), ...['c', 'd', 'e', 'f', 'g'].map((id, i) => v(id, null, { viewsLate: (i + 1) * 1000 }))])[0];
    expect(mix).toMatchObject({ basis: 'mai', n: 5, median: 3000 });
    expect(median([3, 1, 2, 10])).toBe(2.5);
  });
  it('videófájl-link: Dropbox / Drive igen, posztlink és más oldal nem', () => {
    expect(fileLink('https://www.dropbox.com/scl/fi/abc/v.mp4?rlkey=x&dl=0')).toEqual({ url: 'https://www.dropbox.com/scl/fi/abc/v.mp4?rlkey=x&dl=0', download: 'https://www.dropbox.com/scl/fi/abc/v.mp4?rlkey=x&dl=1' });
    expect(fileLink('https://drive.google.com/file/d/1AbCdEfGhIjKl/view?usp=sharing')).toMatchObject({ download: 'https://drive.google.com/uc?export=download&id=1AbCdEfGhIjKl' });
    expect(fileLink('https://video.akamai.steamstatic.com/a/hls.m3u8')).toMatchObject({ download: 'https://video.akamai.steamstatic.com/a/hls.m3u8' });
    for (const bad of ['https://www.youtube.com/watch?v=abcdefghijk', 'https://www.tiktok.com/@a/video/1', 'https://evil.example/v.mp4', 'http://www.dropbox.com/s/a/v.mp4', 'https://dropbox.com.evil.example/s/a/v.mp4', 'https://evilsteamstatic.com/v.mp4', 'https://www.dropbox.com/scl/fo/abc/x', 'https://www.dropbox.com/home/v.mp4', 'https://a@www.dropbox.com/s/a/v.mp4', 'file:///etc/passwd', 'x'])
      expect(fileLink(bad), bad).toHaveProperty('error');
  });
  it('komment-témák: csak igazolt, különböző idézet számít, egy hozzászólás egy témánál', () => {
    const c = 'Looks so good\nwhen is it coming to quest 3?\nthe reload is awesome @john\nLooks so good';
    expect(verifiedThemes([{ label: 'Tetszik', sentiment: 'jo', quotes: ['Looks so good', 'looks  so good', 'Best game ever made'] }, { label: 'Töltés', sentiment: 'jo', quotes: ['the reload is awesome @john', 'Looks so good'] }, { label: 'Kitalált', sentiment: 'rossz', quotes: ['I hate it all'] }], c))
      .toEqual([{ label: 'Tetszik', sentiment: 'jo', count: 1, quotes: ['Looks so good'] }, { label: 'Töltés', sentiment: 'jo', count: 1, quotes: ['the reload is awesome @…'] }]);
    expect(clock(3.2)).toBe('0:03,2'); expect(clock(65)).toBe('1:05');
  });
});

describe('adatbázis', () => {
  let admin = { id: '', role: 'admin' }, team = { id: '', role: 'csapattag' }, game = '';
  const NOW = new Date('2026-12-10T09:00:00+01:00');   // csütörtök
  const FILE = (n: string | number) => `https://www.dropbox.com/scl/fi/${n}/v.mp4?rlkey=k&dl=0`;
  const err = async (p: Promise<unknown>) => { try { await p; return null; } catch (e) { return (e as Error).message; } };
  const profile = async (g: string, status = 'aktiv') => q(`INSERT INTO marketing_profiles (game_id, status, audience, tone, usp, rights_ok, claims, avoid_terms, channels, store_facts, store_facts_at) VALUES ($1, $2, 'a', 'b', 'c', true, $3, '{secret boss}', '{youtube,tiktok}', $4, now())`,
    [g, status, JSON.stringify([{ text: 'Up to 4 players in co-op', source: 'x', ok: true }]), JSON.stringify({ url: 'https://store.steampowered.com/app/77/', name: 'Orbit Dash', description: 'Fast arena shooter.', genres: ['Action'], releaseText: null, comingSoon: true, news: [] })]);
  beforeEach(async () => {
    await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await migrate(false);
    await seed(false);
    admin = { id: (await q1<{ id: string }>(`SELECT id FROM users WHERE role = 'admin' LIMIT 1`))!.id, role: 'admin' };
    team = { id: (await q1<{ id: string }>(`SELECT id FROM users WHERE role = 'csapattag' LIMIT 1`))!.id, role: 'csapattag' };
    game = await createGame({ name: 'Orbit Dash', origin: 'kezi' });
    await profile(game);
  }, 30000);
  afterAll(async () => { await closePool(); });

  const neu = (o: Record<string, unknown> = {}) => VideoInput.parse({ kind: 'uj', title: 'Töltés klip', channel: 'tiktok', fileUrl: FILE('uj'), ...o });
  const old = (n: number, o: Record<string, unknown> = {}) => VideoInput.parse({ kind: 'regi', title: `Régi ${n}`, fileUrl: FILE(n), postUrl: `https://www.tiktok.com/@orbit/video/70000000000000000${10 + n}`, publishedAt: '2026-01-15', metrics: { views: n * 1000 }, ...o });
  const rev = (id: string, o: Record<string, unknown> = {}) => ({ id, measures: M(), scores: S(0.7), hookType: 'akcio', tags: ['harc'], diagnosis: 'Erős harc, gyenge befejezés.', fixes: [{ from: 3.2, to: 5.8, problem: 'üresjárat', fix: 'Vágd ki.', severity: 'kozepes' }], ...o });
  const send = (o: unknown) => ingestVideos(VideoIngest.parse(o));
  const idea = (id: string, o: Record<string, unknown> = {}) => ({ id, title: 'Újratöltés nyomás alatt', channel: 'tiktok', lengthS: 30, hook: 'Az ellenfél berúgja az ajtót, a tár üres.', overlay: 'Can you reload in time?', shots: [{ what: 'Ajtó, üres tár', seconds: 5 }, { what: 'Kapkodó töltés', seconds: 25 }],
    record: 'Egy szobaharc felvétele, közelről látszó töltéssel.', why: 'Még általános elv, nincs elég saját számunk.', ...o });

  it('új videó: átnézés → pont, döntés, értesítés; a poszt mellett látszik; a csomagot nem tiltja', async () => {
    const asset = await addAsset(game, { kind: 'video', title: 'Klip', url: 'https://www.youtube.com/watch?v=abcdefghijk', note: '', rightsOk: true }, admin);
    expect(await err(addVideo(game, neu({ fileUrl: '', assetId: asset }), team))).toMatch(/Dropbox/);   // az anyag YouTube-link: fájl kell
    const id = await addVideo(game, neu({ assetId: asset }), team);
    expect(await err(addVideo(game, neu(), team))).toMatch(/már nézi/);
    expect(await videosOpen(NOW)).toBe(1);
    expect((await pendingForChat()).marketingVideos).toMatchObject({ open: 1, fetch: '/api/ingest/videos' });
    const f = await videosForChat(NOW);
    expect(f.videos).toMatchObject([{ id, kind: 'uj', channel: 'tiktok', downloadUrl: FILE('uj').replace('dl=0', 'dl=1'), facts: { approvedClaims: ['Up to 4 players in co-op'] } }]);
    expect(await send({ videos: [rev(id)] })).toMatchObject({ saved: { videos: 1 }, rejected: [] });
    const v = (await gameVideos(game, NOW)).videos[0];
    expect(v).toMatchObject({ status: 'kesz', score: totalScore(S(0.7)), verdict: 'javitas' });
    expect(await q1(`SELECT count(*)::int AS n FROM notifications WHERE title LIKE '🎬 Javítás után mehet%'`)).toEqual({ n: 1 });
    expect(await send({ videos: [rev(id)] })).toMatchObject({ saved: { videos: 0 }, rejected: [{ id }] });   // kétszer nem
    const pkg = await requestPackage(game, '2026-12-14', '', team, NOW);
    const r = await ingestMarketing(MarketingIngest.parse({ packages: [{ id: pkg, goal: 'Kívánságlista', summary: 'Egy rövid harci poszt a játékról.', learnings: '', items: [{ channel: 'tiktok', scheduledAt: '2026-12-15T18:00:00+01:00', body: 'Clear every corner.', assetId: asset, summary: 'Rövid harci klip.' }] }] }), NOW);
    expect(r.rejected).toEqual([]);
    const it = (await gameMarketing(game, NOW))!.packages[0].items[0];
    expect(it.review).toMatchObject({ verdict: 'javitas', status: 'kesz' });
    expect(it.problems).toEqual([]);
  });

  it('hibás átnézés visszamegy az okkal, a harmadik után ember elé kerül; meg nem nyíló videó → újraindítható', async () => {
    const id = await addVideo(game, neu(), admin);
    const r = await send({ videos: [rev(id, { fixes: [{ from: 40, to: 50, problem: 'nincs ott', fix: 'vágd ki', severity: 'kicsi' }], hooks: [{ what: 'Robbanás', overlay: 'Now with 90 weapons' }], themes: [{ label: 'x y', sentiment: 'jo', quotes: ['abc def'] }] })] });
    expect(r.rejected[0].reasons).toHaveLength(3);
    expect((await videosForChat(NOW)).videos[0].previousAttemptRejected).toMatch(/90/);
    const bad = { videos: [rev(id, { fixes: [] })] };
    await send(bad); await send(bad);
    expect(await q1(`SELECT status, attempts, score FROM marketing_videos WHERE id = $1`, [id])).toEqual({ status: 'hiba', attempts: 3, score: null });
    expect(await err(videoAction(id, { action: 'retry', fileUrl: 'https://www.tiktok.com/@a/video/1' }, team))).toMatch(/Dropbox/);
    await videoAction(id, { action: 'retry', fileUrl: FILE('masik') }, team);
    expect(await q1(`SELECT status, attempts, error, file_url FROM marketing_videos WHERE id = $1`, [id])).toEqual({ status: 'claude_nezi', attempts: 0, error: '', file_url: FILE('masik') });
    expect(await send({ videos: [{ id, error: 'A link egy üres mappára mutat.' }] })).toMatchObject({ saved: { videos: 0, failed: 1 } });
    expect(await q1(`SELECT status, error FROM marketing_videos WHERE id = $1`, [id])).toEqual({ status: 'hiba', error: 'A link egy üres mappára mutat.' });
    expect(await q1(`SELECT count(*)::int AS n FROM notifications WHERE title LIKE '🎬 Nem tudtam%'`)).toEqual({ n: 1 });
  });

  it('javított változat: az előző pontja és javításai átmennek; a mért hiba visszavágja a túl jó pontot', async () => {
    const a = await addVideo(game, neu(), admin);
    await send({ videos: [rev(a, { scores: S(0.5) })] });
    const b = await addVideo(game, neu({ fileUrl: FILE('v2'), prevId: a }), admin);
    const f = (await videosForChat(NOW)).videos[0];
    expect(f.previousVersion).toMatchObject({ score: totalScore(S(0.5)), fixes: [{ from: 3.2 }] });
    await send({ videos: [rev(b, { scores: S(1), measures: M({ firstActionS: 3 }), fixes: [], changes: 'Rövidebb lett.' })] });
    const v = (await gameVideos(game, NOW)).videos.find((x) => x.id === b)!;
    expect(v).toMatchObject({ score: 92, verdict: 'mehet', prev_score: totalScore(S(0.5)), result: { changes: 'Rövidebb lett.' } });
  });

  it('régi videók: a poszt a Tartalmakba kerül, 5-től van medián; komment csak admintól, és az átnézés után törlődik', async () => {
    expect(await err(addVideo(game, old(1, { comments: 'Looks great' }), team))).toMatch(/admin/);
    expect(await err(addVideo(game, old(1, { postUrl: 'https://example.com/v' }), admin))).toMatch(/kitett poszt/);
    expect(await err(addVideo(game, old(1, { publishedAt: null }), admin))).toMatch(/mikor/);
    const ids: string[] = [];
    for (let i = 1; i <= 5; i++) ids.push(await addVideo(game, old(i, i === 1 ? { comments: 'when quest 3?\nquest 3 please\nneed this on quest 3!' } : {}), admin));
    expect(await err(addVideo(game, old(1), admin))).toMatch(/már a listában/);
    expect(await q1(`SELECT count(*)::int AS n FROM content_posts WHERE game_id = $1 AND platform = 'tiktok'`, [game])).toEqual({ n: 5 });
    const f = await videosForChat(NOW);
    expect(f.videos).toHaveLength(2);     // futásonként legfeljebb 2
    expect(f.videos[0].comments).toContain('quest 3 please');
    await send({ videos: ids.slice(0, 4).map((id, i) => rev(id, i ? {} : { themes: [{ label: 'Quest 3-ra kérik', sentiment: 'keres', quotes: ['when quest 3?', 'quest 3 please', 'need this on quest 3!'] }] })) });
    expect(await q1(`SELECT comments, result->'themes'->0->>'count' AS c FROM marketing_videos WHERE id = $1`, [ids[0]])).toEqual({ comments: '', c: '3' });
    expect((await gameVideos(game, NOW)).learnings[0]).toMatchObject({ n: 4, missing: 1, median: null });
    expect(await q1(`SELECT count(*)::int AS n FROM notifications WHERE title LIKE '🎬 Átnéztem%'`)).toEqual({ n: 0 });
    await send({ videos: [rev(ids[4], { fixes: [] })] });
    const g = await gameVideos(game, NOW);
    expect(g.learnings[0]).toMatchObject({ channel: 'tiktok', basis: 'mai', n: 5, median: 3000 });
    expect(g.themes).toEqual([{ label: 'Quest 3-ra kérik', sentiment: 'keres', count: 3, quote: 'when quest 3?' }]);
    expect(await q1(`SELECT count(*)::int AS n FROM notifications WHERE title LIKE '🎬 Átnéztem%'`)).toEqual({ n: 1 });
    // a heti csomag írója is megkapja
    await requestPackage(game, '2026-12-14', '', team, NOW);
    expect((await marketingForChat(NOW)).packages[0]).toMatchObject({ videoLearnings: [{ median: 3000 }], commentThemes: [{ count: 3 }] });
    await videoAction(ids[4], { action: 'archive' }, team);
    expect((await gameVideos(game, NOW)).learnings[0].median).toBeNull();
  });

  it('videóötlet: csütörtöktől magától, hetente egy; az app ellenőrzi; Felvesszük / Másikat / Nem kell', async () => {
    expect(await videoTick(new Date('2026-12-09T12:00:00+01:00'))).toMatchObject({ ideas: 0 });
    expect(await videoTick(new Date('2026-12-10T06:59:00+01:00'))).toMatchObject({ ideas: 0 });
    expect(await videoTick(NOW)).toMatchObject({ ideas: 1 });
    expect(await videoTick(NOW)).toMatchObject({ ideas: 0 });
    const id = (await videosForChat(NOW)).ideas[0].id;
    const no = async (o: Record<string, unknown>) => (await send({ ideas: [idea(id, o)] })).rejected[0]?.reasons.join('; ') ?? '';
    expect(await no({ channel: 'instagram' })).toMatch(/csatornái/);
    expect(await no({ lengthS: 60 })).toMatch(/jelenetek összege/);
    expect(await no({ overlay: '90 weapons on sale' })).toMatch(/„90”.*ígéret/);
    expect(await no({ record: 'Mutassátok a Secret Boss harcot közelről.' })).toMatch(/tiltott téma/);
    expect(await no({ why: 'Az ilyen videók 48000 nézést hoztak.' })).toMatch(/48000/);
    expect(await no({ basedOn: [game] })).toMatch(/basedOn/);
    expect(await no({})).toBe('');
    const i = (await gameVideos(game, NOW)).ideas[0];
    expect(i).toMatchObject({ status: 'uj', from_data: false, week_start: '2026-12-14', length_s: 30 });
    await ideaAction(id, { action: 'record' }, team);
    const v = await addVideo(game, neu({ ideaId: id }), team);
    expect(await q1(`SELECT i.status, v.idea_id = i.id AS linked FROM marketing_video_ideas i, marketing_videos v WHERE i.id = $1 AND v.id = $2`, [id, v])).toEqual({ status: 'kesz', linked: true });
    expect(await err(ideaAction(id, { action: 'drop' }, team))).toMatch(/nem változtatható/);
  });
  it('másik ötlet kérése ugyanarra a hétre; az elvetettre magától nem kér újat; kézi kérés a futó, majd a következő hétre', async () => {
    const a = await requestIdea(game, '', team, NOW), b = await requestIdea(game, 'Humoros legyen', team, NOW);
    expect(await err(requestIdea(game, '', team, NOW))).toMatch(/már van ötlet/);
    expect((await q<{ w: string }>(`SELECT week_start AS w FROM marketing_video_ideas ORDER BY week_start`)).map((x) => x.w)).toEqual(['2026-12-07', '2026-12-14']);
    await send({ ideas: [idea(a), idea(b)] });
    await ideaAction(b, IdeaAction.parse({ action: 'another', note: 'Rövidebb' }), team);
    expect((await videosForChat(NOW)).ideas).toMatchObject([{ request: 'Rövidebb', recentIdeas: [{ title: 'Újratöltés nyomás alatt' }, { title: 'Újratöltés nyomás alatt' }] }]);
    await q(`UPDATE marketing_video_ideas SET status = 'elvetve'`);
    expect(await videoTick(NOW)).toMatchObject({ ideas: 0 });
  });
  it('saját adatra épülő ötlet: csak ha van elég mért videó, és a megadott videó tényleg köztük van', async () => {
    const ids: string[] = [];
    for (let i = 1; i <= 5; i++) ids.push(await addVideo(game, old(i), admin));
    await send({ videos: ids.map((id) => rev(id)) });
    const id = await requestIdea(game, '', team, NOW);
    expect(await send({ ideas: [idea(id, { why: 'Az 5000 nézést elért videó is így kezdődött.', basedOn: [ids[4]] })] })).toMatchObject({ saved: { ideas: 1 } });
    expect((await gameVideos(game, NOW)).ideas[0].from_data).toBe(true);
  });

  it('jogosultság: Admin / Csapattag; nem aktív profilnál nincs ötlet; 30 nap után a fel nem dolgozott komment törlődik; játék-összevonásnál a videók maradnak', async () => {
    expect(await err(addVideo(game, neu(), { id: team.id, role: 'olvaso' }))).toMatch(/jogosultság/);
    expect(apiDenied({ id: 'x', role: 'olvaso', areas: null } as never, 'POST', '/api/marketing/videos/abc')).not.toBeNull();
    const id = await addVideo(game, old(1, { comments: 'Looks great' }), admin);
    expect(await videoTick(new Date(Date.now() + 29 * 86_400_000))).toMatchObject({ purged: 0 });
    expect(await videoTick(new Date(Date.now() + 31 * 86_400_000))).toMatchObject({ purged: 1 });
    await requestIdea(game, '', team, NOW);
    await q(`UPDATE marketing_profiles SET status = 'szunetel' WHERE game_id = $1`, [game]);
    expect(await err(requestIdea(game, '', team, NOW))).toMatch(/aktiváld/);
    expect(await videosOpen(NOW)).toBe(1);          // az ötlet szünetel, a videó-átnézés nem
    const keep = await createGame({ name: 'Orbit Dash 2', origin: 'kezi' });
    await mergeGames(keep, game, admin.id);
    expect(await q1(`SELECT game_id FROM marketing_videos WHERE id = $1`, [id])).toEqual({ game_id: keep });
  });
});
